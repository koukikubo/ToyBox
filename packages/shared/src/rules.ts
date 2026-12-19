// 業務ルール（BR）を純粋な関数として実装する。
// 状態を直接書き換えず、新しい状態を返す。API に移しても同じルールを使えるようにするため。

import type {
  Actor,
  AppState,
  Exchange,
  ExchangeAction,
  ExchangeStatus,
  Listing,
  Result,
} from "./types";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = <T>(error: string): Result<T> => ({ ok: false, error });

// ---------- 年齢（BR-02, FR-011） ----------

export const MIN_AGE = 2;
export const MAX_AGE_EXCLUSIVE = 12;

/** 生年月（YYYY-MM）から、基準日時点の満年齢を求める（生年月の1日生まれとみなす） */
export function ageAt(birthMonth: string, today: Date): number {
  const [y, m] = birthMonth.split("-").map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m) age -= 1;
  return age;
}

export function isEligibleAge(birthMonth: string, today: Date): boolean {
  const age = ageAt(birthMonth, today);
  return age >= MIN_AGE && age < MAX_AGE_EXCLUSIVE;
}

// ---------- 交換の状態遷移（BR-22〜BR-28） ----------

export const ACTIVE_STATUSES: readonly ExchangeStatus[] = [
  "pending_own_parent",
  "pending_partner_child",
  "pending_partner_parent",
  "established",
];

export function isActive(status: ExchangeStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

/** 状態ごとに許される操作と、移った先の状態 */
const TRANSITIONS: Partial<Record<ExchangeStatus, Partial<Record<ExchangeAction, ExchangeStatus>>>> = {
  pending_own_parent: {
    own_parent_approve: "pending_partner_child",
    own_parent_reject: "rejected_by_own_parent",
    cancel: "cancelled",
  },
  pending_partner_child: {
    partner_child_accept: "pending_partner_parent",
    partner_child_decline: "declined_by_partner_child",
    cancel: "cancelled",
  },
  pending_partner_parent: {
    partner_parent_approve: "established",
    partner_parent_reject: "rejected_by_partner_parent",
    cancel: "cancelled",
  },
  established: {
    cancel: "cancelled",
    call_off: "called_off",
    confirm_receipt: "established", // 双方がそろったら completed（applyExchangeAction で判定）
  },
};

/** その操作を、その人がしてよいか（認可。NFR-SE-02, NFR-SE-03） */
export function canPerform(ex: Exchange, action: ExchangeAction, actor: Actor): boolean {
  const isRequesterFamily = actor.familyId === ex.requesterFamilyId;
  const isPartnerFamily = actor.familyId === ex.partnerFamilyId;
  const isParent = actor.mode === "parent";
  switch (action) {
    case "own_parent_approve":
    case "own_parent_reject":
      return isRequesterFamily && isParent;
    case "partner_child_accept":
    case "partner_child_decline":
      // 申請を受けた子供本人が、子供モードで選ぶ（D-020, D-025）
      return isPartnerFamily && actor.mode === "child" && actor.childId === ex.partnerChildId;
    case "partner_parent_approve":
    case "partner_parent_reject":
      return isPartnerFamily && isParent;
    case "cancel":
    case "call_off":
    case "confirm_receipt":
      return (isRequesterFamily || isPartnerFamily) && isParent;
  }
}

/** 申請する側の保護者が承認するまで、相手の家庭には見せない（BR-23, D-022） */
export function isVisibleTo(ex: Exchange, familyId: string): boolean {
  if (familyId === ex.requesterFamilyId) return true;
  if (familyId !== ex.partnerFamilyId) return false;
  if (ex.status === "pending_own_parent" || ex.status === "rejected_by_own_parent") return false;
  if (ex.status === "cancelled" && !ex.history.some((h) => h.to === "pending_partner_child")) return false;
  return true;
}

function setListingStatus(state: AppState, ids: string[], status: Listing["status"]): AppState {
  return {
    ...state,
    listings: state.listings.map((l) => (ids.includes(l.id) ? { ...l, status } : l)),
  };
}

function allListingIds(ex: Exchange): string[] {
  return [...ex.giveListingIds, ...ex.getListingIds];
}

/** 交換の操作を適用する。成功すれば新しい状態を返す */
export function applyExchangeAction(
  state: AppState,
  exchangeId: string,
  action: ExchangeAction,
  actor: Actor,
  now: Date,
): Result<AppState> {
  const ex = state.exchanges.find((e) => e.id === exchangeId);
  if (!ex) return err("交換が見つかりません");
  if (!canPerform(ex, action, actor)) return err("この操作はできません");

  const next = TRANSITIONS[ex.status]?.[action];
  // 2回押しなどで状態が先に進んでいる場合もここで止まる（冪等性。FR-050）
  if (!next) return err("この交換は、すでに別の状態になっています");

  const at = now.toISOString();
  let to: ExchangeStatus = next;
  let updated: Exchange = { ...ex };
  let s = state;

  if (action === "partner_parent_approve") {
    // 成立時に、対象のおもちゃすべてを確保する。1つでも確保できなければ成立しない（BR-25, FR-045）
    const ids = allListingIds(ex);
    const unavailable = ids.filter((id) => s.listings.find((l) => l.id === id)?.status !== "published");
    if (unavailable.length > 0) {
      return err("おもちゃの一部が、すでに他の交換に使われているか、公開されていません");
    }
    s = setListingStatus(s, ids, "reserved");
  }

  if (action === "confirm_receipt") {
    if (ex.receiptConfirmedBy.includes(actor.familyId)) {
      return err("すでに受け取りを確認しています");
    }
    const confirmed = [...ex.receiptConfirmedBy, actor.familyId];
    updated = { ...updated, receiptConfirmedBy: confirmed };
    const both = confirmed.includes(ex.requesterFamilyId) && confirmed.includes(ex.partnerFamilyId);
    if (both) {
      to = "completed";
      s = setListingStatus(s, allListingIds(ex), "exchanged");
    }
  }

  if ((action === "cancel" || action === "call_off") && ex.status === "established") {
    // 確保を解除する（FR-048）
    s = setListingStatus(s, allListingIds(ex), "published");
  }

  updated = {
    ...updated,
    status: to,
    history: [...ex.history, { at, action, byFamilyId: actor.familyId, from: ex.status, to }],
  };

  // 交換が終わったらメッセージを物理削除する（D-011, FR-067）
  if (!isActive(to)) updated = { ...updated, messages: [] };

  s = { ...s, exchanges: s.exchanges.map((e) => (e.id === ex.id ? updated : e)) };

  if (to === "established") s = invalidateConflicts(s, updated, at);
  return ok(s);
}

/** 成立した交換と同じおもちゃを含む、進行中の他の申請を無効にする（FR-046, E-01, E-02） */
function invalidateConflicts(state: AppState, established: Exchange, at: string): AppState {
  const ids = new Set(allListingIds(established));
  return {
    ...state,
    exchanges: state.exchanges.map((e) => {
      if (e.id === established.id || !isActive(e.status) || e.status === "established") return e;
      if (!allListingIds(e).some((id) => ids.has(id))) return e;
      return {
        ...e,
        status: "invalidated",
        messages: [],
        history: [...e.history, { at, action: "invalidated", from: e.status, to: "invalidated" }],
      };
    }),
  };
}

// ---------- 交換の申請（FR-040, BR-21） ----------

export interface ExchangeRequestInput {
  requesterChildId: string;
  giveListingIds: string[];
  getListingIds: string[];
}

export function createExchangeRequest(
  state: AppState,
  input: ExchangeRequestInput,
  actor: Actor,
  newId: string,
  now: Date,
): Result<AppState> {
  if (actor.mode !== "child" || actor.childId !== input.requesterChildId) {
    return err("こどもモードから申請してください");
  }
  const child = state.children.find((c) => c.id === input.requesterChildId);
  if (!child || child.familyId !== actor.familyId) return err("子供が見つかりません");

  const give = [...new Set(input.giveListingIds)];
  const get = [...new Set(input.getListingIds)];
  if (give.length === 0 || get.length === 0) return err("出すおもちゃと、もらうおもちゃを1つ以上えらんでください");

  const find = (id: string) => state.listings.find((l) => l.id === id);
  const giveListings = give.map(find);
  const getListings = get.map(find);
  if (giveListings.some((l) => !l || l.childId !== child.id || l.status !== "published")) {
    return err("出せないおもちゃがふくまれています");
  }
  if (getListings.some((l) => !l || l.status !== "published" || l.familyId === actor.familyId)) {
    return err("もらえないおもちゃがふくまれています");
  }
  const partnerChildIds = new Set(getListings.map((l) => l!.childId));
  if (partnerChildIds.size !== 1) return err("1回の申請でえらべるのは、ひとりのおともだちのおもちゃだけです");
  const partnerChildId = [...partnerChildIds][0];
  const partner = state.children.find((c) => c.id === partnerChildId)!;

  const duplicate = state.exchanges.some(
    (e) =>
      isActive(e.status) &&
      e.requesterChildId === child.id &&
      e.getListingIds.length === get.length &&
      get.every((id) => e.getListingIds.includes(id)),
  );
  if (duplicate) return err("おなじ申請が、もうすすんでいます");

  const at = now.toISOString();
  const ex: Exchange = {
    id: newId,
    requesterChildId: child.id,
    requesterFamilyId: actor.familyId,
    partnerChildId,
    partnerFamilyId: partner.familyId,
    giveListingIds: give,
    getListingIds: get,
    status: "pending_own_parent",
    receiptConfirmedBy: [],
    history: [{ at, action: "requested", byFamilyId: actor.familyId, from: null, to: "pending_own_parent" }],
    messages: [],
  };
  return ok({ ...state, exchanges: [...state.exchanges, ex] });
}

// ---------- メッセージ（BR-32, D-009, D-010） ----------

export const MESSAGE_MAX_LENGTH = 500;

export function sendMessage(
  state: AppState,
  exchangeId: string,
  text: string,
  actor: Actor,
  newId: string,
  now: Date,
): Result<AppState> {
  const ex = state.exchanges.find((e) => e.id === exchangeId);
  if (!ex) return err("交換が見つかりません");
  if (actor.mode !== "parent") return err("メッセージは保護者モードでのみ使えます");
  if (actor.familyId !== ex.requesterFamilyId && actor.familyId !== ex.partnerFamilyId) {
    return err("この交換のメッセージは使えません");
  }
  if (ex.status !== "established") return err("メッセージは、交換が成立した後だけ使えます");
  const body = text.trim();
  if (!body) return err("メッセージを入力してください");
  if (body.length > MESSAGE_MAX_LENGTH) return err(`メッセージは${MESSAGE_MAX_LENGTH}文字までです`);
  const msg = { id: newId, fromFamilyId: actor.familyId, text: body, at: now.toISOString() };
  return ok({
    ...state,
    exchanges: state.exchanges.map((e) => (e.id === ex.id ? { ...e, messages: [...e.messages, msg] } : e)),
  });
}

// ---------- 出品（BR-10, FR-024, FR-025） ----------

export function decideListing(
  state: AppState,
  listingId: string,
  approve: boolean,
  actor: Actor,
): Result<AppState> {
  const l = state.listings.find((x) => x.id === listingId);
  if (!l) return err("出品が見つかりません");
  if (actor.mode !== "parent" || actor.familyId !== l.familyId) return err("この操作はできません");
  if (l.status !== "pending_approval") return err("この出品は、すでに処理されています");
  return ok(setListingStatus(state, [l.id], approve ? "published" : "rejected"));
}

export function withdrawListing(state: AppState, listingId: string, actor: Actor): Result<AppState> {
  const l = state.listings.find((x) => x.id === listingId);
  if (!l) return err("出品が見つかりません");
  if (actor.mode !== "parent" || actor.familyId !== l.familyId) return err("この操作はできません");
  if (l.status === "reserved") return err("交換中のおもちゃは取り下げられません（BR-13）");
  if (l.status !== "published" && l.status !== "pending_approval") return err("この出品は取り下げられません");
  return ok(setListingStatus(state, [l.id], "withdrawn"));
}

/** 相手として申請できる出品か（FR-035） */
export function isRequestable(l: Listing, viewerFamilyId: string): boolean {
  return l.status === "published" && l.familyId !== viewerFamilyId;
}

// ---------- 出品の申請（FR-020） ----------

export interface ListingInput {
  childId: string;
  name: string;
  category: string;
  condition: Listing["condition"];
  description: string;
  emoji: string;
}

export const LISTING_NAME_MAX = 40;
export const LISTING_DESCRIPTION_MAX = 300;

export function createListingRequest(
  state: AppState,
  input: ListingInput,
  actor: Actor,
  newId: string,
  now: Date,
): Result<AppState> {
  if (actor.mode !== "child" || actor.childId !== input.childId) return err("こどもモードから だしてください");
  const child = state.children.find((c) => c.id === input.childId);
  if (!child || child.familyId !== actor.familyId) return err("子供が見つかりません");
  const name = input.name.trim();
  if (!name) return err("おもちゃの なまえを いれてください");
  if (name.length > LISTING_NAME_MAX) return err(`なまえは ${LISTING_NAME_MAX}もじまでです`);
  if (input.description.length > LISTING_DESCRIPTION_MAX) return err(`せつめいは ${LISTING_DESCRIPTION_MAX}もじまでです`);
  if (!input.emoji) return err("しゃしんを えらんでください");
  const listing: Listing = {
    id: newId,
    childId: child.id,
    familyId: child.familyId,
    name,
    category: input.category,
    condition: input.condition,
    description: input.description.trim(),
    emoji: input.emoji,
    // 保護者が承認するまで公開しない（BR-10）
    status: "pending_approval",
    createdAt: now.toISOString(),
  };
  return ok({ ...state, listings: [...state.listings, listing] });
}
