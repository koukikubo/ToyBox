import type { NotificationTemplate } from "./notify";

/**
 * 通知の文（12 §7、D-051）。通知はアプリの中で見せる（メールは送らない）。
 * 通知には、子供のニックネーム以外の個人情報と、メッセージの本文を入れない。
 * 詳しい内容は、開く場所（path）の画面で見てもらう。
 */

type Payload = Record<string, string>;

/** 種類ごとの見出しと本文と、アプリで開く場所 */
const TEMPLATES: Record<NotificationTemplate, { title: string; body: string; path: (p: Payload) => string }> = {
  listing_requested: {
    title: "出品の確認をお願いします",
    body: "お子さんが、おもちゃの出品を申し込みました。内容を確かめて、承認するか決めてください。",
    path: () => "/parent/",
  },
  exchange_requested: {
    title: "交換の申し込みの確認をお願いします",
    body: "お子さんが、おもちゃの交換を申し込みました。内容を確かめて、承認するか決めてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_received: {
    title: "交換の申し込みが届きました。お子さんと一緒に見てください",
    body: "おもちゃの交換の申し込みが届きました。お子さんと一緒に見て、お子さんに返事をしてもらってください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_partner_child_accepted: {
    title: "交換の承認をお願いします",
    body: "お子さんが、交換に「いいよ」と答えました。内容を確かめて、承認するか決めてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_established: {
    title: "交換が成立しました。日時と場所を決めましょう",
    body: "交換が成立しました。アプリのメッセージで、受け渡しの日時と場所を決めてください。人の多い明るい場所で、保護者の方が一緒に受け渡してください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_completed: {
    title: "交換が完了しました",
    body: "交換が完了しました。ご利用ありがとうございました。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_ended: {
    title: "交換が終わりました",
    body: "交換が終わりました。くわしい理由は、アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_no_show_reported: {
    title: "交換がキャンセルされました",
    body: "交換の相手から「相手が来なかった」と報告があり、交換がキャンセルされました。心当たりがない場合は、アプリから運営に連絡してください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  new_message: {
    title: "新しいメッセージがあります",
    body: "交換の相手から、新しいメッセージが届きました。アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  exchange_deadline_soon: {
    title: "交換の期限が近づいています",
    body: "交換の期限が近づいています。期限を過ぎると、交換は終わります。アプリで確かめてください。",
    path: (p) => `/parent/exchange/?id=${p.exchangeId}`,
  },
  child_graduated: {
    title: "新しい出品と申し込みができなくなりました",
    body: "お子さんが中学生になったため、新しい出品と交換の申し込みはできなくなりました。進めている交換は、最後まで続けられます。",
    path: () => "/parent/",
  },
  // 通報した家庭や、通報の中身は書かない（D-056）
  listing_hidden: {
    title: "出品を一時停止しました",
    body: "お子さんの出品に通報があったため、14日の間、ほかの家庭から見えないようにしました。このおもちゃを使っていた交換は、終わりにしました。14日たつと出品は取り下げになります。写真や説明を見直して、もう一度出品してください。",
    path: () => "/parent/",
  },
  listing_removed: {
    title: "出品を削除しました",
    body: "禁止されている内容（子供の顔や名前が写っている、禁止されているおもちゃなど）の通報が続いたため、お子さんの出品を削除しました。出品のきまりを確かめてください。",
    path: () => "/parent/",
  },
  listing_deadline_ended: {
    title: "期限の日がすぎた出品を取り下げました",
    body: "ひとことで選んだ「○/○まで！」の日がすぎたので、出品を取り下げました。また出すときは、もう一度出品してください。",
    path: () => "/parent/",
  },
  listing_hidden_ended: {
    title: "一時停止していた出品を取り下げました",
    body: "通報で一時停止していた出品を、14日たったので取り下げました。内容を直してから、もう一度出品してください。",
    path: () => "/parent/",
  },
  exchange_restriction_lifted: {
    title: "交換の申し込みが、またできるようになりました",
    body: "「相手が来なかった」という報告が続いたため止めていた、新しい交換の申し込みと承認が、またできるようになりました。受け渡しの約束は、必ず守ってください。また報告があると、ふたたび止まります。",
    path: () => "/parent/",
  },
};

export function isKnownTemplate(t: string): t is NotificationTemplate {
  return Object.hasOwn(TEMPLATES, t);
}

export type NotificationText = { title: string; body: string; path: string };

/** 種類と差し込み値から、通知の文を作る */
export function renderNotification(template: NotificationTemplate, payload: Payload): NotificationText {
  const t = TEMPLATES[template];
  return { title: t.title, body: t.body, path: t.path(payload) };
}
