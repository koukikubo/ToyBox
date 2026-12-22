import { describe, expect, it } from "vitest";
import { runDaily, type JobDeps } from "../src/jobs";
import { jpeg } from "./images";
import { admin, call, enterParentMode, fixtures, newFamily, testEnv, type TestFamily } from "./support";

/** ひとこと・すきの数・ありがとう（D-059） */

type Json = Record<string, unknown>;
const json = async (res: Response) => (await res.json()) as Json;
const fields = async (res: Response) => ((await json(res)).error as { fields?: Record<string, string> }).fields ?? {};
const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });
const jstDay = (offsetDays: number) => new Date(Date.now() + 9 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);

async function apply(fam: TestFamily, overrides: Json = {}) {
  const up = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg() });
  const body = {
    imageIds: [(await json(up)).imageId],
    name: "あかい でんしゃ",
    categoryId: await (await fixtures()).category(),
    condition: "good",
    checklistConfirmed: true,
    ...overrides,
  };
  return call("/v1/listings", { method: "POST", token: fam.token, childId: fam.childId, body });
}

async function row(id: string) {
  const r = await (await admin()).query<{ catchphrase: string | null; available_until: string | null; status: string }>(
    "select catchphrase, to_char(available_until, 'YYYY-MM-DD') as available_until, status from app.listings where id = $1",
    [id],
  );
  return r.rows[0];
}

describe("ひとこと（D-059 ①）", () => {
  it("おもちゃの状態と合わないものは 400。合うものは残して返す", async () => {
    const fam = await newFamily();
    const bad = await apply(fam, { condition: "used", catchphrase: "like_new" });
    expect(bad.status).toBe(400);
    expect(await fields(bad)).toEqual({ catchphrase: "おもちゃの ようすと あわない ひとことだよ" });
    const ok = await apply(fam, { condition: "like_new", catchphrase: "like_new" });
    expect(ok.status).toBe(201);
    const id = (await json(ok)).id as string;
    expect(await row(id)).toMatchObject({ catchphrase: "like_new", available_until: null });
    const detail = await json(await call(`/v1/listings/${id}`, { token: fam.token, childId: fam.childId }));
    expect(detail).toMatchObject({ catchphrase: "like_new", availableUntil: null });
  });

  it("「まで！」は、あしたから30日先までの日が要る", async () => {
    const fam = await newFamily();
    expect(await fields(await apply(fam, { catchphrase: "until" }))).toEqual({ availableUntil: "いつまでか えらんでね" });
    expect((await apply(fam, { catchphrase: "until", availableUntil: jstDay(0) })).status).toBe(400);
    expect((await apply(fam, { catchphrase: "until", availableUntil: jstDay(31) })).status).toBe(400);
    const ok = await apply(fam, { catchphrase: "until", availableUntil: jstDay(5) });
    expect(ok.status).toBe(201);
    expect(await row((await json(ok)).id as string)).toMatchObject({ catchphrase: "until", available_until: jstDay(5) });
  });

  it("保護者が直すとき、直した後の状態と合わなければ 400", async () => {
    const fam = await newFamily();
    const id = await (await fixtures()).listing(owner(fam));
    const key = await enterParentMode(fam);
    const patch = (body: Json) => call(`/v1/listings/${id}`, { method: "PATCH", token: fam.token, parentKey: key, body });
    // 状態は good（fixtures）
    expect(await fields(await patch({ catchphrase: "like_new" }))).toEqual({ catchphrase: "おもちゃの状態と合わないひとことです" });
    expect((await patch({ catchphrase: "like_new", condition: "like_new" })).status).toBe(204);
    expect(await fields(await patch({ condition: "used" }))).toEqual({ catchphrase: "おもちゃの状態と合わないひとことです" });
    expect((await patch({ catchphrase: "loved", condition: "used" })).status).toBe(204);
    expect(await row(id)).toMatchObject({ catchphrase: "loved" });
    // 期限の日が今日になっても、日を変えずにほかの項目を直せる
    await (await admin()).query("update app.listings set catchphrase = 'until', available_until = $2 where id = $1", [id, jstDay(0)]);
    expect((await patch({ catchphrase: "until", availableUntil: jstDay(0), description: "なおした" })).status).toBe(204);
    expect((await patch({ availableUntil: jstDay(0) })).status).toBe(204);
    expect((await patch({ availableUntil: jstDay(-1) })).status).toBe(400);
    expect((await patch({ catchphrase: null })).status).toBe(204);
    expect((await row(id)).catchphrase).toBeNull();
  });

  it("「まで！」の日がすぎたら、定期実行で取り下げ、成立前の申請を終わらせ、保護者に知らせる", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const fx = await fixtures();
    const db = await admin();
    const mine = await fx.listing(owner(a));
    const later = await fx.listing(owner(a));
    const theirs = await fx.listing(owner(b));
    await db.query("update app.listings set catchphrase = 'until', available_until = $2 where id = $1", [mine, jstDay(-1)]);
    await db.query("update app.listings set catchphrase = 'until', available_until = $2 where id = $1", [later, jstDay(0)]);
    const ex = await fx.exchange({ requester: owner(b), partner: owner(a), give: [theirs], get: [mine] });

    const deps: JobDeps = { deleteAuthUser: async () => "deleted", images: testEnv.IMAGES };
    await runDaily(db, deps, new Date());

    expect((await row(mine)).status).toBe("withdrawn");
    // その日のうちは取り下げない
    expect((await row(later)).status).toBe("published");
    const e = await db.query<{ status: string }>("select status from app.exchanges where id = $1", [ex]);
    expect(e.rows[0].status).toBe("invalidated");
    const n = await db.query(
      `select 1 from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
        where g.household_id = $1 and o.template = 'listing_deadline_ended' and o.payload->>'listingId' = $2`,
      [a.householdId, mine],
    );
    expect(n.rowCount).toBe(1);
  });
});

describe("すきと こうかんしたい の数（D-059 ②）", () => {
  it("自分の家庭の出品の一覧に、数を返す", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const fx = await fixtures();
    const mine = await fx.listing(owner(a));
    const theirs = await fx.listing(owner(b));
    expect((await call(`/v1/favorites/${mine}`, { method: "PUT", token: b.token, childId: b.childId })).status).toBe(204);
    await fx.exchange({ requester: owner(b), partner: owner(a), give: [theirs], get: [mine] });
    const list = (await json(await call("/v1/my/listings", { token: a.token, childId: a.childId }))) as { items: Json[] };
    expect(list.items.find((i) => i.id === mine)).toMatchObject({ favoriteCount: 1, requestCount: 1 });
    // 相手の出品の数は、自分には見えない（一覧にも詳細にも出さない）
    const detail = await json(await call(`/v1/listings/${theirs}`, { token: a.token, childId: a.childId }));
    expect(detail.favoriteCount).toBeUndefined();
  });
});

describe("ありがとう（D-059 ③）", () => {
  async function completed() {
    const a = await newFamily();
    const b = await newFamily();
    const fx = await fixtures();
    const give = await fx.listing(owner(a), "exchanged");
    const get = await fx.listing(owner(b), "exchanged");
    const db = await admin();
    const r = await db.query<{ id: string }>(
      `insert into app.exchanges (requester_household_id, requester_child_id, partner_household_id, partner_child_id,
                                  status, end_reason, established_at, ended_at)
       values ($1, $2, $3, $4, 'completed', 'both_confirmed', now(), now()) returning id`,
      [a.householdId, a.childId, b.householdId, b.childId],
    );
    const id = r.rows[0].id;
    await db.query("insert into app.exchange_items (exchange_id, listing_id, side) values ($1, $2, 'give'), ($1, $3, 'get')", [id, give, get]);
    // 相手の家庭に見えるのは、申請した側の保護者が承認したあと（EXCHANGE_VISIBLE）
    await db.query(
      `insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, actor_household_id)
       values ($1, 'own_parent_approve', 'pending_own_parent', 'pending_partner_child', 'guardian', $2)`,
      [id, a.householdId],
    );
    return { a, b, id };
  }
  const send = (f: TestFamily, id: string, body: Json = { stamp: "heart", phrase: "thank_you" }) =>
    call(`/v1/exchanges/${id}/thanks`, { method: "POST", token: f.token, childId: f.childId, body });
  const received = async (f: TestFamily) => json(await call("/v1/thanks", { token: f.token, childId: f.childId }));

  it("終わった交換で、相手の子供に1回だけ送れる。届いた数は受け取った子供にだけ見える", async () => {
    const { a, b, id } = await completed();
    expect((await send(b, id)).status).toBe(201);
    const again = await send(b, id);
    expect(again.status).toBe(409);
    expect(((await json(again)).error as { code: string }).code).toBe("thanks_already_sent");

    const got = await received(a);
    expect(got.total).toBe(1);
    expect(got.items).toEqual([expect.objectContaining({ stamp: "heart", phrase: "thank_you", from: expect.objectContaining({ nickname: expect.any(String) }) })]);
    expect((await received(b)).total).toBe(0);

    const view = await json(await call(`/v1/exchanges/${id}`, { token: b.token, childId: b.childId }));
    expect(view.thanksSent).toBe(true);
    const other = await json(await call(`/v1/exchanges/${id}`, { token: a.token, childId: a.childId }));
    expect(other.thanksSent).toBe(false);
  });

  it("決まったことば・スタンプ以外は 400。終わる前は 409。かかわっていない家庭は 404。保護者の画面からは送れない", async () => {
    const { a, b, id } = await completed();
    expect((await send(b, id, { stamp: "heart", phrase: "なかよくしてね" })).status).toBe(400);
    const stranger = await newFamily();
    expect((await send(stranger, id)).status).toBe(404);
    const key = await enterParentMode(a);
    const asParent = await call(`/v1/exchanges/${id}/thanks`, { method: "POST", token: a.token, parentKey: key, body: { stamp: "heart", phrase: "thank_you" } });
    expect(asParent.status).toBe(403);

    const fx = await fixtures();
    const l1 = await fx.listing(owner(a));
    const l2 = await fx.listing(owner(b));
    const active = await fx.exchange({ requester: owner(a), partner: owner(b), give: [l1], get: [l2] });
    const early = await send(a, active);
    expect(early.status).toBe(409);
    expect(((await json(early)).error as { code: string }).code).toBe("thanks_unavailable");
    void b;
  });
});
