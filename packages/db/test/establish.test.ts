import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { establishExchange, type EstablishResult } from "../src";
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

const NOW = new Date("2027-01-10T03:00:00Z");

/** API と同じロールの接続を1本借りて成立させる */
async function establish(exchangeId: string, householdId: string): Promise<EstablishResult> {
  const client = await db.api.connect();
  try {
    return await establishExchange(client, { exchangeId, householdId, now: NOW });
  } finally {
    client.release();
  }
}

async function status(table: "exchanges" | "listings", id: string) {
  const { rows } = await db.admin.query<{ status: string }>(`select status from app.${table} where id = $1`, [id]);
  return rows[0].status;
}

describe("成立（遷移 E-08）", () => {
  it("おもちゃを確保し、受け渡しの期限を14日後にし、出来事を残す", async () => {
    const a = await f.family();
    const b = await f.family();
    const give = await f.listing(a);
    const get = await f.listing(b);
    const ex = await f.exchange({ requester: a, partner: b, give: [give], get: [get] });

    const r = await establish(ex, b.householdId);

    expect(r).toEqual({ ok: true, invalidatedExchangeIds: [] });
    const { rows } = await db.admin.query(
      "select status, established_at, step_deadline_at from app.exchanges where id = $1",
      [ex],
    );
    expect(rows[0].status).toBe("established");
    expect(rows[0].established_at.toISOString()).toBe(NOW.toISOString());
    expect(rows[0].step_deadline_at.toISOString()).toBe("2027-01-24T03:00:00.000Z");
    expect(await status("listings", give)).toBe("reserved");
    expect(await status("listings", get)).toBe("reserved");
    const res = await db.admin.query("select listing_id from app.listing_reservations where exchange_id = $1", [ex]);
    expect(res.rowCount).toBe(2);
    const ev = await db.admin.query("select action, actor_household_id from app.exchange_events where exchange_id = $1", [ex]);
    expect(ev.rows).toEqual([{ action: "partner_parent_approve", actor_household_id: b.householdId }]);
  });

  it("同じおもちゃを含む、成立前の他の申請を無効にする（例外 E-01、遷移 E-15）", async () => {
    const a = await f.family();
    const b = await f.family();
    const c = await f.family();
    const toy = await f.listing(b);
    const ex = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [toy] });
    const other = await f.exchange({
      requester: c,
      partner: b,
      give: [await f.listing(c)],
      get: [toy],
      status: "pending_partner_child",
    });

    const r = await establish(ex, b.householdId);

    expect(r).toEqual({ ok: true, invalidatedExchangeIds: [other] });
    const { rows } = await db.admin.query("select status, end_reason, step_deadline_at from app.exchanges where id = $1", [
      other,
    ]);
    expect(rows[0]).toEqual({ status: "invalidated", end_reason: "other_exchange_established", step_deadline_at: null });
    const ev = await db.admin.query("select action, from_status, actor_type from app.exchange_events where exchange_id = $1", [
      other,
    ]);
    expect(ev.rows).toEqual([{ action: "invalidated", from_status: "pending_partner_child", actor_type: "system" }]);
  });

  it("申請した側の家庭は成立させられない（状態の衝突として扱う）", async () => {
    const a = await f.family();
    const b = await f.family();
    const ex = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [await f.listing(b)] });
    expect(await establish(ex, a.householdId)).toEqual({ ok: false, reason: "state_conflict" });
    expect(await status("exchanges", ex)).toBe("pending_partner_parent");
  });

  it("2回目の承認は何も変えない（例外 E-05、NFR-DI-03）", async () => {
    const a = await f.family();
    const b = await f.family();
    const ex = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [await f.listing(b)] });
    expect((await establish(ex, b.householdId)).ok).toBe(true);
    expect(await establish(ex, b.householdId)).toEqual({ ok: false, reason: "state_conflict" });
    const ev = await db.admin.query("select 1 from app.exchange_events where exchange_id = $1", [ex]);
    expect(ev.rowCount).toBe(1);
  });

  it("おもちゃが先に別の交換で確保されていたら成立しない（例外 E-02）", async () => {
    const a = await f.family();
    const b = await f.family();
    const toy = await f.listing(b, "reserved");
    const ex = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [toy] });
    expect(await establish(ex, b.householdId)).toEqual({ ok: false, reason: "not_reservable" });
    expect(await status("exchanges", ex)).toBe("pending_partner_parent");
  });

  it("途中で失敗したら、何も変わらない（NFR-DI-04）", async () => {
    const a = await f.family();
    const b = await f.family();
    const c = await f.family();
    const give = await f.listing(a);
    const get = await f.listing(b);
    const ex = await f.exchange({ requester: a, partner: b, give: [give], get: [get] });
    // 「公開中」のままなのに確保の行だけがある、という壊れたデータを作り、3つ目の手順で失敗させる
    const stale = await f.exchange({ requester: c, partner: b, give: [await f.listing(c)], get: [get] });
    await db.admin.query("insert into app.listing_reservations (listing_id, exchange_id) values ($1, $2)", [get, stale]);

    expect(await establish(ex, b.householdId)).toEqual({ ok: false, reason: "reservation_conflict" });

    expect(await status("exchanges", ex)).toBe("pending_partner_parent");
    expect(await status("listings", give)).toBe("published");
    expect(await status("listings", get)).toBe("published");
    const res = await db.admin.query("select 1 from app.listing_reservations where exchange_id = $1", [ex]);
    expect(res.rowCount).toBe(0);
    const ev = await db.admin.query("select 1 from app.exchange_events where exchange_id = $1", [ex]);
    expect(ev.rowCount).toBe(0);
  });
});

describe("同時に成立させても、二重に成立しない（NFR-DI-01）", () => {
  const ROUNDS = 50;

  it(`同じおもちゃを含む2つの交換を、2本の接続から同時に成立させる（${ROUNDS}回）`, async () => {
    const reasons: Record<string, number> = {};
    for (let i = 0; i < ROUNDS; i++) {
      const a = await f.family();
      const b = await f.family();
      const c = await f.family();
      const toy = await f.listing(b);
      const e1 = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [toy] });
      const e2 = await f.exchange({ requester: c, partner: b, give: [await f.listing(c)], get: [toy] });

      const results = await Promise.all([establish(e1, b.householdId), establish(e2, b.householdId)]);

      expect(results.filter((r) => r.ok)).toHaveLength(1);
      for (const r of results) if (!r.ok) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
      const res = await db.admin.query("select exchange_id from app.listing_reservations where listing_id = $1", [toy]);
      expect(res.rowCount).toBe(1);
    }
    // 負けた側は、ロックを待ってから「公開中でない」と分かる。理由は必ず1回ずつ記録される
    expect(Object.values(reasons).reduce((s, n) => s + n, 0)).toBe(ROUNDS);
  });

  it("おもちゃの組み合わせが一部だけ重なる交換を、逆の順で同時に成立させても、デッドロックしない", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const a = await f.family();
      const b = await f.family();
      const c = await f.family();
      const x = await f.listing(b);
      const y = await f.listing(b);
      // e1 は x と y、e2 は y と x を含む（出品の ID の順でロックするので、書いた順は関係しない）
      const e1 = await f.exchange({ requester: a, partner: b, give: [await f.listing(a)], get: [x, y] });
      const e2 = await f.exchange({ requester: c, partner: b, give: [await f.listing(c)], get: [y, x] });

      const results = await Promise.all([establish(e2, b.householdId), establish(e1, b.householdId)]);

      expect(results.filter((r) => r.ok)).toHaveLength(1);
    }
  });
});
