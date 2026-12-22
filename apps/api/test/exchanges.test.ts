import { describe, expect, it } from "vitest";
import { admin, call, enterParentMode, errorCode, fixtures, newFamily, type TestFamily } from "./support";

/**
 * 交換の申請・操作・メッセージ（09 §2〜§4、11 §5.4、D-040, D-049）。
 * 同じ DB を他のテストのファイルと使うため、テストごとに新しい家庭を作る。
 */

type Json = Record<string, unknown>;
type Exchange = {
  id: string;
  status: string;
  role: string;
  actions: string[];
  endReason?: string | null;
  otherHousehold?: { displayName: string };
  stepDeadlineAt?: string | null;
  give: { listingId: string }[];
  get: { listingId: string }[];
  receipt?: { mine: boolean; other: boolean };
};

const json = async (res: Response) => (await res.json()) as Json;
const newKey = () => crypto.randomUUID();
const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

/** 保護者モードの鍵（家庭ごとに1回だけ取り、使い回す） */
const keys = new Map<string, string>();
async function parentKey(f: TestFamily) {
  if (!keys.has(f.householdId)) keys.set(f.householdId, await enterParentMode(f));
  return keys.get(f.householdId)!;
}

async function listing(f: TestFamily, status = "published") {
  return (await fixtures()).listing(owner(f), status);
}

async function request(f: TestFamily, give: string[], get: string[], key = newKey(), childId = f.childId) {
  return call("/v1/exchanges", {
    method: "POST",
    token: f.token,
    childId,
    headers: { "Idempotency-Key": key },
    body: { giveListingIds: give, getListingIds: get },
  });
}

type ActOptions = { asChild?: boolean; childId?: string; key?: string; body?: Json };
async function act(f: TestFamily, id: string, action: string, opts: ActOptions = {}) {
  return call(`/v1/exchanges/${id}/actions`, {
    method: "POST",
    token: f.token,
    ...(opts.asChild ? { childId: opts.childId ?? f.childId } : { parentKey: await parentKey(f) }),
    headers: { "Idempotency-Key": opts.key ?? newKey() },
    body: { action, ...opts.body },
  });
}

async function expectAct(f: TestFamily, id: string, action: string, status: number, opts: ActOptions = {}) {
  const res = await act(f, id, action, opts);
  expect(res.status, `${action} の結果`).toBe(status);
  return res;
}

/** 申請した家庭 a（出す give）と、相手の家庭 b（もらう get） */
async function pair() {
  const a = await newFamily();
  const b = await newFamily();
  return { a, b, give: await listing(a), get: await listing(b) };
}

async function requested() {
  const p = await pair();
  const res = await request(p.a, [p.give], [p.get]);
  expect(res.status).toBe(201);
  return { ...p, id: ((await json(res)) as unknown as Exchange).id };
}

async function established() {
  const p = await requested();
  await expectAct(p.a, p.id, "own_parent_approve", 200);
  await expectAct(p.b, p.id, "partner_child_accept", 200, { asChild: true });
  await expectAct(p.b, p.id, "partner_parent_approve", 200);
  return p;
}

async function exchangeRow(id: string) {
  const r = await (await admin()).query<{ status: string; end_reason: string | null }>(
    "select status, end_reason from app.exchanges where id = $1",
    [id],
  );
  return r.rows[0];
}

async function listingStatus(id: string) {
  return (await (await admin()).query<{ status: string }>("select status from app.listings where id = $1", [id])).rows[0].status;
}

/** その家庭の保護者に予約された通知の種類 */
async function notifications(f: TestFamily, exchangeId: string) {
  const r = await (await admin()).query<{ template: string }>(
    `select o.template from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
      where g.household_id = $1 and o.payload->>'exchangeId' = $2 order by o.created_at, o.template`,
    [f.householdId, exchangeId],
  );
  return r.rows.map((x) => x.template);
}

async function getAs(f: TestFamily, id: string, opts: { asChild?: boolean; childId?: string } = {}) {
  return call(`/v1/exchanges/${id}`, {
    token: f.token,
    ...(opts.asChild ? { childId: opts.childId ?? f.childId } : { parentKey: await parentKey(f) }),
  });
}

// ---------------------------------------------------------------

describe("交換の基本の流れ（09 §2、BR-22）", () => {
  it("申請 → 承認 → いいよ → 成立 → 双方の受け取りで完了。おもちゃの状態と通知も変わる", async () => {
    const { a, b, give, get, id } = await requested();
    expect((await exchangeRow(id)).status).toBe("pending_own_parent");

    await expectAct(a, id, "own_parent_approve", 200);
    await expectAct(b, id, "partner_child_accept", 200, { asChild: true });
    const est = (await json(await expectAct(b, id, "partner_parent_approve", 200))) as unknown as Exchange;
    expect(est.status).toBe("established");
    expect(await listingStatus(give)).toBe("reserved");
    expect(await listingStatus(get)).toBe("reserved");

    const first = (await json(await expectAct(a, id, "confirm_receipt", 200))) as unknown as Exchange;
    expect(first.status).toBe("established");
    expect(first.receipt).toEqual({ mine: true, other: false });
    // 片方の確認から7日後に自動で完了する（09 §2.4）
    const days = (Date.parse(first.stepDeadlineAt!) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);

    const done = (await json(await expectAct(b, id, "confirm_receipt", 200))) as unknown as Exchange;
    expect(done.status).toBe("completed");
    expect(done.endReason).toBe("both_confirmed");
    expect(await listingStatus(give)).toBe("exchanged");
    expect(await listingStatus(get)).toBe("exchanged");
    const reservations = await (await admin()).query("select 1 from app.listing_reservations where exchange_id = $1", [id]);
    expect(reservations.rowCount).toBe(0);

    expect(await notifications(a, id)).toEqual(
      expect.arrayContaining(["exchange_requested", "exchange_established", "exchange_completed"]),
    );
    expect(await notifications(b, id)).toEqual(
      expect.arrayContaining(["exchange_received", "exchange_partner_child_accepted", "exchange_established", "exchange_completed"]),
    );
  });

  it("出来事がすべて記録される（T-05）", async () => {
    const { id, a, b } = await established();
    await expectAct(a, id, "confirm_receipt", 200);
    await expectAct(b, id, "confirm_receipt", 200);
    const ev = await (await admin()).query<{ action: string; actor_type: string }>(
      "select action, actor_type from app.exchange_events where exchange_id = $1 order by occurred_at, action",
      [id],
    );
    expect(ev.rows.map((r) => `${r.action}:${r.actor_type}`)).toEqual([
      "requested:child",
      "own_parent_approve:guardian",
      "partner_child_accept:child",
      "partner_parent_approve:guardian",
      "confirm_receipt:guardian",
      "confirm_receipt:guardian",
    ]);
  });

  it("申請した側の保護者が承認するまで、相手の家庭には見えない（BR-23）", async () => {
    const { a, b, id } = await requested();
    expect((await getAs(b, id)).status).toBe(404);
    const list = await json(await call("/v1/exchanges", { token: b.token, parentKey: await parentKey(b) }));
    expect((list.items as Exchange[]).map((e) => e.id)).not.toContain(id);
    await expectAct(a, id, "own_parent_approve", 200);
    expect((await getAs(b, id)).status).toBe(200);
  });

  it("相手に届く前にキャンセル・却下された交換は、相手の家庭には見えないまま", async () => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "cancel", 200);
    expect((await getAs(b, id)).status).toBe(404);
    expect(await notifications(b, id)).toEqual([]);
  });

  it.each([
    ["いやだ", "partner_child_decline", "declined_by_partner_child", "declined"],
    ["拒否", "partner_parent_reject", "rejected_by_partner_parent", "rejected"],
  ])("相手の「%s」で終わり、申請した家庭に知らせる", async (_, action, status, reason) => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    if (action === "partner_parent_reject") await expectAct(b, id, "partner_child_accept", 200, { asChild: true });
    await expectAct(b, id, action, 200, { asChild: action === "partner_child_decline" });
    expect(await exchangeRow(id)).toEqual({ status, end_reason: reason });
    expect(await notifications(a, id)).toContain("exchange_ended");
  });
});

// ---------------------------------------------------------------

describe("操作できる人（NFR-SE-02, 03、D-025）", () => {
  it("子供の「いいよ」は、申請を受けた子供本人だけ", async () => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    const sibling = await (await fixtures()).child(b.householdId);
    // きょうだいには、その交換は見えない（D-049）
    await expectAct(b, id, "partner_child_accept", 404, { asChild: true, childId: sibling });
    // 保護者モードでは子供の操作はできない（保護者は子供の返事を覆せない。D-021）
    expect(await errorCode(await expectAct(b, id, "partner_child_accept", 403))).toBe("child_mode_required");
    // 申請した側の子供もできない
    expect(await errorCode(await expectAct(a, id, "partner_child_accept", 403, { asChild: true }))).toBe("action_not_allowed");
  });

  it("保護者の操作は、子供モードではできない", async () => {
    const { a, id } = await requested();
    expect(await errorCode(await expectAct(a, id, "own_parent_approve", 403, { asChild: true }))).toBe("parent_mode_required");
  });

  it.each([
    ["相手が、申請した側の承認をする", "b", "own_parent_approve"],
    ["申請した側が、相手の承認をする", "a", "partner_parent_approve"],
    ["相手が、成立前にキャンセルする", "b", "cancel"],
  ] as const)("%s → 403", async (_, who, action) => {
    const p = await requested();
    await expectAct(p.a, p.id, "own_parent_approve", 200);
    await expectAct(p.b, p.id, "partner_child_accept", 200, { asChild: true });
    expect(await errorCode(await expectAct(p[who], p.id, action, 403))).toBe("action_not_allowed");
  });

  it("関係のない家庭からは、交換が見えず操作もできない（404）", async () => {
    const { id } = await established();
    const stranger = await newFamily();
    expect((await getAs(stranger, id)).status).toBe(404);
    await expectAct(stranger, id, "cancel", 404);
  });

  it("今の状態でできない操作は 409（2回目の承認など）", async () => {
    const { a, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    expect(await errorCode(await expectAct(a, id, "own_parent_approve", 409))).toBe("exchange_state_conflict");
    await expectAct(a, id, "confirm_receipt", 409);
  });

  it("できる操作の一覧（actions）は、見る人ごとに違う", async () => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    const forChild = (await json(await getAs(b, id, { asChild: true }))) as unknown as Exchange;
    expect(forChild.actions.sort()).toEqual(["partner_child_accept", "partner_child_decline"]);
    const forParentB = (await json(await getAs(b, id))) as unknown as Exchange;
    expect(forParentB.actions).toEqual([]);
    const forParentA = (await json(await getAs(a, id))) as unknown as Exchange;
    expect(forParentA.actions).toEqual(["cancel"]);
  });
});

// ---------------------------------------------------------------

describe("子供の画面（D-049）", () => {
  it("自分の交換だけ見え、相手の家庭の名前・期限・終わり方の理由は出さない", async () => {
    const { a, id } = await requested();
    const sibling = await (await fixtures()).child(a.householdId);
    const forChild = (await json(await getAs(a, id, { asChild: true }))) as unknown as Exchange;
    expect(forChild.role).toBe("requester");
    expect(forChild).not.toHaveProperty("otherHousehold");
    expect(forChild).not.toHaveProperty("stepDeadlineAt");
    expect(forChild).not.toHaveProperty("endReason");
    // きょうだいの交換は見えない
    expect((await getAs(a, id, { asChild: true, childId: sibling })).status).toBe(404);
    const list = await json(await call("/v1/exchanges", { token: a.token, childId: sibling }));
    expect(list.items).toEqual([]);
    // 保護者の画面には出す
    const forParent = (await json(await getAs(a, id))) as unknown as Exchange;
    expect(forParent.otherHousehold?.displayName).toEqual(expect.any(String));
  });

  it("子供モードで子供を選んでいないときは 403", async () => {
    const { a, id } = await requested();
    const res = await call(`/v1/exchanges/${id}`, { token: a.token });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("child_invalid");
  });

  it("進行中と、終わったものを分けて返す", async () => {
    const { a, id } = await requested();
    const other = await requested();
    void other;
    await expectAct(a, id, "cancel", 200);
    const active = await json(await call("/v1/exchanges?state=active", { token: a.token, childId: a.childId }));
    const ended = await json(await call("/v1/exchanges?state=ended", { token: a.token, childId: a.childId }));
    expect((active.items as Exchange[]).map((e) => e.id)).not.toContain(id);
    expect((ended.items as Exchange[]).map((e) => e.id)).toEqual([id]);
  });
});

// ---------------------------------------------------------------

describe("申請の決まり（E-01、§4、D-040, D-049）", () => {
  it.each([
    ["出す0こ", 0, 1, 400],
    ["出す3こ・もらう3こ", 3, 3, 201],
    ["出す4こ", 4, 1, 400],
    ["もらう4こ", 1, 4, 400],
  ])("%s → %i（境界値）", async (_, giveCount, getCount, status) => {
    const a = await newFamily();
    const b = await newFamily();
    const give = [];
    const get = [];
    for (let i = 0; i < giveCount; i++) give.push(await listing(a));
    for (let i = 0; i < getCount; i++) get.push(await listing(b));
    expect((await request(a, give, get)).status).toBe(status);
  });

  it("出すおもちゃは、申請する子供の公開中の出品だけ", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const sibling = await (await fixtures()).child(a.householdId);
    const siblingToy = await (await fixtures()).listing({ householdId: a.householdId, childId: sibling });
    const get = await listing(b);
    expect((await request(a, [siblingToy], [get])).status).toBe(400);
    expect((await request(a, [await listing(a, "pending_approval")], [get])).status).toBe(400);
  });

  it("もらうおもちゃは、1人の相手の、見えている公開中の出品だけ", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const c = await newFamily();
    const give = await listing(a);
    expect((await request(a, [give], [await listing(b), await listing(c)])).status).toBe(400);
    expect((await request(a, [give], [await listing(a)])).status).toBe(400);
    expect((await request(a, [give], [await listing(b, "reserved")])).status).toBe(400);
  });

  it("1人の子供が進められる申請は3件まで（同時に送っても超えない）", async () => {
    const a = await newFamily();
    const give = await listing(a);
    const others = await Promise.all(Array.from({ length: 5 }, () => newFamily()));
    const gets = await Promise.all(others.map((o) => listing(o)));
    const results = await Promise.all(gets.map((g) => request(a, [give], [g])));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 422, 422]);
    expect(await errorCode(results.find((r) => r.status === 422)!)).toBe("exchange_limit");
  });

  it("1つの出品に届いている成立前の申請は5件まで", async () => {
    const b = await newFamily();
    const get = await listing(b);
    for (let i = 0; i < 5; i++) {
      const a = await newFamily();
      expect((await request(a, [await listing(a)], [get])).status).toBe(201);
    }
    const sixth = await newFamily();
    const res = await request(sixth, [await listing(sixth)], [get]);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("listing_crowded");
  });

  it("同じ「もらうおもちゃ」の申請は、進行中なら2つ目を出せない", async () => {
    const { a, give, get } = await requested();
    void give;
    const res = await request(a, [await listing(a)], [get]);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("duplicate_request");
  });

  it("12歳になった子供は申請できない", async () => {
    const { a, give, get } = await pair();
    const twelve = new Date();
    twelve.setUTCFullYear(twelve.getUTCFullYear() - 12, twelve.getUTCMonth(), 1);
    await (await admin()).query("update app.child_profiles set birth_month = $2 where id = $1", [
      a.childId,
      twelve.toISOString().slice(0, 10),
    ]);
    const res = await request(a, [give], [get]);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("child_not_eligible");
  });

  it("交換の受け付けを止めているときは 422（FR-085）", async () => {
    const { a, give, get } = await pair();
    const db = await admin();
    await db.query("update app.service_switches set is_enabled = false where key = 'exchange_request'");
    try {
      const res = await request(a, [give], [get]);
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("exchange_paused");
    } finally {
      await db.query("update app.service_switches set is_enabled = true where key = 'exchange_request'");
    }
  });

  it("1家庭で1時間に20回まで（11 §8）", async () => {
    const { a, give, get, id } = await requested();
    void give;
    void get;
    // 19回分の申請の出来事を足して、合計20回にする
    await (await admin()).query(
      `insert into app.exchange_events (exchange_id, action, to_status, actor_type, actor_household_id, actor_child_id)
       select $1, 'requested', 'pending_own_parent', 'child', $2, $3 from generate_series(1, 19)`,
      [id, a.householdId, a.childId],
    );
    const res = await request(a, [await listing(a)], [await listing(await newFamily())]);
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------

describe("2回押し（Idempotency-Key、T-03、FR-050）", () => {
  it("同じキーの申請は、1回目と同じ結果を返し、交換は1つだけ", async () => {
    const { a, give, get } = await pair();
    const key = newKey();
    const results = await Promise.all(Array.from({ length: 5 }, () => request(a, [give], [get], key)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const ids = new Set(await Promise.all(results.map(async (r) => ((await json(r)) as unknown as Exchange).id)));
    expect(ids.size).toBe(1);
    const n = await (await admin()).query("select 1 from app.exchanges where requester_child_id = $1", [a.childId]);
    expect(n.rowCount).toBe(1);
  });

  it("同じキーの操作は、2回目も成功として今の状態を返す", async () => {
    const { a, id } = await requested();
    const key = newKey();
    await expectAct(a, id, "own_parent_approve", 200, { key });
    const again = (await json(await expectAct(a, id, "own_parent_approve", 200, { key }))) as unknown as Exchange;
    expect(again.status).toBe("pending_partner_child");
  });

  it("同じキーを別の操作に使うと 422", async () => {
    const { a, id } = await requested();
    const key = newKey();
    await expectAct(a, id, "own_parent_approve", 200, { key });
    expect(await errorCode(await expectAct(a, id, "cancel", 422, { key }))).toBe("idempotency_key_reused");
  });

  it("キーがない・短いと 400", async () => {
    const { a, give, get } = await pair();
    const res = await call("/v1/exchanges", {
      method: "POST",
      token: a.token,
      childId: a.childId,
      body: { giveListingIds: [give], getListingIds: [get] },
    });
    expect(res.status).toBe(400);
    expect((await request(a, [give], [get], "short")).status).toBe(400);
  });
});

// ---------------------------------------------------------------

describe("成立と無効（E-08, E-15）", () => {
  it("成立すると、同じおもちゃを含む他の申請は無効になり、関係する家庭に知らせる", async () => {
    const p = await established();
    void p;
    const b = await newFamily();
    const get = await listing(b);
    const a1 = await newFamily();
    const a2 = await newFamily();
    const winner = ((await json(await request(a1, [await listing(a1)], [get]))) as unknown as Exchange).id;
    const loser = ((await json(await request(a2, [await listing(a2)], [get]))) as unknown as Exchange).id;
    for (const [fam, id] of [
      [a1, winner],
      [a2, loser],
    ] as const) {
      await expectAct(fam, id, "own_parent_approve", 200);
    }
    await expectAct(b, winner, "partner_child_accept", 200, { asChild: true });
    await expectAct(b, winner, "partner_parent_approve", 200);
    expect(await exchangeRow(loser)).toEqual({ status: "invalidated", end_reason: "other_exchange_established" });
    expect(await notifications(a2, loser)).toContain("exchange_ended");
  });

  it("相手の承認が同時に5回来ても、成立は1回だけ", async () => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    await expectAct(b, id, "partner_child_accept", 200, { asChild: true });
    await parentKey(b); // 鍵は先に取る（同時に取ると、最後の1つ以外は無効になる）
    const results = await Promise.all(Array.from({ length: 5 }, () => act(b, id, "partner_parent_approve")));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    const ev = await (await admin()).query("select 1 from app.exchange_events where exchange_id = $1 and action = 'partner_parent_approve'", [id]);
    expect(ev.rowCount).toBe(1);
  });

  it("同じ家庭の2台から、承認と却下が同時に来ても、片方だけが通る", async () => {
    const { a, b, give, get, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    await expectAct(b, id, "partner_child_accept", 200, { asChild: true });
    await parentKey(b);
    const [approve, reject] = await Promise.all([act(b, id, "partner_parent_approve"), act(b, id, "partner_parent_reject")]);
    expect([approve.status, reject.status].sort()).toEqual([200, 409]);
    const row = await exchangeRow(id);
    if (approve.status === 200) {
      expect(row.status).toBe("established");
      expect([await listingStatus(give), await listingStatus(get)]).toEqual(["reserved", "reserved"]);
    } else {
      expect(row).toEqual({ status: "rejected_by_partner_parent", end_reason: "rejected" });
      expect([await listingStatus(give), await listingStatus(get)]).toEqual(["published", "published"]);
    }
    const ev = await (await admin()).query("select 1 from app.exchange_events where exchange_id = $1 and action in ('partner_parent_approve', 'partner_parent_reject')", [id]);
    expect(ev.rowCount).toBe(1);
  });

  it("おもちゃが取り下げられたら、成立前の申請は無効になる（D-049）", async () => {
    const { a, b, give, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    const res = await call(`/v1/listings/${give}/withdraw`, { method: "POST", token: a.token, parentKey: await parentKey(a) });
    expect(res.status).toBe(204);
    expect(await exchangeRow(id)).toEqual({ status: "invalidated", end_reason: "listing_withdrawn" });
    expect(await notifications(b, id)).toContain("exchange_ended");
  });

  it("「来なかった」で一時停止中の家庭は、相手の承認ができない", async () => {
    const { a, b, id } = await requested();
    await expectAct(a, id, "own_parent_approve", 200);
    await expectAct(b, id, "partner_child_accept", 200, { asChild: true });
    await (await admin()).query("update app.households set exchange_restricted_at = now() where id = $1", [b.householdId]);
    expect(await errorCode(await expectAct(b, id, "partner_parent_approve", 422))).toBe("exchange_restricted");
  });
});

// ---------------------------------------------------------------

describe("成立後の終わり方（E-11〜E-13）", () => {
  it("キャンセルすると、おもちゃは公開中に戻り、確保とメッセージは消える", async () => {
    const { a, b, give, get, id } = await established();
    await call(`/v1/exchanges/${id}/messages`, { method: "POST", token: a.token, parentKey: await parentKey(a), body: { body: "こんにちは" } });
    const res = (await json(await expectAct(b, id, "cancel", 200))) as unknown as Exchange;
    expect(res.status).toBe("cancelled");
    expect(res.endReason).toBe("cancelled_by_partner");
    expect(await listingStatus(give)).toBe("published");
    expect(await listingStatus(get)).toBe("published");
    const db = await admin();
    expect((await db.query("select 1 from app.listing_reservations where exchange_id = $1", [id])).rowCount).toBe(0);
    expect((await db.query("select 1 from app.messages where exchange_id = $1", [id])).rowCount).toBe(0);
    expect(await notifications(a, id)).toContain("exchange_ended");
  });

  it("その場で取りやめは、理由が必要", async () => {
    const { a, id } = await established();
    await expectAct(a, id, "call_off", 400);
    await expectAct(a, id, "call_off", 400, { body: { reason: "bad" } });
    await expectAct(a, id, "call_off", 200, { body: { reason: "not_as_pictured" } });
    expect(await exchangeRow(id)).toEqual({ status: "called_off", end_reason: "called_off_not_as_pictured" });
  });

  it("受け取りを確認した後は「来なかった」と報告できない。確認は1家庭1回", async () => {
    const { a, id } = await established();
    await expectAct(a, id, "confirm_receipt", 200);
    expect(await errorCode(await expectAct(a, id, "confirm_receipt", 409))).toBe("receipt_already_confirmed");
    expect(await errorCode(await expectAct(a, id, "report_no_show", 422))).toBe("no_show_after_receipt");
  });

  it("「来なかった」の報告は、90日以内に別々の2家庭からで、その家庭を一時停止する（09 §3）", async () => {
    const target = await newFamily();
    const db = await admin();
    const restricted = async () =>
      (await db.query<{ r: boolean }>("select exchange_restricted_at is not null as r from app.households where id = $1", [target.householdId]))
        .rows[0].r;

    for (const [n, expected] of [
      [1, false],
      [2, true],
    ] as const) {
      const reporter = await newFamily();
      const res = await request(reporter, [await listing(reporter)], [await listing(target)]);
      const id = ((await json(res)) as unknown as Exchange).id;
      await expectAct(reporter, id, "own_parent_approve", 200);
      await expectAct(target, id, "partner_child_accept", 200, { asChild: true });
      await expectAct(target, id, "partner_parent_approve", 200);
      const done = (await json(await expectAct(reporter, id, "report_no_show", 200))) as unknown as Exchange;
      expect(done.endReason).toBe("no_show");
      expect(await notifications(target, id)).toContain("exchange_no_show_reported");
      expect(await restricted(), `${n}回目`).toBe(expected);
    }
    // 一時停止中は、新しい申請もできない
    const res = await request(target, [await listing(target)], [await listing(await newFamily())]);
    expect(await errorCode(res)).toBe("exchange_restricted");
  });

  it("同じ家庭からの2回の「来なかった」では、一時停止にしない", async () => {
    const target = await newFamily();
    const reporter = await newFamily();
    for (let i = 0; i < 2; i++) {
      const id = ((await json(await request(reporter, [await listing(reporter)], [await listing(target)]))) as unknown as Exchange).id;
      await expectAct(reporter, id, "own_parent_approve", 200);
      await expectAct(target, id, "partner_child_accept", 200, { asChild: true });
      await expectAct(target, id, "partner_parent_approve", 200);
      await expectAct(reporter, id, "report_no_show", 200);
    }
    const r = await (await admin()).query("select 1 from app.households where id = $1 and exchange_restricted_at is null", [target.householdId]);
    expect(r.rowCount).toBe(1);
  });
});

// ---------------------------------------------------------------

describe("メッセージ（FR-060〜063、R-06）", () => {
  async function send(f: TestFamily, id: string, body: string) {
    return call(`/v1/exchanges/${id}/messages`, { method: "POST", token: f.token, parentKey: await parentKey(f), body: { body } });
  }
  async function list(f: TestFamily, id: string) {
    return call(`/v1/exchanges/${id}/messages`, { token: f.token, parentKey: await parentKey(f) });
  }

  it("成立前は使えない（409）", async () => {
    const { a, id } = await requested();
    expect(await errorCode(await send(a, id, "こんにちは"))).toBe("messages_unavailable");
  });

  it("成立後は双方が送って読める。終わったら消え、使えなくなる", async () => {
    const { a, b, id } = await established();
    expect((await send(a, id, "日曜の10時はどうですか")).status).toBe(201);
    expect((await send(b, id, "大丈夫です")).status).toBe(201);
    const forB = await json(await list(b, id));
    expect((forB.items as { body: string; mine: boolean }[]).map((m) => [m.body, m.mine])).toEqual([
      ["日曜の10時はどうですか", false],
      ["大丈夫です", true],
    ]);
    await expectAct(a, id, "confirm_receipt", 200);
    await expectAct(b, id, "confirm_receipt", 200);
    expect((await list(a, id)).status).toBe(409);
    expect((await (await admin()).query("select 1 from app.messages where exchange_id = $1", [id])).rowCount).toBe(0);
  });

  it.each([
    ["500文字", "あ".repeat(500), 201],
    ["501文字", "あ".repeat(501), 400],
    ["空白だけ", "   ", 400],
  ])("%s → %i（境界値）", async (_, body, status) => {
    const { a, id } = await established();
    expect((await send(a, id, body)).status).toBe(status);
  });

  it("新しいメッセージの通知は、1時間に1通までにまとめる", async () => {
    const { a, b, id } = await established();
    await send(a, id, "1通目");
    await send(a, id, "2通目");
    expect((await notifications(b, id)).filter((t) => t === "new_message").length).toBe(1);
    expect((await notifications(a, id)).filter((t) => t === "new_message").length).toBe(0);
  });

  it("関係のない家庭は読めない（404）", async () => {
    const { id } = await established();
    expect((await list(await newFamily(), id)).status).toBe(404);
  });
});
