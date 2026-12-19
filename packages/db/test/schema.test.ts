import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../src/testing";
import { Fixtures } from "../src/fixtures";

let db: TestDb;
let f: Fixtures;

beforeAll(async () => {
  db = await createTestDb();
  f = new Fixtures(db.admin);
});
afterAll(async () => {
  await db?.close();
});

/** 制約の違反で拒まれることを確かめる。拒まれた制約の種類（SQLSTATE）も確かめる */
async function expectRejected(sql: string, params: unknown[], code: string) {
  await expect(db.admin.query(sql, params)).rejects.toMatchObject({ code });
}
const CHECK = "23514";
const FOREIGN_KEY = "23503";
const UNIQUE = "23505";
const RAISED = "P0001";

describe("外からの読み書きを止める（SEC-02, SEC-03）", () => {
  it("app スキーマのすべてのテーブルで RLS が有効", async () => {
    const { rows } = await db.admin.query<{ tablename: string; rowsecurity: boolean }>(
      "select tablename, rowsecurity from pg_tables where schemaname = 'app'",
    );
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.filter((r) => !r.rowsecurity)).toEqual([]);
  });

  it("Data API のロール（anon, authenticated）は app スキーマを使えない", async () => {
    for (const role of ["anon", "authenticated"]) {
      const { rows } = await db.admin.query<{ ok: boolean }>("select has_schema_privilege($1, 'app', 'usage') as ok", [
        role,
      ]);
      expect(rows[0].ok, role).toBe(false);
    }
  });

  it("API のロールのクエリは5秒で止まる（SEC-07）", async () => {
    const { rows } = await db.api.query<{ statement_timeout: string }>("show statement_timeout");
    expect(rows[0].statement_timeout).toBe("5s");
  });

  it("API のロールでテーブルを読み書きできる（RLS のポリシーが効いている）", async () => {
    const { rows } = await db.api.query<{ key: string }>("select key from app.service_switches order by key");
    expect(rows.map((r) => r.key)).toEqual(["exchange_request", "listing", "signup"]);
  });

  it("API のロールは、テーブルを消したり作ったりできない", async () => {
    await expect(db.api.query("drop table app.messages")).rejects.toMatchObject({ code: "42501" });
    await expect(db.api.query("create table app.x (id int)")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("DB の制約で不正なデータを防ぐ（NFR-DI-05）", () => {
  it("ニックネームは10文字まで（D-041）", async () => {
    const hh = await f.household();
    await expectRejected(
      "insert into app.child_profiles (household_id, nickname, avatar) values ($1, $2, 'lion')",
      [hh, "あ".repeat(11)],
      CHECK,
    );
    await db.admin.query("insert into app.child_profiles (household_id, nickname, avatar) values ($1, $2, 'lion')", [
      hh,
      "あ".repeat(10),
    ]);
  });

  it("別の家庭の子供の出品は作れない", async () => {
    const a = await f.family();
    const b = await f.family();
    await expectRejected(
      `insert into app.listings (household_id, child_profile_id, category_id, name, condition)
       values ($1, $2, $3, 'x', 'good')`,
      [a.householdId, b.childId, await f.category()],
      FOREIGN_KEY,
    );
  });

  it("写真は1つの出品に3枚まで", async () => {
    const listing = await f.listing(await f.family());
    await expectRejected(
      "insert into app.listing_images (listing_id, object_key, position, width, height) values ($1, 'k4', 3, 10, 10)",
      [listing],
      CHECK,
    );
  });

  it("同じ家庭どうしでは交換できない（BR-21）", async () => {
    const a = await f.family();
    const sibling = await f.child(a.householdId);
    await expect(
      f.exchange({ requester: a, partner: { householdId: a.householdId, childId: sibling }, give: [], get: [] }),
    ).rejects.toMatchObject({ code: CHECK });
  });

  it("進行中の交換には期限があり、終わった交換には終了日時と理由がある", async () => {
    const a = await f.family();
    const b = await f.family();
    await expectRejected(
      `insert into app.exchanges (requester_household_id, requester_child_id, partner_household_id, partner_child_id, status)
       values ($1, $2, $3, $4, 'pending_own_parent')`,
      [a.householdId, a.childId, b.householdId, b.childId],
      CHECK,
    );
    await expectRejected(
      `insert into app.exchanges (requester_household_id, requester_child_id, partner_household_id, partner_child_id, status, step_deadline_at)
       values ($1, $2, $3, $4, 'cancelled', now())`,
      [a.householdId, a.childId, b.householdId, b.childId],
      CHECK,
    );
  });

  it("同じおもちゃを2つの交換で確保できない（NFR-DI-01 の最後の守り）", async () => {
    const a = await f.family();
    const b = await f.family();
    const c = await f.family();
    const toy = await f.listing(b);
    const e1 = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [toy] });
    const e2 = await f.exchange({ requester: c, partner: b, give: [await f.listing(c)], get: [toy] });
    await db.admin.query("insert into app.listing_reservations (listing_id, exchange_id) values ($1, $2)", [toy, e1]);
    await expectRejected(
      "insert into app.listing_reservations (listing_id, exchange_id) values ($1, $2)",
      [toy, e2],
      UNIQUE,
    );
  });

  it("交換に含まれていないおもちゃは確保できない", async () => {
    const a = await f.family();
    const b = await f.family();
    const e = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [await f.listing(b)] });
    const other = await f.listing(b);
    await expectRejected(
      "insert into app.listing_reservations (listing_id, exchange_id) values ($1, $2)",
      [other, e],
      FOREIGN_KEY,
    );
  });

  it("交換の出来事は書き換えも削除もできない（FR-051）", async () => {
    const a = await f.family();
    const b = await f.family();
    const e = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [await f.listing(b)] });
    await db.admin.query(
      "insert into app.exchange_events (exchange_id, action, to_status, actor_type) values ($1, 'requested', 'pending_own_parent', 'system')",
      [e],
    );
    await expectRejected("update app.exchange_events set to_status = 'cancelled' where exchange_id = $1", [e], RAISED);
    await expectRejected("delete from app.exchange_events where exchange_id = $1", [e], RAISED);
  });
});
