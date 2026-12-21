import type { EndReason, ExchangeStatus, ListingStatus, ToyCondition } from "./types";

/** 終わり方の理由（保護者向け） */
export const endReasonLabel: Record<EndReason, string> = {
  both_confirmed: "双方が受け取りを確認しました",
  auto_completed: "片方の受け取り確認から7日たったため、自動で完了しました",
  rejected: "保護者が見送りました",
  declined: "お子さんがことわりました",
  cancelled_by_requester: "申請した側が取り消しました",
  cancelled_by_partner: "申請を受けた側が取り消しました",
  no_show: "「相手が来なかった」と報告されました",
  called_off: "その場で取りやめました",
  called_off_not_as_pictured: "写真や説明と違ったため、その場で取りやめました",
  called_off_other: "その場で取りやめました",
  expired: "期限までに操作がなかったため、終了しました",
  other_exchange_established: "同じおもちゃで、別の交換が成立しました",
  listing_withdrawn: "おもちゃが取り下げられました",
  listing_hidden: "おもちゃが確認のため非公開になりました",
  // 相手の家庭が停止されたことは伝えない（相手の家庭の情報になるため）
  suspended: "運営の判断で、交換を終わりにしました",
  prohibited_item: "禁止されているおもちゃと判断されたため、運営が交換を終わりにしました",
};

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
  expired: "期限切れ",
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
  expired: "じかんが たって おわりになったよ",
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

/** 年齢帯の表示（D-048） */
export const ageBandLabel = { "2-5": "2〜5さい", "6-8": "6〜8さい", "9-11": "9〜11さい" } as const;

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

const deadlineFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** 期限を日本時間で表示する（例：12/22(火) 18:00）。NFR-DI-06 */
export function formatJst(d: Date): string {
  return deadlineFormat.format(d);
}

/** 通報の種類（11 §5.5、FR-070）。重大なもの（SEVERE_REPORT_CATEGORIES）は先に並べる */
export const REPORT_CATEGORY_LABEL = {
  child_personal_info: "子供の顔・名前・学校・住所などが写っている、書かれている",
  prohibited_item: "禁止されているおもちゃ",
  not_as_pictured: "写真や説明と違った",
  message_violation: "メッセージの内容が不適切（外部の SNS への誘導など）",
  other: "そのほか",
} as const;
export type ReportCategory = keyof typeof REPORT_CATEGORY_LABEL;

/** その場で取りやめた理由（Q-186） */
export const CALL_OFF_REASON_LABEL = { not_as_pictured: "写真や説明と違った", other: "そのほか" } as const;
