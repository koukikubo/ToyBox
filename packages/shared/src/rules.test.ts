import { describe, expect, it } from "vitest";
import {
  ageAt,
  ageBand,
  applyExchangeAction,
  createExchangeRequest,
  createListingRequest,
  createMockState,
  decideListing,
  isEligibleAge,
  isFamilySuspended,
  isVisibleTo,
  mayRemoveListing,
  statusAfterRestore,
  nextDeadline,
  processDeadlines,
  sendMessage,
  shouldHideListing,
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
  it("2歳になった月から、小学6年生の3月までを対象にする（D-065）", () => {
    expect(isEligibleAge("2024-12", now)).toBe(true); // ちょうど2歳
    expect(isEligibleAge("2025-01", now)).toBe(false); // 1歳
    expect(isEligibleAge("2015-01", now)).toBe(true); // 11歳（小学5年生）
    expect(isEligibleAge("2014-04", now)).toBe(true); // 12歳（小学6年生）
    expect(isEligibleAge("2014-03", now)).toBe(false); // 12歳（中学1年生）
    // 学年は日本時間の4月1日に上がる
    expect(isEligibleAge("2015-03", new Date("2027-03-31T23:59:00+09:00"))).toBe(true);
    expect(isEligibleAge("2015-03", new Date("2027-04-01T00:00:00+09:00"))).toBe(false);
    expect(ageAt("2019-05", now)).toBe(7);
  });
});

describe("年齢帯（NFR-PR-07、D-048）", () => {
  const now = new Date(2026, 11, 19); // 2026年12月
  it.each([
    ["2024-12", "2-5"], // ちょうど2歳
    ["2021-01", "2-5"], // 5歳
    ["2020-12", "6-8"], // ちょうど6歳
    ["2018-01", "6-8"], // 8歳
    ["2017-12", "9-12"], // ちょうど9歳
    ["2014-04", "9-12"], // 12歳（小学6年生）
  ] as const)("%s 生まれは %s", (birthMonth, band) => {
    expect(ageBand(birthMonth, now)).toBe(band);
  });

  it.each([["2025-01"], ["2014-03"], [null]] as const)("%s は年齢帯を出さない（2歳未満、中学生、生年月なし）", (birthMonth) => {
    expect(ageBand(birthMonth, now)).toBeNull();
  });
});

describe("通報で出品を非公開にする基準（09 §5.1）", () => {
  it.each([
    [0, 0, false],
    [1, 1, true], // 重大は1件
    [0, 2, false], // その他は2家庭まで公開のまま
    [0, 3, true], // 3家庭で非公開
  ])("重大 %i 件・%i 家庭 → %s", (severe, households, hide) => {
    expect(shouldHideListing(severe, households)).toBe(hide);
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

const days = (n: number) => new Date(now.getTime() + n * 24 * 60 * 60 * 1000);

describe("期限（D-040）", () => {
  it("各段階は3日で期限切れになる", () => {
    const s = requested();
    expect(nextDeadline(ex(s))?.at.toISOString()).toBe(days(3).toISOString());
    expect(ex(processDeadlines(s, days(2.9))).status).toBe("pending_own_parent");
    const after = processDeadlines(s, days(3));
    expect(ex(after).status).toBe("expired");
    expect(ex(after).endReason).toBe("expired");
    expect(ex(after).history.at(-1)?.from).toBe("pending_own_parent");
  });

  it("期限は、その状態に入った時点から数える", () => {
    let s = requested();
    s = must(applyExchangeAction(s, "x1", "own_parent_approve", parentA, days(2)));
    expect(ex(processDeadlines(s, days(4))).status).toBe("pending_partner_child");
    expect(ex(processDeadlines(s, days(5))).status).toBe("expired");
  });

  it("成立から14日、誰も受け取りを確認しなければ期限切れになり、確保を解除してメッセージを消す", () => {
    let s = established();
    s = must(sendMessage(s, "x1", "こんにちは", parentA, "m1", now));
    expect(ex(processDeadlines(s, days(13))).status).toBe("established");
    const after = processDeadlines(s, days(14));
    expect(ex(after).status).toBe("expired");
    expect(ex(after).messages).toEqual([]);
    expect(listing(after, "l1").status).toBe("published");
    expect(listing(after, "l4").status).toBe("published");
  });

  it("片方が受け取りを確認してから7日で自動で完了する", () => {
    let s = established();
    s = must(applyExchangeAction(s, "x1", "confirm_receipt", parentA, days(10)));
    expect(ex(processDeadlines(s, days(16))).status).toBe("established"); // 成立から14日を過ぎても期限切れにしない
    const after = processDeadlines(s, days(17));
    expect(ex(after).status).toBe("completed");
    expect(ex(after).endReason).toBe("auto_completed");
    expect(listing(after, "l4").status).toBe("exchanged");
  });

  it("何度処理しても結果は同じ", () => {
    const once = processDeadlines(requested(), days(5));
    expect(processDeadlines(once, days(5))).toEqual(once);
  });
});

describe("キャンセルと「来なかった」（D-040）", () => {
  it("成立前に取り消せるのは申請した側だけ", () => {
    let s = requested();
    s = step(s, "own_parent_approve", parentA);
    s = step(s, "partner_child_accept", childB);
    expect(applyExchangeAction(s, "x1", "cancel", parentB, now).ok).toBe(false);
    s = step(s, "cancel", parentA);
    expect(ex(s).endReason).toBe("cancelled_by_requester");
  });

  it("成立後はどちらからでもキャンセルでき、理由が記録される", () => {
    const s = step(established(), "cancel", parentB);
    expect(ex(s).status).toBe("cancelled");
    expect(ex(s).endReason).toBe("cancelled_by_partner");
  });

  it("「来なかった」はキャンセルになり、確保を解除する。自分が受け取り確認済みなら報告できない", () => {
    let s = established();
    s = step(s, "confirm_receipt", parentA);
    expect(applyExchangeAction(s, "x1", "report_no_show", parentA, now).ok).toBe(false);
    s = step(s, "report_no_show", parentB);
    expect(ex(s).status).toBe("cancelled");
    expect(ex(s).endReason).toBe("no_show");
    expect(listing(s, "l1").status).toBe("published");
  });

  it("90日以内に別の家庭から2回報告されると、新しい申請と承認が止まる", () => {
    // B が A を報告（1回目）
    let s = step(established(), "report_no_show", parentB);
    expect(isFamilySuspended(s, "fA", now)).toBe(false);
    // C が A を報告（2回目、別の家庭）
    s = must(createExchangeRequest(s, { requesterChildId: "cC1", giveListingIds: ["l7"], getListingIds: ["l1"] }, childC, "x2", now));
    s = step(s, "own_parent_approve", parentC, "x2");
    s = step(s, "partner_child_accept", childA, "x2");
    s = step(s, "partner_parent_approve", parentA, "x2");
    s = step(s, "report_no_show", parentC, "x2");
    expect(isFamilySuspended(s, "fA", now)).toBe(true);
    expect(isFamilySuspended(s, "fA", days(91))).toBe(false);
    expect(isFamilySuspended(s, "fB", now)).toBe(false); // 報告した側は止まらない
    const r = createExchangeRequest(s, { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, childA, "x3", now);
    expect(r.ok).toBe(false);
  });

  it("同じ家庭が2回報告しても止まらない", () => {
    let s = step(established(), "report_no_show", parentB);
    s = must(createExchangeRequest(s, { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, childA, "x2", now));
    s = step(s, "own_parent_approve", parentA, "x2");
    s = step(s, "partner_child_accept", childB, "x2");
    s = step(s, "partner_parent_approve", parentB, "x2");
    s = step(s, "report_no_show", parentB, "x2");
    expect(isFamilySuspended(s, "fA", now)).toBe(false);
  });
});

describe("件数の上限と年齢（D-040）", () => {
  it("1人の子供が同時に出せる申請は3件まで", () => {
    let s = createMockState();
    const mine = s.listings.filter((l) => l.childId === "cA1" && l.status === "published").map((l) => l.id);
    const others = s.listings.filter((l) => l.familyId !== "fA" && l.status === "published").map((l) => l.id);
    expect(others.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < 3; i++) {
      s = must(createExchangeRequest(s, { requesterChildId: "cA1", giveListingIds: [mine[0]], getListingIds: [others[i]] }, childA, `r${i}`, now));
    }
    const r = createExchangeRequest(s, { requesterChildId: "cA1", giveListingIds: [mine[0]], getListingIds: [others[3]] }, childA, "r3", now);
    expect(r.ok).toBe(false);
  });

  it("1つの出品に同時に届く申請は5件まで", () => {
    let s = createMockState();
    // 他の子供の申請が5件たまっている状態を作る
    const base = must(createExchangeRequest(s, { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, childA, "p0", now));
    const template = ex(base, "p0");
    s = { ...base, exchanges: [0, 1, 2, 3, 4].map((i) => ({ ...template, id: `p${i}`, requesterChildId: `dummy${i}` })) };
    const r = createExchangeRequest(s, { requesterChildId: "cC1", giveListingIds: ["l7"], getListingIds: ["l4"] }, childC, "p5", now);
    expect(r.ok).toBe(false);
  });

  it("中学生になった子供は、新しい出品と申請ができない", () => {
    const s = createMockState();
    const older = { ...s, children: s.children.map((c) => (c.id === "cA1" ? { ...c, birthMonth: "2014-03" } : c)) };
    expect(createExchangeRequest(older, { requesterChildId: "cA1", giveListingIds: ["l1"], getListingIds: ["l4"] }, childA, "x1", now).ok).toBe(false);
    expect(
      createListingRequest(older, { childId: "cA1", name: "つみき", category: "ブロック", condition: "good", description: "", emoji: "🧱" }, childA, "n1", now).ok,
    ).toBe(false);
  });

  it("中学生になる前に成立した交換は、最後まで続けられる", () => {
    let s = established();
    s = { ...s, children: s.children.map((c) => (c.id === "cA1" ? { ...c, birthMonth: "2014-03" } : c)) };
    s = step(s, "confirm_receipt", parentA);
    s = step(s, "confirm_receipt", parentB);
    expect(ex(s).status).toBe("completed");
  });
});

describe("運営の確認（L-08、09 §5.3）", () => {
  it("非公開から戻す先：確保中 → 確保中、非公開の間に交換が完了 → 交換済み、それ以外 → 公開中", () => {
    expect(statusAfterRestore({ reserved: true, exchangeCompleted: false })).toBe("reserved");
    expect(statusAfterRestore({ reserved: false, exchangeCompleted: true })).toBe("exchanged");
    expect(statusAfterRestore({ reserved: false, exchangeCompleted: false })).toBe("published");
  });

  it("削除できるのは公開中・非公開で、成立した交換に確保されていないもの", () => {
    expect(mayRemoveListing({ status: "hidden", reserved: false })).toBe(true);
    expect(mayRemoveListing({ status: "published", reserved: false })).toBe(true);
    expect(mayRemoveListing({ status: "hidden", reserved: true })).toBe(false);
    expect(mayRemoveListing({ status: "reserved", reserved: true })).toBe(false);
    expect(mayRemoveListing({ status: "exchanged", reserved: false })).toBe(false);
  });
});
