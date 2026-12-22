import type pg from "pg";

/**
 * 通知の種類（12 §7）。見出しと本文は、見せるときに種類ごとに作る（notification-text.ts）。
 * 差し込み値（payload）には ID と理由だけを入れる。メッセージの本文や個人情報は入れない（D-039、12 §7）。
 */
export type NotificationTemplate =
  | "listing_requested" // 子供が出品を申請した → その家庭
  | "exchange_requested" // 子供が交換を申請した → 申請した家庭
  | "exchange_received" // 交換の申し込みが届いた（子供に見せてほしい） → 相手の家庭
  | "exchange_partner_child_accepted" // 子供が「いいよ」と言った → 相手の家庭
  | "exchange_established" // 交換が成立した → 双方
  | "exchange_completed" // 完了した → 双方
  | "exchange_ended" // いやだ・却下・拒否・キャンセル・取りやめ・無効など → 関係する家庭
  | "exchange_no_show_reported" // 「来なかった」と報告された → 報告された家庭
  | "new_message" // 新しいメッセージ → 相手（1時間に1通まで）
  | "exchange_deadline_soon" // 期限の1日前 → 次に操作する家庭（定期実行）
  | "child_graduated" // 子供が中学生になった → その家庭（定期実行。D-065）
  | "listing_hidden" // 通報で出品を一時停止した → 出品した家庭（D-056）
  | "listing_removed" // 禁止事項の通報が続き、出品を削除した → 出品した家庭（D-056）
  | "listing_hidden_ended" // 一時停止から14日たち、取り下げた → 出品した家庭（定期実行。D-056）
  | "listing_deadline_ended" // 「○/○まで！」の日がすぎ、取り下げた → 出品した家庭（定期実行。D-059）
  | "exchange_restriction_lifted"; // 「来なかった」による一時停止を14日で解いた → その家庭（定期実行。D-057）

/**
 * 通知を記録する（09 T-06）。状態の変更と同じトランザクションの中で呼ぶ。
 * 宛先はその家庭の保護者。アプリの中で見せる（D-051）。status は、将来プッシュ通知を送るときに使う
 */
export async function notify(
  db: pg.ClientBase,
  householdIds: string[],
  template: NotificationTemplate,
  payload: Record<string, string>,
  /** 通知の時刻。省くと DB の時刻（定期実行では、処理の基準の時刻を渡す） */
  at?: Date,
) {
  if (householdIds.length === 0) return;
  await db.query(
    `insert into app.notification_outbox (guardian_id, template, payload, created_at)
     select g.id, $2, $3::jsonb, coalesce($4::timestamptz, now()) from app.guardians g where g.household_id = any($1::uuid[])`,
    [householdIds, template, JSON.stringify(payload), at ?? null],
  );
}
