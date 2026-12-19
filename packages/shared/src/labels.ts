import type { ExchangeStatus, ListingStatus, ToyCondition } from "./types";

/** 保護者向けの表示 */
export const exchangeStatusLabel: Record<ExchangeStatus, string> = {
  pending_own_parent: "申請した側の保護者の承認待ち",
  pending_partner_child: "相手の子供の返事待ち",
  pending_partner_parent: "相手の保護者の承認待ち",
  established: "成立（受け渡しの調整中）",
  completed: "完了",
  rejected_by_own_parent: "保護者が却下",
  declined_by_partner_child: "相手の子供がことわりました",
  rejected_by_partner_parent: "相手の保護者が拒否",
  cancelled: "キャンセル",
  called_off: "その場で取りやめ",
  invalidated: "無効（おもちゃが他の交換で使われました）",
};

/** 子供向けの表示（ひらがな中心。NFR-US-02） */
export const exchangeStatusChildLabel: Record<ExchangeStatus, string> = {
  pending_own_parent: "おうちのひとが みているよ",
  pending_partner_child: "おともだちの へんじを まっているよ",
  pending_partner_parent: "おともだちの おうちのひとが みているよ",
  established: "こうかん けってい！",
  completed: "こうかん できたよ",
  rejected_by_own_parent: "こんかいは やめておこう",
  declined_by_partner_child: "こんどは べつの おもちゃを さがしてみよう",
  rejected_by_partner_parent: "こんどは べつの おもちゃを さがしてみよう",
  cancelled: "やめになったよ",
  called_off: "やめになったよ",
  invalidated: "ほかの ひとと こうかんが きまったよ",
};

export const listingStatusLabel: Record<ListingStatus, string> = {
  pending_approval: "承認待ち",
  published: "公開中",
  reserved: "交換中",
  hidden: "非公開（確認中）",
  exchanged: "交換済み",
  rejected: "却下",
  withdrawn: "取り下げ",
};

export const listingStatusChildLabel: Record<ListingStatus, string> = {
  pending_approval: "おうちのひとが みているよ",
  published: "みんなに みえているよ",
  reserved: "こうかんちゅう",
  hidden: "いまは みえないよ",
  exchanged: "こうかん したよ",
  rejected: "こんかいは だせないよ",
  withdrawn: "ひっこめたよ",
};

export const conditionLabel: Record<ToyCondition, string> = {
  like_new: "ほとんど あたらしい",
  good: "きれい",
  used: "つかったあとが ある",
};

export const CATEGORIES = ["のりもの", "ぬいぐるみ", "ブロック", "ゲーム・パズル", "おままごと", "そのほか"] as const;

/** 出品時の確認項目（FR-021, FR-022, Q-178） */
export const LISTING_CHECKLIST = [
  "写真に子供の顔・名札・制服・住所が写っていない",
  "禁止品（口に入れて遊ぶ乳幼児向けのおもちゃ、高額なカード・ゲーム機、リコール対象品など）ではない",
  "傷・汚れ・欠けている部品を説明に書いた",
] as const;

/** メッセージ画面に表示する安全の目安（FR-062, Q-169） */
export const MEETING_SAFETY_TIPS = [
  "人目の多い場所（商業施設の休憩スペースなど）で会いましょう",
  "子供と保護者が一緒に行きましょう（保護者の同伴は必須です）",
  "明るい時間帯に会いましょう",
  "自宅や人目のない場所での受け渡し、外部の SNS への誘導、子供の個人情報の送信は禁止です",
] as const;
