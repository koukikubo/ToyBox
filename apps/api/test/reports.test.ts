import { describe, expect, it } from "vitest";
import { admin, call, enterParentMode, errorCode, fixtures, newFamily, type TestFamily } from "./support";

/** 通報（11 §5.5、09 §5、FR-070〜073、BR-41、D-039, D-040, D-049） */

const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

async function report(f: TestFamily, target: Record<string, string>, category = "other", note = "") {
  return call("/v1/reports", {
    method: "POST",
    token: f.token,
    parentKey: await enterParentMode(f),
    body: { target, category, note },
  });
}

async function listingStatus(id: string) {
  return (await (await admin()).query<{ status: string }>("select status from app.listings where id = $1", [id])).rows[0].status;
}

/** a が b の出品を申請し、指定の段階まで進めた交換 */
async function exchangeBetween(a: TestFamily, b: TestFamily, get: string, stage: "pending" | "established") {
  const f = await fixtures();
  const give = await f.listing(owner(a));
  const res = await call("/v1/exchanges", {
    method: "POST",
    token: a.token,
    childId: a.childId,
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: { giveListingIds: [give], getListingIds: [get] },
  });
  expect(res.status).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  const step = async (fam: TestFamily, action: string, asChild = false) => {
    const r = await call(`/v1/exchanges/${id}/actions`, {
      method: "POST",
      token: fam.token,
      ...(asChild ? { childId: fam.childId } : { parentKey: await enterParentMode(fam) }),
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { action },
    });
    expect(r.status).toBe(200);
  };
  await step(a, "own_parent_approve");
  if (stage === "established") {
    await step(b, "partner_child_accept", true);
    await step(b, "partner_parent_approve");
  }
  return id;
}

async function exchangeStatus(id: string) {
  return (await (await admin()).query<{ status: string; end_reason: string | null }>(
    "select status, end_reason from app.exchanges where id = $1",
    [id],
  )).rows[0];
}

describe("出品の通報と、自動で非公開にする基準（09 §5.1）", () => {
  it.each(["child_personal_info", "prohibited_item"])("重大な通報（%s）は1件で非公開になる", async (category) => {
    const me = await newFamily();
    const id = await (await fixtures()).listing(owner(await newFamily()));
    expect((await report(me, { type: "listing", listingId: id }, category)).status).toBe(201);
    expect(await listingStatus(id)).toBe("hidden");
  });

  it("その他の通報は、別々の3家庭からで非公開になる", async () => {
    const id = await (await fixtures()).listing(owner(await newFamily()));
    for (const expected of ["published", "published", "hidden"]) {
      expect((await report(await newFamily(), { type: "listing", listingId: id }, "not_as_pictured")).status).toBe(201);
      expect(await listingStatus(id)).toBe(expected);
    }
  });

  it("同じ家庭が同じ出品を2回通報しても1件（409、BR-41）", async () => {
    const me = await newFamily();
    const id = await (await fixtures()).listing(owner(await newFamily()));
    expect((await report(me, { type: "listing", listingId: id })).status).toBe(201);
    const again = await report(me, { type: "listing", listingId: id });
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe("already_reported");
  });

  it("同時に3家庭から通報しても、正しく数えて非公開になる", async () => {
    const id = await (await fixtures()).listing(owner(await newFamily()));
    const reporters = await Promise.all(Array.from({ length: 3 }, () => newFamily()));
    const results = await Promise.all(reporters.map((r) => report(r, { type: "listing", listingId: id })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(await listingStatus(id)).toBe("hidden");
  });

  it("一時停止した時点で、成立の前後とも交換を終わりにし、お気に入りも外す。出品した家庭に知らせる（D-056）", async () => {
    const b = await newFamily();
    const f = await fixtures();
    const pendingToy = await f.listing(owner(b));
    const reservedToy = await f.listing(owner(b));
    const a1 = await newFamily();
    const a2 = await newFamily();
    const pending = await exchangeBetween(a1, b, pendingToy, "pending");
    const est = await exchangeBetween(a2, b, reservedToy, "established");
    await (await admin()).query("insert into app.favorites (child_profile_id, listing_id) values ($1, $2)", [a1.childId, pendingToy]);

    expect((await report(a1, { type: "listing", listingId: pendingToy }, "prohibited_item")).status).toBe(201);
    expect(await exchangeStatus(pending)).toEqual({ status: "invalidated", end_reason: "listing_hidden" });
    expect((await (await admin()).query("select 1 from app.favorites where listing_id = $1", [pendingToy])).rowCount).toBe(0);

    // 確保中のおもちゃも、交換の相手なら通報できる。成立後の交換も終わり、相手のおもちゃは公開中に戻る
    expect((await report(a2, { type: "listing", listingId: reservedToy }, "prohibited_item")).status).toBe(201);
    expect(await listingStatus(reservedToy)).toBe("hidden");
    expect(await exchangeStatus(est)).toEqual({ status: "cancelled", end_reason: "listing_hidden" });
    const give = await (await admin()).query<{ listing_id: string }>(
      "select listing_id from app.exchange_items where exchange_id = $1 and side = 'give'",
      [est],
    );
    expect(await listingStatus(give.rows[0].listing_id)).toBe("published");
    expect((await (await admin()).query("select 1 from app.listing_reservations where exchange_id = $1", [est])).rowCount).toBe(0);
    const notes = await (await admin()).query<{ template: string }>(
      `select o.template from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
        where g.household_id = $1 and o.template = 'listing_hidden'`,
      [b.householdId],
    );
    expect(notes.rowCount).toBe(2);
  });

  it("その家庭の出品への禁止事項の通報が、90日で別の家庭から3件になったら、一時停止ではなく削除する（D-056）", async () => {
    const b = await newFamily();
    const f = await fixtures();
    const toys = [await f.listing(owner(b)), await f.listing(owner(b)), await f.listing(owner(b))];
    const reporters = [await newFamily(), await newFamily(), await newFamily()];
    for (let i = 0; i < 2; i++) {
      expect((await report(reporters[i], { type: "listing", listingId: toys[i] }, "child_personal_info")).status).toBe(201);
      expect(await listingStatus(toys[i])).toBe("hidden");
    }
    expect((await report(reporters[2], { type: "listing", listingId: toys[2] }, "prohibited_item")).status).toBe(201);
    expect(await listingStatus(toys[2])).toBe("removed");
    const r = await (await admin()).query<{ status: string }>("select status from app.reports where target_listing_id = $1", [toys[2]]);
    expect(r.rows[0].status).toBe("resolved");
  });

  it("自分の出品・見えない出品・ない出品は通報できない（404）", async () => {
    const me = await newFamily();
    const f = await fixtures();
    for (const id of [
      await f.listing(owner(me)),
      await f.listing(owner(await newFamily()), "pending_approval"),
      crypto.randomUUID(),
    ]) {
      expect((await report(me, { type: "listing", listingId: id })).status).toBe(404);
    }
  });
});

describe("家庭・交換・メッセージの通報（09 §5.2）", () => {
  it("家庭の通報は、交換の相手の家庭を指す。自動では何もしない", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const id = await exchangeBetween(a, b, await (await fixtures()).listing(owner(b)), "established");
    const res = await report(a, { type: "household", exchangeId: id }, "other", "約束を守らない");
    expect(res.status).toBe(201);
    const row = await (await admin()).query<{ target_household_id: string }>(
      "select target_household_id from app.reports where id = $1",
      [((await res.json()) as { id: string }).id],
    );
    expect(row.rows[0].target_household_id).toBe(b.householdId);
    expect((await exchangeStatus(id)).status).toBe("established");
  });

  it("メッセージの通報では、その交換のメッセージをすべて写し取る（D-049）", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const id = await exchangeBetween(a, b, await (await fixtures()).listing(owner(b)), "established");
    for (const [fam, body] of [
      [a, "こんにちは"],
      [b, "よくない言葉"],
    ] as const) {
      await call(`/v1/exchanges/${id}/messages`, { method: "POST", token: fam.token, parentKey: await enterParentMode(fam), body: { body } });
    }
    const res = await report(a, { type: "message", exchangeId: id }, "message_violation");
    expect(res.status).toBe(201);
    const reportId = ((await res.json()) as { id: string }).id;
    const ev = await (await admin()).query<{ body: string }>(
      "select body from app.report_message_evidence where report_id = $1 order by sent_at",
      [reportId],
    );
    expect(ev.rows.map((r) => r.body)).toEqual(["こんにちは", "よくない言葉"]);
  });

  it("成立前の交換のメッセージは通報できない（メッセージがない）", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const id = await exchangeBetween(a, b, await (await fixtures()).listing(owner(b)), "pending");
    expect((await report(a, { type: "message", exchangeId: id })).status).toBe(409);
  });

  it("関係のない交換・相手から見えない交換は通報できない（404）", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const f = await fixtures();
    const id = await exchangeBetween(a, b, await f.listing(owner(b)), "established");
    expect((await report(await newFamily(), { type: "exchange", exchangeId: id })).status).toBe(404);

    // 申請した側の保護者が承認する前の交換は、相手からは見えない
    const c = await newFamily();
    const res = await call("/v1/exchanges", {
      method: "POST",
      token: c.token,
      childId: c.childId,
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { giveListingIds: [await f.listing(owner(c))], getListingIds: [await f.listing(owner(b))] },
    });
    const hidden = ((await res.json()) as { id: string }).id;
    expect((await report(b, { type: "household", exchangeId: hidden })).status).toBe(404);
  });
});

describe("入力と回数の制限", () => {
  it.each([
    ["メモ500文字", { note: "あ".repeat(500) }, 201],
    ["メモ501文字", { note: "あ".repeat(501) }, 400],
    ["種類が決まった値でない", { category: "spam" }, 400],
  ])("%s → %i", async (_, overrides, status) => {
    const me = await newFamily();
    const id = await (await fixtures()).listing(owner(await newFamily()));
    const res = await call("/v1/reports", {
      method: "POST",
      token: me.token,
      parentKey: await enterParentMode(me),
      body: { target: { type: "listing", listingId: id }, category: "other", note: "", ...overrides },
    });
    expect(res.status).toBe(status);
  });

  it("1家庭で1日に10件まで（11 §8）", async () => {
    const me = await newFamily();
    const f = await fixtures();
    const db = await admin();
    // 9件を直接入れて、10件目を API で送る
    for (let i = 0; i < 9; i++) {
      const id = await f.listing(owner(await newFamily()));
      await db.query(
        "insert into app.reports (reporter_household_id, target_type, target_listing_id, category) values ($1, 'listing', $2, 'other')",
        [me.householdId, id],
      );
    }
    expect((await report(me, { type: "listing", listingId: await f.listing(owner(await newFamily())) })).status).toBe(201);
    const over = await report(me, { type: "listing", listingId: await f.listing(owner(await newFamily())) });
    expect(over.status).toBe(429);
  });
});
