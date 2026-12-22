// 型定義。画面・API・将来のスマホアプリで共有する（ADR-14）。

export type Mode = "parent" | "child";

export interface Actor {
  familyId: string;
  mode: Mode;
  /** 子供モードのときに操作している子供 */
  childId?: string;
}

export interface ChildProfile {
  id: string;
  familyId: string;
  nickname: string;
  /** 生年月 YYYY-MM（BR-02, FR-010） */
  birthMonth: string;
  avatar: string;
}

export interface Family {
  id: string;
  /** 保護者の表示名 */
  displayName: string;
  /** 市区町村の単位まで（NFR-PR-08） */
  area: string;
}

export type ToyCondition = "like_new" | "good" | "used";

export type ListingStatus =
  | "pending_approval" // 保護者の承認待ち（BR-10）
  | "published" // 公開中
  | "reserved" // 交換の成立で確保中（BR-13, BR-25）
  | "hidden" // 通報で非公開（D-019）
  | "exchanged" // 交換済み
  | "rejected" // 保護者が却下
  | "withdrawn"; // 取り下げ

export interface Listing {
  id: string;
  childId: string;
  familyId: string;
  name: string;
  category: string;
  condition: ToyCondition;
  description: string;
  /** プロトタイプでは写真の代わりに絵文字を使う */
  emoji: string;
  status: ListingStatus;
  createdAt: string;
}

/** 交換の状態（09_exchange-workflow.md §2） */
export type ExchangeStatus =
  | "pending_own_parent"
  | "pending_partner_child"
  | "pending_partner_parent"
  | "established"
  | "completed"
  | "rejected_by_own_parent"
  | "declined_by_partner_child"
  | "rejected_by_partner_parent"
  | "cancelled"
  | "called_off"
  | "invalidated"
  | "expired"; // 期限切れ（D-040）

export type ExchangeAction =
  | "own_parent_approve"
  | "own_parent_reject"
  | "partner_child_accept"
  | "partner_child_decline"
  | "partner_parent_approve"
  | "partner_parent_reject"
  | "cancel"
  | "call_off"
  | "confirm_receipt"
  | "report_no_show"; // 相手が来なかった（E-12）

export interface ExchangeEvent {
  at: string;
  action: ExchangeAction | "requested" | "invalidated" | "expired" | "auto_completed";
  byFamilyId?: string;
  from: ExchangeStatus | null;
  to: ExchangeStatus;
}

/** 終わり方の理由（09_exchange-workflow.md §2.2） */
export type EndReason =
  | "both_confirmed" // 双方が受け取りを確認
  | "auto_completed" // 片方の確認から7日
  | "rejected" // 保護者の却下・拒否
  | "declined" // 相手の子供がことわった
  | "cancelled_by_requester"
  | "cancelled_by_partner"
  | "no_show" // 相手が来なかった
  | "called_off" // その場で取りやめ（画面の見本で使う。DB では下の2つに分ける）
  | "called_off_not_as_pictured" // その場で取りやめ（写真や説明と違った）
  | "called_off_other" // その場で取りやめ（その他）
  | "expired" // 期限切れ（どの段階かは履歴の from で分かる）
  | "other_exchange_established" // 同じおもちゃで他の交換が成立
  | "listing_withdrawn" // 成立前に、おもちゃが取り下げられた（D-049）
  | "listing_hidden" // 成立前に、おもちゃが通報で非公開になった（09 §5.3）
  | "suspended" // 相手の家庭が運営に停止された（FR-081）
  | "prohibited_item"; // 運営が禁止品と判断して止めた（09 §5.3）

export interface Message {
  id: string;
  fromFamilyId: string;
  text: string;
  at: string;
}

export interface Exchange {
  id: string;
  requesterChildId: string;
  requesterFamilyId: string;
  partnerChildId: string;
  partnerFamilyId: string;
  /** 申請した子供が出すおもちゃ */
  giveListingIds: string[];
  /** 申請した子供がもらうおもちゃ */
  getListingIds: string[];
  status: ExchangeStatus;
  /** 終わったときの理由 */
  endReason?: EndReason;
  /** 受け取りを確認した家庭（BR-35） */
  receiptConfirmedBy: string[];
  history: ExchangeEvent[];
  /** 保護者どうしのメッセージ（BR-32）。終了したら物理削除（D-011） */
  messages: Message[];
}

export interface AppState {
  version: number;
  families: Family[];
  children: ChildProfile[];
  listings: Listing[];
  favorites: Record<string, string[]>;
  exchanges: Exchange[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
