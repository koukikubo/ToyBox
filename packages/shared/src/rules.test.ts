import { describe, expect, it } from "vitest";
import {
  ageAt,
  applyExchangeAction,
  createExchangeRequest,
  createListingRequest,
  createMockState,
  decideListing,
  isEligibleAge,
  isVisibleTo,
  sendMessage,
  withdrawListing,
  type Actor,
  type AppState,
  type Result,
} from "./index";

const now = new Date("2026-12-19T00:00:00Z");
const childA: Actor = { familyId: "fA", mode: "child", childId: "cA1" };
const parentA: Actor = { familyId: "fA", mode: "parent" };
const childB: Actor = { familyId: "fB", mode: "child", childId: "cB1" };
const parentB: Actor = { familyId: "fB", mode: "parent" };
const childC: Actor = { familyId: "fC", mode: "child", childId: "cC1" };
const parentC: Actor = { familyId: "fC", mode: "parent" };

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

/** A の子（たろう）が、B の子（はな）の l4 と、自分の l1 の交換を申請する */
function requested(): AppState {
  return must(
    createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, childA, "x1", now),
  );
}

function step(s: AppState, action: Parameters<typeof applyExchangeAction>[2], actor: Actor, id = "x1"): AppState {
  return must(applyExchangeAction(s, id, action, actor, now));
}

function established(): AppState {
  let s = requested();
  s = step(s, "own_parent_approve", parentA);
  s = step(s, "partner_child_accept", childB);
  return step(s, "partner_parent_approve", parentB);
}

const ex = (s: AppState, id = "x1") => s.exchanges.find((e) => e.id === id)!;
const listing = (s: AppState, id: string) => s.listings.find((l) => l.id === id)!;

describe("年齢（BR-02）", () => {
  it("2歳以上12歳未満だけを対象にする", () => {
    expect(isEligibleAge("2024-12", now)).toBe(true); // ちょうど2歳
    expect(isEligibleAge("2025-01", now)).toBe(false); // 1歳
    expect(isEligibleAge("2015-01", now)).toBe(true); // 11歳
    expect(isEligibleAge("2014-12", now)).toBe(false); // ちょうど12歳
    expect(ageAt("2019-05", now)).toBe(7);
  });
});

describe("交換の基本の流れ（BR-22）", () => {
  it("申請 → 自分の保護者 → 相手の子供 → 相手の保護者 → 成立 → 双方の受取確認で完了", () => {
    let s = established();
    expect(ex(s).status).toBe("established");
    expect(listing(s, "l1").status).toBe("reserved");
    expect(listing(s, "l4").status).toBe("reserved");

    s = step(s, "confirm_receipt", parentA);
    expect(ex(s).status).toBe("established");
    s = step(s, "confirm_receipt", parentB);
    expect(ex(s).status).toBe("completed");
    expect(listing(s, "l1").status).toBe("exchanged");
    expect(ex(s).history.map((h) => h.to)).toEqual([
      "pending_own_parent",
      "pending_partner_child",
      "pending_partner_parent",
      "established",
      "established",
      "completed",
    ]);
  });

  it("申請する側の保護者が承認するまで、相手の家庭には見えない（BR-23）", () => {
    let s = requested();
    expect(isVisibleTo(ex(s), "fB")).toBe(false);
    s = step(s, "own_parent_approve", parentA);
    expect(isVisibleTo(ex(s), "fB")).toBe(true);
    expect(isVisibleTo(ex(s), "fC")).toBe(false);
  });
});

describe("認可（NFR-SE-02, NFR-SE-03）", () => {
  it("子供モードでは保護者の承認ができない", () => {
    const r = applyExchangeAction(requested(), "x1", "own_parent_approve", childA, now);
    expect(r.ok).toBe(false);
  });

  it("相手の子供の返事は、保護者が代わりにできない（D-020, D-025）", () => {
    const s = step(requested(), "own_parent_approve", parentA);
    expect(applyExchangeAction(s, "x1", "partner_child_accept", parentB, now).ok).toBe(false);
  });

  it("関係のない家庭は操作できない", () => {
    const s = step(requested(), "own_parent_approve", parentA);
    expect(applyExchangeAction(s, "x1", "cancel", parentC, now).ok).toBe(false);
  });

  it("保護者モードからは申請できない", () => {
    const r = createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, parentA, "x1", now);
    expect(r.ok).toBe(false);
  });
});

describe("子供がことわったら終了（D-021）", () => {
  it("「いやだ」の後は、保護者も承認できない", () => {
    let s = step(requested(), "own_parent_approve", parentA);
    s = step(s, "partner_child_decline", childB);
    expect(ex(s).status).toBe("declined_by_partner_child");
    expect(applyExchangeAction(s, "x1", "partner_parent_approve", parentB, now).ok).toBe(false);
  });
});

describe("同時実行・二重成立の防止（BR-25, FR-045, FR-046）", () => {
  it("同じおもちゃを含む別の申請は、成立した時点で無効になる（E-01）", () => {
    let s = requested();
    // C の子（そら）も、はなの l4 が欲しい
    s = must(createExchangeRequest(s, { requesterChildId: "cC1", giveListingIds: ["l7"], getListingIds: ["l4"] }, childC, "x2", now));
    s = step(s, "own_parent_approve", parentC, "x2");
    s = step(s, "own_parent_approve", parentA, "x1");
    s = step(s, "partner_child_accept", childB, "x1");
    s = step(s, "partner_parent_approve", parentB, "x1");
    expect(ex(s, "x2").status).toBe("invalidated");
  });

  it("おもちゃが確保済みなら、後から承認しても成立しない（E-02）", () => {
    let s = requested();
    s = must(createExchangeRequest(s, { requesterChildId: "cC1", giveListingIds: ["l7"], getListingIds: ["l4"] }, childC, "x2", now));
    for (const id of ["x1", "x2"]) {
      const parent = id === "x1" ? parentA : parentC;
      s = step(s, "own_parent_approve", parent, id);
      s = step(s, "partner_child_accept", childB, id);
    }
    s = step(s, "partner_parent_approve", parentB, "x1");
    // x2 は成立時に無効化済み。仮に無効化を通り抜けても、確保の確認で止まる
    expect(applyExchangeAction(s, "x2", "partner_parent_approve", parentB, now).ok).toBe(false);
    expect(listing(s, "l4").status).toBe("reserved");
  });

  it("同じ操作を2回受けても、結果は1回分（FR-050, E-05）", () => {
    const s = step(requested(), "own_parent_approve", parentA);
    const again = applyExchangeAction(s, "x1", "own_parent_approve", parentA, now);
    expect(again.ok).toBe(false);
    expect(ex(s).history.length).toBe(2);
  });

  it("受け取りの確認を2回しても、完了にはならない", () => {
    const s = step(established(), "confirm_receipt", parentA);
    expect(applyExchangeAction(s, "x1", "confirm_receipt", parentA, now).ok).toBe(false);
  });
});

describe("キャンセルと確保の解除（FR-048）", () => {
  it("成立後のキャンセルで、おもちゃが公開に戻り、メッセージが削除される（D-011）", () => {
    let s = established();
    s = must(sendMessage(s, "x1", "土曜の午前はどうですか", parentA, "m1", now));
    expect(ex(s).messages.length).toBe(1);
    s = step(s, "cancel", parentB);
    expect(ex(s).status).toBe("cancelled");
    expect(listing(s, "l4").status).toBe("published");
    expect(ex(s).messages).toEqual([]);
  });
});

describe("メッセージ（BR-32）", () => {
  it("成立前は使えない", () => {
    const s = step(requested(), "own_parent_approve", parentA);
    expect(sendMessage(s, "x1", "こんにちは", parentA, "m1", now).ok).toBe(false);
  });
  it("子供モードでは使えない", () => {
    expect(sendMessage(established(), "x1", "こんにちは", childA, "m1", now).ok).toBe(false);
  });
  it("交換の当事者以外は使えない", () => {
    expect(sendMessage(established(), "x1", "こんにちは", parentC, "m1", now).ok).toBe(false);
  });
});

describe("申請の入力チェック（FR-040）", () => {
  it("自分のおもちゃはもらえない", () => {
    const r = createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l2"] }, childA, "x1", now);
    expect(r.ok).toBe(false);
  });
  it("兄弟のおもちゃは出せない", () => {
    const r = createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l3"], getListingIds: ["l4"] }, childA, "x1", now);
    expect(r.ok).toBe(false);
  });
  it("2人のおともだちのおもちゃを1回の申請にまとめられない", () => {
    const r = createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4", "l7"] }, childA, "x1", now);
    expect(r.ok).toBe(false);
  });
  it("複数対複数はできる（D-015）", () => {
    const r = createExchangeRequest(createMockState(), { requesterChildId: "cA1", giveListingIds: ["l1", "l2"], getListingIds: ["l4"] }, childA, "x1", now);
    expect(r.ok).toBe(true);
  });
});

describe("出品（BR-10, BR-13）", () => {
  it("保護者が承認すると公開される", () => {
    const base = createMockState();
    const s0: AppState = { ...base, listings: [...base.listings, { ...base.listings[0], id: "n1", status: "pending_approval" }] };
    expect(decideListing(s0, "n1", true, childA).ok).toBe(false);
    const s1 = must(decideListing(s0, "n1", true, parentA));
    expect(listing(s1, "n1").status).toBe("published");
  });
  it("交換中のおもちゃは取り下げられない", () => {
    expect(withdrawListing(established(), "l1", parentA).ok).toBe(false);
  });
});

describe("出品の申請（FR-020）", () => {
  it("子供モードから申請すると、承認待ちになる", () => {
    const input = { childId: "cA1", name: "けん玉", category: "そのほか", condition: "good" as const, description: "", emoji: "🪀" };
    const s = must(createListingRequest(createMockState(), input, childA, "n1", now));
    expect(listing(s, "n1").status).toBe("pending_approval");
    expect(createListingRequest(createMockState(), input, parentA, "n1", now).ok).toBe(false);
    expect(createListingRequest(createMockState(), { ...input, name: " " }, childA, "n1", now).ok).toBe(false);
  });
});
