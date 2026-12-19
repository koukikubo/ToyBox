import type pg from "pg";

/**
 * 通知メールの種類（12 §7）。件名と本文は、送る段階（定期実行）で種類ごとに作る。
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
  | "child_turned_12"; // 子供が12歳になった → その家庭（定期実行）

/**
 * 通知を「送る予定」として記録する（09 T-06）。状態の変更と同じトランザクションの中で呼ぶ。
 * 宛先はその家庭の保護者。
 */
export async function notify(
  db: pg.ClientBase,
  householdIds: string[],
  template: NotificationTemplate,
  payload: Record<string, string>,
) {
  if (householdIds.length === 0) return;
  await db.query(
    `insert into app.notification_outbox (guardian_id, template, payload)
     select g.id, $2, $3::jsonb from app.guardians g where g.household_id = any($1::uuid[])`,
    [householdIds, template, JSON.stringify(payload)],
  );
}
