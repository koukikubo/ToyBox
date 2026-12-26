import { describe, expect, it } from "vitest";
import { jpeg } from "./images";
import { admin, call, errorCode, newFamily, testEnv } from "./support";
import { deleteOldRateEvents, LIMITS } from "../src/rate-limit";

/** 回数の制限（11 §8、D-062） */
const ip = () => `203.0.113.${Math.floor(Math.random() * 250) + 1}-${crypto.randomUUID()}`;

function signup(from: string) {
  return call("/v1/signup", {
    method: "POST",
    headers: { "CF-Connecting-IP": from },
    // 地域が正しくない（登録できない）試しも数える
    body: { email: `${crypto.randomUUID()}@example.com`, regionId: crypto.randomUUID(), termsVersion: testEnv.TERMS_VERSION, agreeToTerms: true },
  });
}

describe("登録（1つの接続元から1時間に5回）", () => {
  it("6回目は 429。ほかの接続元は数えない", async () => {
    const from = ip();
    for (let i = 0; i < LIMITS.signup.max; i++) expect((await signup(from)).status).not.toBe(429);
    const sixth = await signup(from);
    expect(sixth.status).toBe(429);
    expect(await errorCode(sixth)).toBe("rate_limited");
    expect((await signup(ip())).status).not.toBe(429);
  });

  it("同時に送っても、上限を超えて通さない", async () => {
    const from = ip();
    const results = await Promise.all(Array.from({ length: LIMITS.signup.max + 3 }, () => signup(from)));
    expect(results.filter((r) => r.status !== 429)).toHaveLength(LIMITS.signup.max);
  });

  it("IP アドレスそのものは残さない", async () => {
    const from = `192.0.2.77-${crypto.randomUUID()}`;
    await signup(from);
    const rows = await (await admin()).query<{ key_hash: string }>("select key_hash from app.rate_events where bucket = 'signup'");
    expect(rows.rows.some((r) => r.key_hash.includes("192.0.2.77"))).toBe(false);
    expect(rows.rows.every((r) => /^[0-9a-f]{32}$/.test(r.key_hash))).toBe(true);
  });

  it("1時間より前の試しは数えない", async () => {
    const from = ip();
    for (let i = 0; i < LIMITS.signup.max; i++) await signup(from);
    await (await admin()).query("update app.rate_events set occurred_at = now() - interval '61 minutes' where bucket = 'signup' and occurred_at > now() - interval '1 minute'");
    expect((await signup(from)).status).not.toBe(429);
  });
});

describe("復旧（1つの接続元から1時間に10回）", () => {
  it("11回目は 429", async () => {
    const from = ip();
    const recover = () =>
      call("/v1/recovery", { method: "POST", headers: { "CF-Connecting-IP": from }, body: { email: "nobody@example.com", recoveryCode: "AAAAA-AAAAA-AAAAA-AAAAA" } });
    for (let i = 0; i < LIMITS.recovery.max; i++) expect((await recover()).status).not.toBe(429);
    expect((await recover()).status).toBe(429);
  });
});

describe("写真の送信（1家庭で1時間に30枚）", () => {
  it("31枚目は 429。出品に使った写真も数える。1時間より前の分は数えない", async () => {
    const fam = await newFamily();
    const send = () => call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg({ width: 640, height: 480 }) });
    const db = await admin();
    // 29枚は送ったことにする
    await db.query(
      "insert into app.rate_events (bucket, key_hash, occurred_at) select 'image', $1, now() - interval '10 minutes' from generate_series(1, $2)",
      [fam.householdId, LIMITS.image.max - 1],
    );
    // 30枚目を送って出品に使う（送った写真の記録は消える）
    const up = await send();
    expect(up.status).toBe(201);
    const { imageId } = (await up.json()) as { imageId: string };
    const cat = await db.query<{ id: string }>("insert into app.categories (name) values ('のりもの') on conflict (name) do update set name = excluded.name returning id");
    const listing = await call("/v1/listings", {
      method: "POST",
      token: fam.token,
      childId: fam.childId,
      body: { imageIds: [imageId], name: "ミニカー", categoryId: cat.rows[0].id, condition: "good", checklistConfirmed: true },
    });
    expect(listing.status).toBe(201);
    expect((await send()).status).toBe(429);
    await db.query("update app.rate_events set occurred_at = now() - interval '61 minutes' where bucket = 'image' and key_hash = $1", [fam.householdId]);
    expect((await send()).status).toBe(201);
  });
});

describe("それ以外（1人で1分に120回）", () => {
  it("121回目は 429", async () => {
    const fam = await newFamily();
    // Workers の回数の窓は、時計の1分ごとに区切られる（miniflare も同じ）。
    // 121回の途中で分が変わると数え直しになり、たまたま失敗するので、分の終わりが近ければ次の分まで待つ
    const intoMinute = Date.now() % 60_000;
    if (intoMinute > 40_000) await new Promise((r) => setTimeout(r, 60_000 - intoMinute + 200));
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await call("/v1/categories", { token: fam.token })).status;
    expect(last).toBe(429);
  });
});

describe("記録の片付け（定期実行）", () => {
  it("1日たった記録だけを消す", async () => {
    const db = await admin();
    const old = `old${crypto.randomUUID().replaceAll("-", "")}`.slice(0, 32);
    const fresh = `new${crypto.randomUUID().replaceAll("-", "")}`.slice(0, 32);
    await db.query(
      "insert into app.rate_events (bucket, key_hash, occurred_at) values ('signup', $1, now() - interval '25 hours'), ('signup', $2, now() - interval '23 hours')",
      [old, fresh],
    );
    await deleteOldRateEvents(db, new Date());
    const left = await db.query<{ key_hash: string }>("select key_hash from app.rate_events where key_hash = any($1)", [[old, fresh]]);
    expect(left.rows.map((r) => r.key_hash)).toEqual([fresh]);
  });
});
