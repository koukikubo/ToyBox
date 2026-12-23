import { ACTIVE_STATUSES } from "@toy/shared";
import { INVITATIONS_PER_HOUSEHOLD } from "@toy/shared";
import { describe, expect, it } from "vitest";
import { admin, call, enterParentMode, errorCode, fixtures, newFamily, type TestFamily } from "./support";

/** 子供・招待コード・退会（11 §5.1, §5.2、FR-004, 006, 010, 011、D-053） */

type Json = Record<string, unknown>;
const json = async (res: Response) => (await res.json()) as Json;
const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

/** 今日から years 年前の、今月の生年月（YYYY-MM） */
function monthsAgo(years: number, months = 0) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - years * 12 - months);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function asParent(f: TestFamily, path: string, method = "GET", body?: unknown) {
  return call(path, { method, token: f.token, parentKey: await enterParentMode(f), body });
}

/** a の子供が b のおもちゃを申請した交換（a の保護者の承認待ち） */
async function requestExchange(a: TestFamily, b: TestFamily) {
  const f = await fixtures();
  const res = await call("/v1/exchanges", {
    method: "POST",
    token: a.token,
    childId: a.childId,
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: { giveListingIds: [await f.listing(owner(a))], getListingIds: [await f.listing(owner(b))] },
  });
  expect(res.status).toBe(201);
  return (await json(res)).id as string;
}

async function childRow(id: string) {
  return (await (await admin()).query("select nickname, avatar, to_char(birth_month, 'YYYY-MM') as birth_month, status from app.child_profiles where id = $1", [id]))
    .rows[0];
}

describe("子供を作る（POST /v1/children）", () => {
  it("ニックネーム・生年月・アバターで作る。一覧に出る", async () => {
    const fam = await newFamily();
    const res = await asParent(fam, "/v1/children", "POST", { nickname: " はな ", birthMonth: monthsAgo(5), avatar: "rabbit" });
    expect(res.status).toBe(201);
    const id = (await json(res)).id as string;
    expect(await childRow(id)).toMatchObject({ nickname: "はな", avatar: "rabbit", status: "active" });
    const list = await json(await call("/v1/children", { token: fam.token }));
    expect((list.items as Json[]).map((c) => c.id)).toContain(id);
  });

  it("2歳になった月から、小学6年生まで作れる（境界値、FR-011、D-065）", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const post = (birthMonth: string) =>
      call("/v1/children", { method: "POST", token: fam.token, parentKey: key, body: { nickname: "x", birthMonth, avatar: "cat" } });
    expect((await post(monthsAgo(2))).status).toBe(201);
    expect((await post(monthsAgo(1, 11))).status).toBe(400);
    // 今の学年（日本時間の4月から）で、小学6年生のいちばん上は12年前の4月生まれ。その前の月は中学生
    const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const schoolYear = jst.getUTCMonth() >= 3 ? jst.getUTCFullYear() : jst.getUTCFullYear() - 1;
    expect((await post(`${schoolYear - 12}-04`)).status).toBe(201);
    expect((await post(`${schoolYear - 12}-03`)).status).toBe(400);
  });

  it("ニックネームは10文字まで。決まったアバターだけ。生年月の形", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const post = (body: Json) => call("/v1/children", { method: "POST", token: fam.token, parentKey: key, body });
    const ok = { nickname: "あ".repeat(10), birthMonth: monthsAgo(6), avatar: "fox" };
    expect((await post(ok)).status).toBe(201);
    expect((await post({ ...ok, nickname: "あ".repeat(11) })).status).toBe(400);
    expect((await post({ ...ok, nickname: "  " })).status).toBe(400);
    expect((await post({ ...ok, avatar: "https://example.com/face.png" })).status).toBe(400);
    expect((await post({ ...ok, birthMonth: "2020-13" })).status).toBe(400);
  });
});

describe("子供を変える・消す", () => {
  it("一部の項目だけ変えられる。ほかの家庭の子供は 404", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const key = await enterParentMode(fam);
    const res = await call(`/v1/children/${fam.childId}`, { method: "PATCH", token: fam.token, parentKey: key, body: { avatar: "panda" } });
    expect(res.status).toBe(200);
    expect(await childRow(fam.childId)).toMatchObject({ avatar: "panda", birth_month: "2019-04" });
    const others = await call(`/v1/children/${other.childId}`, { method: "PATCH", token: fam.token, parentKey: key, body: { avatar: "panda" } });
    expect(others.status).toBe(404);
    expect((await call(`/v1/children/${fam.childId}`, { method: "PATCH", token: fam.token, parentKey: key, body: {} })).status).toBe(400);
  });

  it("消すと一覧から消え、公開中の出品は取り下げ、まだ相手に見えていない申請は無効になる", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const f = await fixtures();
    const mine = await f.listing(owner(fam));
    // other の子供が fam のおもちゃを申請（other の保護者の承認待ち。fam にはまだ見えない）
    const res = await call("/v1/exchanges", {
      method: "POST",
      token: other.token,
      childId: other.childId,
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { giveListingIds: [await f.listing(owner(other))], getListingIds: [mine] },
    });
    const exchangeId = (await json(res)).id as string;

    const del = await asParent(fam, `/v1/children/${fam.childId}`, "DELETE");
    expect(del.status).toBe(204);
    expect((await childRow(fam.childId)).status).toBe("deleted");
    const db = await admin();
    expect((await db.query("select status from app.listings where id = $1", [mine])).rows[0].status).toBe("withdrawn");
    expect((await db.query("select status, end_reason from app.exchanges where id = $1", [exchangeId])).rows[0]).toEqual({
      status: "invalidated",
      end_reason: "listing_withdrawn",
    });
    const list = await json(await call("/v1/children", { token: fam.token }));
    expect(list.items).toEqual([]);
  });

  it("進行中の交換（見えているもの）がある子供は消せない（422）", async () => {
    const a = await newFamily();
    const b = await newFamily();
    await requestExchange(a, b);
    const res = await asParent(a, `/v1/children/${a.childId}`, "DELETE");
    expect(await errorCode(res)).toBe("active_exchanges_exist");
    expect((await childRow(a.childId)).status).toBe("active");
  });
});

describe("招待コード（GET・POST /v1/invitations、同時に3つまで、D-053）", () => {
  it("発行すると14日の期限つきで返り、一覧に出る。登録に使える形", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const res = await call("/v1/invitations", { method: "POST", token: fam.token, parentKey: key });
    expect(res.status).toBe(201);
    const inv = await json(res);
    expect(inv.code).toMatch(/^[2-9A-HJKMNP-TV-Z]{12}$/);
    expect(inv.status).toBe("active");
    const days = (new Date(inv.expiresAt as string).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    const list = await json(await call("/v1/invitations", { token: fam.token, parentKey: key }));
    expect((list.items as Json[])[0].code).toBe(inv.code);
  });

  it(`使われていない・期限内のものは同時に${INVITATIONS_PER_HOUSEHOLD}つまで。同時に発行しても超えない。使われたらまた発行できる`, async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const post = () => call("/v1/invitations", { method: "POST", token: fam.token, parentKey: key });
    const results = await Promise.all(Array.from({ length: 5 }, post));
    expect(results.filter((r) => r.status === 201)).toHaveLength(INVITATIONS_PER_HOUSEHOLD);
    expect(results.filter((r) => r.status === 422)).toHaveLength(5 - INVITATIONS_PER_HOUSEHOLD);
    expect(await errorCode(await post())).toBe("invitation_limit");

    await (await admin()).query(
      "update app.invitations set used_at = now() where id = (select id from app.invitations where issued_by_household_id = $1 limit 1)",
      [fam.householdId],
    );
    expect((await post()).status).toBe(201);
  });

  it("ほかの家庭の招待コードは一覧に出ない", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    await asParent(other, "/v1/invitations", "POST");
    const list = await json(await asParent(fam, "/v1/invitations"));
    expect(list.items).toEqual([]);
  });
});

describe("退会（DELETE /v1/me、FR-004）", () => {
  it("家庭を退会にし、出品を取り下げ、使われていない招待コードを消す。その後は使えない", async () => {
    const fam = await newFamily();
    const f = await fixtures();
    const mine = await f.listing(owner(fam));
    await asParent(fam, "/v1/invitations", "POST");
    const res = await asParent(fam, "/v1/me", "DELETE");
    expect(res.status).toBe(204);
    const db = await admin();
    expect((await db.query("select status from app.households where id = $1", [fam.householdId])).rows[0].status).toBe("withdrawn");
    expect((await db.query("select status from app.listings where id = $1", [mine])).rows[0].status).toBe("withdrawn");
    expect((await db.query("select 1 from app.invitations where issued_by_household_id = $1", [fam.householdId])).rowCount).toBe(0);
    expect(await errorCode(await call("/v1/children", { token: fam.token }))).toBe("household_inactive");
    const me = await json(await call("/v1/me", { token: fam.token }));
    expect((me.household as Json).status).toBe("withdrawn");
  });

  it("進行中の交換があれば退会できない（422）。相手の側でも同じ", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const id = await requestExchange(a, b);
    expect(await errorCode(await asParent(a, "/v1/me", "DELETE"))).toBe("active_exchanges_exist");
    // b にはまだ見えていない申請なので、b は退会でき、その申請は無効になる
    expect((await asParent(b, "/v1/me", "DELETE")).status).toBe(204);
    const row = await (await admin()).query("select status from app.exchanges where id = $1", [id]);
    expect(row.rows[0].status).toBe("invalidated");
  });

  it("子供を消す処理と、その子のおもちゃへの申請が同時に来ても、消した子供に進行中の交換は残らない", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const f = await fixtures();
    const give = await f.listing(owner(a));
    const get = await f.listing(owner(b));
    const key = await enterParentMode(b);
    const [deleteRes, requestRes] = await Promise.all([
      call(`/v1/children/${b.childId}`, { method: "DELETE", token: b.token, parentKey: key }),
      call("/v1/exchanges", {
        method: "POST",
        token: a.token,
        childId: a.childId,
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: { giveListingIds: [give], getListingIds: [get] },
      }),
    ]);
    expect(deleteRes.status).toBe(204);
    expect([201, 400]).toContain(requestRes.status);
    const active = await (await admin()).query("select 1 from app.exchanges where partner_child_id = $1 and status = any($2::text[])", [
      b.childId,
      ACTIVE_STATUSES,
    ]);
    expect(active.rowCount).toBe(0);
  });

  it("退会の処理と、ほかの家庭からの申請が同時に来ても、退会した家庭に進行中の交換は残らない", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const f = await fixtures();
    const give = await f.listing(owner(a));
    const get = await f.listing(owner(b));
    const key = await enterParentMode(b); // 鍵は先に取る
    const [withdrawRes, requestRes] = await Promise.all([
      call("/v1/me", { method: "DELETE", token: b.token, parentKey: key }),
      call("/v1/exchanges", {
        method: "POST",
        token: a.token,
        childId: a.childId,
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: { giveListingIds: [give], getListingIds: [get] },
      }),
    ]);
    // 申請はまだ b に見えていないので、どちらが先でも退会はできる。申請は先なら受け付け（あとで無効）、後なら断る
    expect(withdrawRes.status).toBe(204);
    expect([201, 400]).toContain(requestRes.status);
    const active = await (await admin()).query(
      "select 1 from app.exchanges where partner_household_id = $1 and status = any($2::text[])",
      [b.householdId, ACTIVE_STATUSES],
    );
    expect(active.rowCount).toBe(0);
  });
});

describe("アバターの一覧（GET /v1/avatars）", () => {
  it("キーと絵を返す", async () => {
    const list = await json(await call("/v1/avatars"));
    expect(list.items).toContainEqual({ key: "lion", emoji: "🦁" });
  });
});
