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

/** 交換の状態（FR-053 の下の案。詳細は工程8） */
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
  | "invalidated";

export type ExchangeAction =
  | "own_parent_approve"
  | "own_parent_reject"
  | "partner_child_accept"
  | "partner_child_decline"
  | "partner_parent_approve"
  | "partner_parent_reject"
  | "cancel"
  | "call_off"
  | "confirm_receipt";

export interface ExchangeEvent {
  at: string;
  action: ExchangeAction | "requested" | "invalidated";
  byFamilyId?: string;
  from: ExchangeStatus | null;
  to: ExchangeStatus;
}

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
