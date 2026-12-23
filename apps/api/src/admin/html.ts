import { html, raw } from "hono/html";

/**
 * 管理画面の HTML の部品（12 §3.4、D-055）。運営者1人がパソコンで使うため、表で簡素に作る。
 * スクリプトは使わない（CSP で禁止）。差し込む値は html`` が文字を置き換えて埋め込む（API-SEC-05）。
 */
export type Html = ReturnType<typeof html>;

const NAV: [string, string][] = [
  ["/", "ホーム"],
  ["/reports", "通報"],
  ["/prohibited-items", "禁止品"],
  ["/settings", "受け付け・招待"],
  ["/audit", "監査ログ"],
];

const STYLE = `
body{font-family:system-ui,sans-serif;margin:0;color:#222;background:#f6f6f4}
header{background:#24324a;color:#fff;padding:10px 20px;display:flex;gap:18px;align-items:center}
header a{color:#fff;text-decoration:none}header b{margin-right:12px}
main{max-width:1100px;margin:0 auto;padding:20px}
table{border-collapse:collapse;width:100%;background:#fff;margin:8px 0 18px}
th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;font-size:14px}
th{background:#eef0f3;white-space:nowrap}
form.inline{display:inline}
fieldset{background:#fff;border:1px solid #ccc;margin:10px 0;padding:10px 14px}
textarea{width:100%;min-height:60px}input[type=text]{width:100%}
button{padding:6px 14px;cursor:pointer}button.danger{background:#b3261e;color:#fff;border:0}
.note{color:#666;font-size:13px}.ok{background:#e3f4e1;padding:8px 12px}.err{background:#fde7e5;padding:8px 12px}
.badge{display:inline-block;padding:1px 8px;border-radius:9px;background:#ddd;font-size:12px}
.badge.red{background:#f6c9c4}.badge.green{background:#cfe9cb}
img.thumb{width:120px;height:120px;object-fit:cover;border:1px solid #ccc;margin-right:6px}
`;

/** signedOut：ログインの前の画面（メニューとログアウトを出さない） */
export function layout(title: string, body: Html | Html[], flash?: { ok?: string; err?: string }, signedOut = false) {
  return html`<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>${title} - 管理</title><style>${raw(STYLE)}</style></head>
<body><header><b>Toy or Toy 管理</b>${signedOut
    ? ""
    : html`${NAV.map(([href, label]) => html`<a href="${href}">${label}</a>`)}<form method="post" action="/logout"><button type="submit">ログアウト</button></form>`}</header>
<main><h1>${title}</h1>
${flash?.ok ? html`<p class="ok">${flash.ok}</p>` : ""}${flash?.err ? html`<p class="err">${flash.err}</p>` : ""}
${body}</main></body></html>`;
}

const jst = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** 日本時間で表示する（NFR-DI-06） */
export function at(d: Date | string | null | undefined) {
  return d ? jst.format(new Date(d)) : "—";
}

export function short(id: string) {
  return id.slice(0, 8);
}

/** 確認のチェックを付けないと送れないフォーム（取り消しにくい操作） */
export function actionForm(action: string, label: string, opts: { danger?: boolean; confirm?: string; note?: boolean } = {}) {
  return html`<form method="post" action="${action}">
${opts.note ? html`<label>対応の記録（利用者には見せない。1000文字まで）<textarea name="note" maxlength="1000"></textarea></label>` : ""}
${opts.confirm ? html`<label><input type="checkbox" name="confirm" value="yes" required> ${opts.confirm}</label><br>` : ""}
<button type="submit" class="${opts.danger ? "danger" : ""}">${label}</button></form>`;
}
