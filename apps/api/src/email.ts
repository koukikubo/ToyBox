import type { NotificationTemplate } from "./notify";

/**
 * 通知メール（12 §7、ADR-08, ADR-12）。
 * メールには、子供のニックネーム以外の個人情報と、メッセージの本文を入れない。
 * 詳しい内容はアプリで見てもらう。
 */

export type Email = { to: string; subject: string; text: string };

/**
 * メールを送る部品。送信サービス（ADR-08、D-050：Resend）ごとに作る。
 * - sent：送れた
 * - retry：一時的に送れなかった（時間をおいて送り直す）
 * - quota：送信サービスの1日・1か月の上限に達した（回数に数えず、上限が戻るまで待つ）
 * - rejected：送り直しても送れない（宛先の誤りなど）
 * idempotencyKey は、同じ通知を2回送らないためのキー（通知の ID）
 */
export type EmailResult = "sent" | "retry" | "quota" | "rejected";
export type EmailSender = { send(email: Email, idempotencyKey?: string): Promise<EmailResult> };

type Payload = Record<string, string>;

const FOOTER = `

このメールは「Toy or Toy」から送っています。心当たりがない場合は、このメールを破棄してください。
このメールには返信できません。`;

/** 種類ごとの件名と、アプリで開く場所 */
const TEMPLATES: Record<NotificationTemplate, { subject: string; body: string; path: (p: Payload) => string }> = {
  listing_requested: {
    subject: "出品の確認をお願いします",
    body: "お子さんが、おもちゃの出品を申し込みました。内容を確かめて、承認するか決めてください。",
    path: () => "/parent/",
  },
  exchange_requested: {
    subject: "交換の申し込みの確認をお願いします",
    body: "お子さんが、おもちゃの交換を申し込みました。内容を確かめて、承認するか決めてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_received: {
    subject: "交換の申し込みが届きました。お子さんと一緒に見てください",
    body: "おもちゃの交換の申し込みが届きました。お子さんと一緒に見て、お子さんに返事をしてもらってください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_partner_child_accepted: {
    subject: "交換の承認をお願いします",
    body: "お子さんが、交換に「いいよ」と答えました。内容を確かめて、承認するか決めてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_established: {
    subject: "交換が成立しました。日時と場所を決めましょう",
    body: "交換が成立しました。アプリのメッセージで、受け渡しの日時と場所を決めてください。人の多い明るい場所で、保護者の方が一緒に受け渡してください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_completed: {
    subject: "交換が完了しました",
    body: "交換が完了しました。ご利用ありがとうございました。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_ended: {
    subject: "交換が終わりました",
    body: "交換が終わりました。くわしい理由は、アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_no_show_reported: {
    subject: "交換がキャンセルされました",
    body: "交換の相手から「相手が来なかった」と報告があり、交換がキャンセルされました。心当たりがない場合は、アプリから運営に連絡してください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  new_message: {
    subject: "新しいメッセージがあります",
    body: "交換の相手から、新しいメッセージが届きました。アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_deadline_soon: {
    subject: "交換の期限が近づいています",
    body: "交換の期限が近づいています。期限を過ぎると、交換は終わります。アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  child_turned_12: {
    subject: "新しい出品と申し込みができなくなりました",
    body: "お子さんが12歳になったため、新しい出品と交換の申し込みはできなくなりました。進めている交換は、最後まで続けられます。",
    path: () => "/parent/",
  },
};

export function isKnownTemplate(t: string): t is NotificationTemplate {
  return Object.hasOwn(TEMPLATES, t);
}

/** 種類と差し込み値から、メールを作る。appOrigin は画面のドメイン */
export function renderEmail(template: NotificationTemplate, payload: Payload, to: string, appOrigin: string): Email {
  const t = TEMPLATES[template];
  return {
    to,
    subject: `【Toy or Toy】${t.subject}`,
    text: `${t.body}\n\n${appOrigin}${t.path(payload)}${FOOTER}`,
  };
}
