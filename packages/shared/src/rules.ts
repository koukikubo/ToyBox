// 業務ルール（BR）を純粋な関数として実装する。
// 状態を直接書き換えず、新しい状態を返す。API に移しても同じルールを使えるようにするため。

import { schoolGrade } from "./kanji";
import type {
  Actor,
  AppState,
  EndReason,
  Exchange,
  ExchangeAction,
  ExchangeStatus,
  Listing,
  Result,
} from "./types";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = <T>(error: string): Result<T> => ({ ok: false, error });

// ---------- 年齢（BR-02, FR-011, D-065） ----------

/** 2歳になった月から */
export const MIN_AGE = 2;
/** 小学6年生の3月まで（中学生になったら使えない。D-065） */
export const LAST_GRADE = 6;

/** 生年月（YYYY-MM）から、基準日時点の満年齢を求める（生年月の1日生まれとみなす） */
export function ageAt(birthMonth: string, today: Date): number {
  const [y, m] = birthMonth.split("-").map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m) age -= 1;
  return age;
}

/** 2歳以上で、まだ中学生になっていない（D-065）。学年は4月に上がる（日本時間） */
export function isEligibleAge(birthMonth: string, today: Date): boolean {
  return ageAt(birthMonth, today) >= MIN_AGE && schoolGrade(birthMonth, today) <= LAST_GRADE;
}

// ---------- 子供のプロフィール（FR-010, BR-05） ----------

/** ニックネームの長さの上限（DB の制約と同じ） */
export const NICKNAME_MAX = 10;

/**
 * 選べるアバター（キー → 絵）。自由な画像や文字は使わせない（子供の顔や名前が写り込まないようにする。UX-08）。
 * DB にはキーを保存する
 */
export const AVATARS = {
  lion: "🦁",
  cat: "🐱",
  rabbit: "🐰",
  bear: "🐻",
  dog: "🐶",
  panda: "🐼",
  fox: "🦊",
  frog: "🐸",
  penguin: "🐧",
  koala: "🐨",
  tiger: "🐯",
  chick: "🐥",
} as const;
export type AvatarKey = keyof typeof AVATARS;

export function isAvatarKey(key: string): key is AvatarKey {
  return Object.hasOwn(AVATARS, key);
}

// ---------- 招待コード（R-01、FR-006、D-053） ----------

/** 1家庭が同時に持てる、まだ使われていない・期限内の招待コードの数 */
export const INVITATIONS_PER_HOUSEHOLD = 3;
/** 招待コードの有効期限 */
export const INVITATION_VALID_DAYS = 14;

/** 保護者モードは、最後の操作から30分で切れる（11 §2.4）。サーバーが判断し、画面も同じ時間で閉じる */
export const PARENT_MODE_MINUTES = 30;

/**
 * 他の家庭に見せる年齢帯（NFR-PR-07、D-048）。生年月そのものは見せない。
 * 2歳未満・中学生・生年月がない（退会後に消したなど）ときは null
 */
export type AgeBand = "2-5" | "6-8" | "9-12";

export function ageBand(birthMonth: string | null, today: Date): AgeBand | null {
  if (!birthMonth || !isEligibleAge(birthMonth, today)) return null;
  const age = ageAt(birthMonth, today);
  if (age >= 2 && age <= 5) return "2-5";
  if (age >= 6 && age <= 8) return "6-8";
  if (age >= 9) return "9-12";
  return null;
}

// ---------- 交換のルールの値（D-040, 09_exchange-workflow.md §8） ----------

const DAY_MS = 24 * 60 * 60 * 1000;
/** 承認・返事の期限（各段階） */
export const STEP_DEADLINE_DAYS = 3;
/** 成立から受け渡しまでの期限 */
export const HANDOVER_DEADLINE_DAYS = 14;
/** 片方が受け取りを確認してから、自動で完了にするまで */
export const AUTO_COMPLETE_DAYS = 7;
/** 「来なかった」報告を数える期間と、一時停止になる回数（別の家庭から） */
export const NO_SHOW_WINDOW_DAYS = 90;
export const NO_SHOW_SUSPEND_COUNT = 2;
/** 「来なかった」による一時停止を、自動で解く日数（D-057）。解いた後にまた報告されれば、また止まる */
export const NO_SHOW_RESTRICTION_DAYS = 14;
/** 1人の子供が同時に進められる、自分から出した申請 */
export const MAX_ACTIVE_REQUESTS_PER_CHILD = 3;
/** 1回の申請で選べるおもちゃの数（出す・もらう それぞれ。D-049） */
export const MAX_ITEMS_PER_SIDE = 3;
/** 1つの出品に同時に届いている（成立前の）申請 */
export const MAX_PENDING_REQUESTS_PER_LISTING = 5;

// ---------- 通報で出品を非公開にする基準（09 §5.1、D-040） ----------

/** 重大な通報（子供の個人情報が写っている、禁止品・危険なもの）は1件で非公開 */
export const SEVERE_REPORT_CATEGORIES = ["child_personal_info", "prohibited_item"] as const;
export const SEVERE_REPORTS_TO_HIDE = 1;
/** それ以外の通報は、別々の3家庭からで非公開（同じ家庭からの通報は1件と数える。BR-41） */
export const REPORTING_HOUSEHOLDS_TO_HIDE = 3;
/** 通報の回数の制限（11 §8：1家庭で1日に10件） */
export const REPORTS_PER_DAY = 10;

export function shouldHideListing(severeReports: number, reportingHouseholds: number): boolean {
  return severeReports >= SEVERE_REPORTS_TO_HIDE || reportingHouseholds >= REPORTING_HOUSEHOLDS_TO_HIDE;
}

/** 一時停止（非公開）の期間。過ぎたら出品を取り下げ、直して出し直してもらう（D-056） */
export const LISTING_HIDDEN_DAYS = 14;
/** 禁止事項（重大な種類）の通報を数える期間と、自動で削除する家庭の数（D-056） */
export const AUTO_REMOVE_WINDOW_DAYS = 90;
export const AUTO_REMOVE_REPORTING_HOUSEHOLDS = 3;

/**
 * 通報が基準に達した出品を、一時停止にするか削除するか（D-056）。
 * その家庭の出品への禁止事項の通報が、90日の間に別の家庭から合わせて3件になったら削除する。
 * 一時停止した出品は他の家庭から見えず、同じ出品に通報が重なりにくいため、家庭の出品全体で数える
 */
export function moderationOutcome(severeReportingHouseholds90d: number): "hidden" | "removed" {
  return severeReportingHouseholds90d >= AUTO_REMOVE_REPORTING_HOUSEHOLDS ? "removed" : "hidden";
}

// ---------- 運営の確認（L-08、09 §5.3、D-055） ----------

/**
 * 運営が「問題なし」とした非公開の出品を、どの状態に戻すか（L-08）。
 * - 成立した交換で確保されたままなら「確保中」
 * - 非公開の間に、その交換が完了していれば「交換済み」（受け渡しは済んでいる）
 * - それ以外は「公開中」
 */
export function statusAfterRestore(s: { reserved: boolean; exchangeCompleted: boolean }): "reserved" | "exchanged" | "published" {
  if (s.reserved) return "reserved";
  if (s.exchangeCompleted) return "exchanged";
  return "published";
}

/** 運営が出品を削除してよいか。成立した交換で確保中なら、先に交換を止める（09 §5.3：運営のキャンセル） */
export function mayRemoveListing(s: { status: string; reserved: boolean }): boolean {
  return ["published", "hidden"].includes(s.status) && !s.reserved;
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
    report_no_show: "cancelled", // E-12
  },
};

/** 今の状態でその操作をしたときの、次の状態（できない操作なら undefined） */
export function nextExchangeStatus(status: ExchangeStatus, action: ExchangeAction): ExchangeStatus | undefined {
  return TRANSITIONS[status]?.[action];
}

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
      // 成立前に取り消せるのは申請した側だけ。相手側は拒否する（E-07）。成立後はどちらからでも（E-11）
      if (ex.status !== "established") return isRequesterFamily && isParent;
      return (isRequesterFamily || isPartnerFamily) && isParent;
    case "call_off":
    case "confirm_receipt":
      return (isRequesterFamily || isPartnerFamily) && isParent;
    case "report_no_show":
      // 自分が受け取りを確認していないときだけ（確認したのに「来なかった」は矛盾する）
      return (isRequesterFamily || isPartnerFamily) && isParent && !ex.receiptConfirmedBy.includes(actor.familyId);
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

  // 「来なかった」が続いた家庭は、新しい申請と承認を一時停止する（D-040 の5）
  if ((action === "own_parent_approve" || action === "partner_parent_approve") && isFamilySuspended(state, actor.familyId, now)) {
    return err("「相手が来なかった」という報告が続いたため、運営が確認するまで新しい承認はできません");
  }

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

  if ((action === "cancel" || action === "call_off" || action === "report_no_show") && ex.status === "established") {
    // 確保を解除する（FR-048）
    s = setListingStatus(s, allListingIds(ex), "published");
  }

  updated = {
    ...updated,
    status: to,
    history: [...ex.history, { at, action, byFamilyId: actor.familyId, from: ex.status, to }],
  };
  const reason = endReasonOf(action, actor.familyId === ex.requesterFamilyId);
  if (!isActive(to) && reason) updated = { ...updated, endReason: reason };

  // 交換が終わったらメッセージを物理削除する（D-011, FR-067）
  if (!isActive(to)) updated = { ...updated, messages: [] };

  s = { ...s, exchanges: s.exchanges.map((e) => (e.id === ex.id ? updated : e)) };

  if (to === "established") s = invalidateConflicts(s, updated, at);
  return ok(s);
}

function endReasonOf(action: ExchangeAction, byRequester: boolean): EndReason | undefined {
  switch (action) {
    case "confirm_receipt":
      return "both_confirmed";
    case "own_parent_reject":
    case "partner_parent_reject":
      return "rejected";
    case "partner_child_decline":
      return "declined";
    case "cancel":
      return byRequester ? "cancelled_by_requester" : "cancelled_by_partner";
    case "report_no_show":
      return "no_show";
    case "call_off":
      return "called_off";
    default:
      return undefined;
  }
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
        endReason: "other_exchange_established",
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
  if (!isEligibleAge(child.birthMonth, now)) return err("ちゅうがくせいに なったので、あたらしい こうかんは できないよ");
  if (isFamilySuspended(state, actor.familyId, now)) {
    return err("いまは あたらしい こうかんが できないよ。おうちのひとに きいてね");
  }
  const myActive = state.exchanges.filter((e) => e.requesterChildId === child.id && isActive(e.status)).length;
  if (myActive >= MAX_ACTIVE_REQUESTS_PER_CHILD) {
    return err(`こうかんの もうしこみは ${MAX_ACTIVE_REQUESTS_PER_CHILD}こ までだよ。いまの こうかんが おわるのを まとう`);
  }

  const give = [...new Set(input.giveListingIds)];
  const get = [...new Set(input.getListingIds)];
  if (give.length === 0 || get.length === 0) return err("出すおもちゃと、もらうおもちゃを1つ以上えらんでください");
  if (give.length > MAX_ITEMS_PER_SIDE || get.length > MAX_ITEMS_PER_SIDE) {
    return err(`出すおもちゃと、もらうおもちゃは、それぞれ ${MAX_ITEMS_PER_SIDE}こ までです`);
  }

  const find = (id: string) => state.listings.find((l) => l.id === id);
  const giveListings = give.map(find);
  const getListings = get.map(find);
  if (giveListings.some((l) => !l || l.childId !== child.id || l.status !== "published")) {
    return err("出せないおもちゃがふくまれています");
  }
  if (getListings.some((l) => !l || l.status !== "published" || l.familyId === actor.familyId)) {
    return err("もらえないおもちゃがふくまれています");
  }
  const crowded = get.some(
    (id) =>
      state.exchanges.filter((e) => isActive(e.status) && e.status !== "established" && e.getListingIds.includes(id))
        .length >= MAX_PENDING_REQUESTS_PER_LISTING,
  );
  if (crowded) return err("この おもちゃには、もうしこみが たくさん きているよ。また あとで みてみよう");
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

/** 写真1枚の大きさの上限（11 §7） */
export const IMAGE_MAX_BYTES = 1024 * 1024;
/** 1つの出品の写真の枚数（FR-020、10 §10） */
export const LISTING_IMAGES_MAX = 3;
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
  if (!isEligibleAge(child.birthMonth, now)) return err("ちゅうがくせいに なったので、あたらしく おもちゃを だすことは できないよ");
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

// ---------- 「来なかった」報告による一時停止（D-040 の5, 09_exchange-workflow.md §3） ----------

/** 90日以内に、別々の家庭から「来なかった」と2回報告された家庭は、新しい申請と承認を止める（運営が確認して解除する想定） */
export function isFamilySuspended(state: AppState, familyId: string, now: Date): boolean {
  const since = now.getTime() - NO_SHOW_WINDOW_DAYS * DAY_MS;
  const reporters = new Set<string>();
  for (const e of state.exchanges) {
    if (e.requesterFamilyId !== familyId && e.partnerFamilyId !== familyId) continue;
    for (const h of e.history) {
      if (h.action !== "report_no_show" || !h.byFamilyId || h.byFamilyId === familyId) continue;
      if (new Date(h.at).getTime() >= since) reporters.add(h.byFamilyId);
    }
  }
  return reporters.size >= NO_SHOW_SUSPEND_COUNT;
}

// ---------- 期限（D-040 の1〜3, E-10, E-14） ----------

/** 今の状態に入った時刻 */
function enteredAt(ex: Exchange): Date {
  const h = [...ex.history].reverse().find((x) => x.to === ex.status && x.from !== ex.status);
  return new Date((h ?? ex.history[0]).at);
}

/** 進行中の交換の、次の期限と、そのときに起きること。進行中でなければ null */
export function nextDeadline(ex: Exchange): { at: Date; kind: "expire" | "auto_complete" } | null {
  if (!isActive(ex.status)) return null;
  if (ex.status === "established") {
    const confirm = ex.history.find((h) => h.action === "confirm_receipt");
    if (confirm) return { at: new Date(new Date(confirm.at).getTime() + AUTO_COMPLETE_DAYS * DAY_MS), kind: "auto_complete" };
    return { at: new Date(enteredAt(ex).getTime() + HANDOVER_DEADLINE_DAYS * DAY_MS), kind: "expire" };
  }
  return { at: new Date(enteredAt(ex).getTime() + STEP_DEADLINE_DAYS * DAY_MS), kind: "expire" };
}

/**
 * 期限を過ぎた交換を処理する（本番では定期実行。T-04）。
 * 何度呼んでも、同じ時刻なら結果は同じ。
 */
export function processDeadlines(state: AppState, now: Date): AppState {
  let s = state;
  for (const ex of state.exchanges) {
    const d = nextDeadline(ex);
    if (!d || d.at.getTime() > now.getTime()) continue;
    const at = d.at.toISOString();
    const to = d.kind === "auto_complete" ? "completed" : "expired";
    if (ex.status === "established") {
      s = setListingStatus(s, allListingIds(ex), to === "completed" ? "exchanged" : "published");
    }
    const updated: Exchange = {
      ...ex,
      status: to,
      endReason: d.kind === "auto_complete" ? "auto_completed" : "expired",
      messages: [],
      history: [...ex.history, { at, action: d.kind === "auto_complete" ? "auto_completed" : "expired", from: ex.status, to }],
    };
    s = { ...s, exchanges: s.exchanges.map((e) => (e.id === ex.id ? updated : e)) };
  }
  return s;
}
