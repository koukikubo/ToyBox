import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { html } from "hono/html";
import { secureHeaders } from "hono/secure-headers";
import pg from "pg";
import {
  ageBand,
  ageBandLabel,
  endReasonLabel,
  exchangeStatusLabel,
  listingStatusLabel,
  REPORT_CATEGORY_LABEL,
  type EndReason,
  type ExchangeStatus,
  type ListingStatus,
  type ReportCategory,
} from "@toy/shared";
import type { AdminEnv } from "../env";
import { authorizeUrl, confirmGitHub, loginReady, randomToken, SESSION_HOURS, signSession, verifySession } from "./github-login";
import { actionForm, at, layout, short, type Html } from "./html";
import {
  AdminRefusal,
  audit,
  cancelExchange,
  issueInvitation,
  liftRestriction,
  removeListing,
  resolveReport,
  restoreListing,
  saveProhibitedItem,
  setSwitch,
  suspendHousehold,
  SWITCH_KEYS,
  unsuspendHousehold,
  type AdminCtx,
  type SwitchKey,
} from "./ops";

/**
 * 管理画面（11 §6、12 §3.4、FR-080〜087、D-055）。API とは別の Worker（toy-admin）で動かす。
 * - 入口は GitHub でのログイン（2段階認証が必須。D-068、github-login.ts）。
 *   app.admins に登録されたメールアドレスの人だけを通し、登録は要求ごとに確かめ直す（外せばすぐ入れなくなる）
 * - 操作はフォームの POST。Origin を確かめる（CSRF）。スクリプトは使わない
 * - 操作と、家庭・交換・通報の詳細を見たことは、監査ログに残す（NFR-PR-06）
 */
type Vars = { db: pg.Client; now: Date; adminId: string; admin: AdminCtx };
type AEnv = { Bindings: AdminEnv; Variables: Vars };
type C = Context<AEnv>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 50;

/** 終わった後に出す知らせ（URL の値をそのまま画面に出さないよう、決まった文だけ） */
const DONE: Record<string, string> = {
  resolved: "通報を対応済みにしました",
  restored: "出品を元に戻しました",
  removed: "出品を削除しました",
  suspended: "家庭を停止しました。進行中の交換はキャンセルし、相手に知らせました",
  unsuspended: "停止を解除しました",
  lifted: "一時停止を解除しました",
  cancelled: "交換をキャンセルし、関係する家庭に知らせました",
  saved: "保存しました",
  switched: "切り替えました",
};

export function createAdminApp() {
  const app = new Hono<AEnv>();
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        styleSrc: ["'unsafe-inline'"],
        imgSrc: ["'self'", (c) => (c as C).env.API_ORIGIN],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
      // no-referrer にすると、フォームの送信の Origin が null になり、csrf の確かめで断られるブラウザがある
      referrerPolicy: "same-origin",
    }),
  );
  app.use(csrf());
  app.get("/login", loginPage);
  app.get("/login/github", startLogin);
  app.get("/login/callback", finishLogin);
  app.post("/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { prefix: "host" });
    return c.redirect("/login", 303);
  });
  // ログインしていない人の要求では、DB につながない
  app.use(requireSession);
  app.use(withDb);
  app.use(requireAdmin);

  app.get("/", home);
  app.get("/reports", reportList);
  app.get("/reports/:id", reportDetail);
  app.post("/reports/:id/resolve", (c) => run(c, (a, id, f) => resolveReport(a, id, f.note), "resolved", (id) => `/reports/${id}`));
  app.post("/listings/:id/restore", (c) => run(c, (a, id, f) => restoreListing(a, id, f.note), "restored"));
  app.post("/listings/:id/remove", (c) => run(c, (a, id, f) => removeListing(a, id, f.note), "removed"));
  app.get("/households/:id", householdDetail);
  app.post("/households/:id/suspend", (c) => run(c, (a, id) => suspendHousehold(a, id), "suspended", (id) => `/households/${id}`));
  app.post("/households/:id/unsuspend", (c) => run(c, (a, id) => unsuspendHousehold(a, id), "unsuspended", (id) => `/households/${id}`));
  app.post("/households/:id/lift-restriction", (c) => run(c, (a, id) => liftRestriction(a, id), "lifted", (id) => `/households/${id}`));
  app.get("/exchanges/:id", exchangeDetail);
  app.post("/exchanges/:id/cancel", (c) => run(c, (a, id) => cancelExchange(a, id), "cancelled", (id) => `/exchanges/${id}`));
  app.get("/prohibited-items", prohibitedList);
  app.post("/prohibited-items", saveProhibited);
  app.post("/prohibited-items/:id", saveProhibited);
  app.get("/settings", settings);
  app.post("/settings/switches/:key", toggleSwitch);
  app.post("/settings/invitations", newInvitation);
  app.get("/audit", auditList);

  app.notFound((c) => c.html(layout("見つかりません", html`<p>ページが見つかりません。</p>`), 404));
  app.onError((err, c) => {
    // よそのページからの送信（csrf）など、決まった応答のあるもの
    if (err instanceof HTTPException) return c.html(layout("できません", html`<p>この操作は受け付けられません。</p>`), err.status);
    console.error("admin_error", err instanceof Error ? err.name : typeof err);
    return c.html(layout("エラー", html`<p>うまくいきませんでした。時間をおいて試してください。</p>`), 500);
  });
  return app;
}

const SESSION_COOKIE = "admin_session";
const LOGIN_COOKIE = "admin_login";
/** Cookie の共通の設定。名前に __Host- を付け、ほかのアドレスから書けないようにする */
const COOKIE = { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax" } as const;

const signedOutPage = (title: string, body: Html, err?: string) => layout(title, body, err ? { err } : undefined, true);
const LOGIN_LINK = html`<p><a href="/login/github">GitHub でログイン</a></p><p class="note">2段階認証を有効にした、登録済みの運営者だけが使えます。</p>`;

function loginPage(c: C) {
  if (!loginReady(c.env)) return c.html(signedOutPage("まだ使えません", html`<p>ログインの設定が済んでいません（docs/15_deploy.md §5）。</p>`), 503);
  return c.html(signedOutPage("ログイン", LOGIN_LINK));
}

const callbackUrl = (c: C) => new URL("/login/callback", c.req.url).toString();

/** GitHub へ送る。state と PKCE の値は、戻ってくるまで Cookie に置く（10分） */
async function startLogin(c: C) {
  if (!loginReady(c.env)) return c.redirect("/login");
  const state = randomToken();
  const verifier = randomToken();
  setCookie(c, LOGIN_COOKIE, `${state}.${verifier}`, { ...COOKIE, maxAge: 600 });
  return c.redirect(await authorizeUrl(c.env, callbackUrl(c), state, verifier));
}

/** GitHub から戻ったところ。本人・2段階認証・運営者の登録を確かめてから、ログインの印を渡す */
async function finishLogin(c: C) {
  if (!loginReady(c.env)) return c.redirect("/login");
  const [state, verifier] = (getCookie(c, LOGIN_COOKIE, "host") ?? "").split(".");
  // 1回だけ使える
  deleteCookie(c, LOGIN_COOKIE, { prefix: "host" });
  const code = c.req.query("code");
  if (!state || !verifier || !code || c.req.query("state") !== state) {
    return c.html(signedOutPage("ログインできませんでした", LOGIN_LINK, "もう一度、最初からログインしてください。"), 400);
  }
  const login = await confirmGitHub(c.env, code, callbackUrl(c), verifier);
  if (!login.ok) {
    return login.reason === "two_factor"
      ? c.html(signedOutPage("使えません", LOGIN_LINK, "GitHub の2段階認証を有効にしてから、ログインしてください。"), 403)
      : c.html(signedOutPage("ログインできませんでした", LOGIN_LINK, "GitHub で確かめられませんでした。もう一度ためしてください。"), 502);
  }
  return connectDb(c, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      "select id from app.admins where lower(email) = any($1::text[]) order by created_at, id limit 1",
      [login.emails],
    );
    if (!rows[0]) return c.html(signedOutPage("使えません", html`<p>運営者として登録されていません。</p>`), 403);
    const now = new Date();
    await audit({ db, adminId: rows[0].id, now }, "admin.login", null);
    setCookie(c, SESSION_COOKIE, await signSession(c.env, rows[0].id, now), { ...COOKIE, maxAge: SESSION_HOURS * 3600 });
    return c.redirect("/", 303);
  });
}

/** 要求ごとに DB に1本つなぎ、終わったら閉じる（API と同じ。Hyperdrive がプールする） */
async function connectDb<T>(c: C, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: c.env.HYPERDRIVE.connectionString });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    db.on("error", () => {});
    c.executionCtx.waitUntil(db.end());
  }
}

/** ログインの印（Cookie）を確かめる（FR-087、D-068） */
const requireSession: MiddlewareHandler<AEnv> = async (c, next) => {
  const adminId = await verifySession(c.env, getCookie(c, SESSION_COOKIE, "host"));
  if (!adminId) return c.html(signedOutPage("ログインが必要です", LOGIN_LINK), 401);
  c.set("adminId", adminId);
  return next();
};

const withDb: MiddlewareHandler<AEnv> = (c, next) =>
  connectDb(c, async (db) => {
    c.set("db", db);
    c.set("now", new Date());
    await next();
  });

/** いまも運営者として登録されているか、要求ごとに確かめる（FR-087） */
const requireAdmin: MiddlewareHandler<AEnv> = async (c, next) => {
  const { rows } = await c.var.db.query<{ id: string }>("select id from app.admins where id = $1", [c.var.adminId]);
  if (!rows[0]) return c.html(signedOutPage("使えません", html`<p>運営者として登録されていません。</p>`), 403);
  c.set("admin", { db: c.var.db, adminId: rows[0].id, now: c.var.now });
  return next();
};

function idParam(c: C): string | null {
  const id = c.req.param("id") ?? "";
  return UUID.test(id) ? id : null;
}

function flash(c: C) {
  const done = c.req.query("done");
  return done && DONE[done] ? { ok: DONE[done] } : undefined;
}

/** 戻り先は、この画面の中のパスだけにする（よそへ飛ばさない） */
function backTo(raw: unknown, fallback: string) {
  return typeof raw === "string" && /^\/[a-z-]+\/[0-9a-f-]{36}$/.test(raw) ? raw : fallback;
}

type Form = { note: string; back: unknown };

/** フォームの操作を行い、元の画面に戻す。できないときは理由を出す */
async function run(c: C, op: (a: AdminCtx, id: string, f: Form) => Promise<unknown>, done: string, back?: (id: string) => string) {
  const id = idParam(c);
  if (!id) return c.notFound();
  const body = await c.req.parseBody();
  const note = typeof body.note === "string" ? body.note.trim() : "";
  try {
    await op(c.var.admin, id, { note, back: body.back });
  } catch (e) {
    if (e instanceof AdminRefusal) return c.html(layout("できませんでした", html`<p class="err">${e.message}</p><p><a href="/">ホームへ</a>（ブラウザの「戻る」で元の画面に戻れます）</p>`), 409);
    throw e;
  }
  return c.redirect(`${backTo(body.back, back ? back(id) : "/reports")}?done=${done}`, 303);
}

const listingLabel = (s: string) => listingStatusLabel[s as ListingStatus] ?? (s === "removed" ? "運営が削除" : s);
const exchangeLabel = (s: string) => exchangeStatusLabel[s as ExchangeStatus] ?? s;
const reasonLabel = (s: string | null) => (s ? (endReasonLabel[s as EndReason] ?? s) : "—");
const categoryLabel = (s: string) => REPORT_CATEGORY_LABEL[s as ReportCategory] ?? s;
const householdStatus = (s: string) =>
  s === "active" ? html`<span class="badge green">利用中</span>` : s === "suspended" ? html`<span class="badge red">停止中</span>` : html`<span class="badge">退会</span>`;
const hLink = (id: string, name: string) => html`<a href="/households/${id}">${name}</a>`;
const exLink = (id: string) => html`<a href="/exchanges/${id}">${short(id)}</a>`;

// ---------------------------------------------------------------
// ホーム
// ---------------------------------------------------------------

async function home(c: C) {
  const { rows } = await c.var.db.query<{ open_reports: number; hidden: number; restricted: number; suspended: number }>(
    `select (select count(*) from app.reports where status <> 'resolved')::int as open_reports,
            (select count(*) from app.listings where status = 'hidden')::int as hidden,
            (select count(*) from app.households where exchange_restricted_at is not null and status = 'active')::int as restricted,
            (select count(*) from app.households where status = 'suspended')::int as suspended`,
  );
  const r = rows[0];
  const restricted = await c.var.db.query<{ id: string; display_name: string; exchange_restricted_at: Date }>(
    `select id, display_name, exchange_restricted_at from app.households
      where exchange_restricted_at is not null and status = 'active' order by exchange_restricted_at limit ${PAGE}`,
  );
  return c.html(
    layout("ホーム", html`
<table><tr><th>対応中の通報</th><td><a href="/reports">${r.open_reports} 件</a></td></tr>
<tr><th>一時停止の出品（14日で自動で取り下げ）</th><td>${r.hidden} 件</td></tr>
<tr><th>「来なかった」で一時停止中の家庭</th><td>${r.restricted} 件</td></tr>
<tr><th>停止中の家庭</th><td>${r.suspended} 件</td></tr></table>
<h2>一時停止中の家庭（確認して解除するか決める。D-040 の5）</h2>
${restricted.rows.length === 0 ? html`<p class="note">ありません</p>` : html`<table><tr><th>家庭</th><th>一時停止した日時</th></tr>
${restricted.rows.map((h) => html`<tr><td>${hLink(h.id, h.display_name)}</td><td>${at(h.exchange_restricted_at)}</td></tr>`)}</table>`}`),
  );
}

// ---------------------------------------------------------------
// 通報（FR-080, 084）
// ---------------------------------------------------------------

type ReportRow = {
  id: string;
  target_type: string;
  category: string;
  status: string;
  note: string;
  resolution: string | null;
  created_at: Date;
  resolved_at: Date | null;
  reporter_household_id: string;
  reporter_name: string;
  target_listing_id: string | null;
  target_household_id: string | null;
  target_exchange_id: string | null;
};

const TARGET_LABEL: Record<string, string> = { listing: "出品", household: "家庭", exchange: "交換", message: "メッセージ" };

async function reportList(c: C) {
  const showResolved = c.req.query("all") === "1";
  const { rows } = await c.var.db.query<ReportRow & { listing_name: string | null }>(
    `select r.*, h.display_name as reporter_name, l.name as listing_name
       from app.reports r join app.households h on h.id = r.reporter_household_id
       left join app.listings l on l.id = r.target_listing_id
      ${showResolved ? "" : "where r.status <> 'resolved'"}
      order by (r.category in ('child_personal_info', 'prohibited_item')) desc, r.created_at
      limit ${PAGE}`,
  );
  return c.html(
    layout("通報", html`
<p>${showResolved ? html`<a href="/reports">対応中だけ見る</a>` : html`<a href="/reports?all=1">対応済みも見る</a>`}
<span class="note">重大なもの（子供の情報・禁止品）を先に並べます。対応の目安：重大は24時間、その他は72時間（D-031）</span></p>
${rows.length === 0 ? html`<p class="note">ありません</p>` : html`<table><tr><th>受けた日時</th><th>対象</th><th>種類</th><th>状態</th><th></th></tr>
${rows.map((r) => html`<tr><td>${at(r.created_at)}</td><td>${TARGET_LABEL[r.target_type] ?? r.target_type}${r.listing_name ? html`：${r.listing_name}` : ""}</td>
<td>${categoryLabel(r.category)}</td><td>${r.status === "resolved" ? "対応済み" : html`<span class="badge red">対応中</span>`}</td>
<td><a href="/reports/${r.id}">開く</a></td></tr>`)}</table>`}`, flash(c)),
  );
}

async function reportDetail(c: C) {
  const id = idParam(c);
  if (!id) return c.notFound();
  const db = c.var.db;
  const { rows } = await db.query<ReportRow>(
    `select r.*, h.display_name as reporter_name from app.reports r
       join app.households h on h.id = r.reporter_household_id where r.id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r) return c.notFound();
  await audit(c.var.admin, "admin.view_report", { type: "report", id });

  let target: Html = html``;
  if (r.target_listing_id) {
    const l = await db.query<{ id: string; name: string; description: string; status: string; household_id: string; display_name: string; open_reports: number }>(
      `select l.id, l.name, l.description, l.status, l.household_id, h.display_name,
              (select count(*) from app.reports x where x.target_listing_id = l.id and x.status <> 'resolved')::int as open_reports
         from app.listings l join app.households h on h.id = l.household_id where l.id = $1`,
      [r.target_listing_id],
    );
    const imgs = await db.query<{ object_key: string }>(
      "select object_key from app.listing_images where listing_id = $1 order by position",
      [r.target_listing_id],
    );
    const ex = await db.query<{ exchange_id: string }>("select exchange_id from app.listing_reservations where listing_id = $1", [
      r.target_listing_id,
    ]);
    const x = l.rows[0];
    const back = html`<input type="hidden" name="back" value="/reports/${id}">`;
    target = html`<h2>通報された出品</h2>
<table><tr><th>名前</th><td>${x.name}</td></tr><tr><th>説明</th><td>${x.description}</td></tr>
<tr><th>状態</th><td>${listingLabel(x.status)}</td></tr><tr><th>出品した家庭</th><td>${hLink(x.household_id, x.display_name)}</td></tr>
<tr><th>この出品への対応中の通報</th><td>${x.open_reports} 件</td></tr>
${ex.rows[0] ? html`<tr><th>確保している交換</th><td>${exLink(ex.rows[0].exchange_id)}</td></tr>` : ""}
<tr><th>写真</th><td>${imgs.rows.map((i) => html`<img class="thumb" src="${c.env.API_ORIGIN}/images/${i.object_key}" alt="">`)}</td></tr></table>
${x.status === "hidden" ? html`<fieldset><legend>問題なし：14日を待たずに公開に戻す（この出品への通報をすべて対応済みにする）</legend>
<form method="post" action="/listings/${x.id}/restore">${back}<label>対応の記録<textarea name="note" maxlength="1000"></textarea></label><button type="submit">元に戻す</button></form></fieldset>` : ""}
${["published", "hidden"].includes(x.status) ? html`<fieldset><legend>削除する（この出品への通報をすべて対応済みにする。成立前の交換は無効になる）</legend>
<form method="post" action="/listings/${x.id}/remove">${back}<label>対応の記録<textarea name="note" maxlength="1000"></textarea></label>
<label><input type="checkbox" name="confirm" value="yes" required> 削除すると元に戻せません</label><br><button type="submit" class="danger">削除する</button></form></fieldset>` : ""}`;
  } else if (r.target_household_id) {
    const h = await db.query<{ display_name: string }>("select display_name from app.households where id = $1", [r.target_household_id]);
    target = html`<h2>通報された家庭</h2><p>${hLink(r.target_household_id, h.rows[0]?.display_name ?? "")}（停止はこの家庭の画面から）</p>
${r.target_exchange_id ? html`<p>通報のもとになった交換：${exLink(r.target_exchange_id)}</p>` : ""}`;
  } else if (r.target_exchange_id) {
    target = html`<h2>通報された${TARGET_LABEL[r.target_type]}</h2><p>交換：${exLink(r.target_exchange_id)}</p>
${r.target_type === "message" ? html`<p class="note">メッセージの本文（証拠）は、見てよい条件を法令の確認の後に決めるまで見られません（FR-084、Q-059, Q-167）。</p>` : ""}`;
  }

  return c.html(
    layout("通報の詳細", html`
<table><tr><th>受けた日時</th><td>${at(r.created_at)}</td></tr><tr><th>対象</th><td>${TARGET_LABEL[r.target_type]}</td></tr>
<tr><th>種類</th><td>${categoryLabel(r.category)}</td></tr><tr><th>補足</th><td>${r.note || "—"}</td></tr>
<tr><th>通報した家庭</th><td>${hLink(r.reporter_household_id, r.reporter_name)}（嫌がらせの通報なら、この家庭を停止できる）</td></tr>
<tr><th>状態</th><td>${r.status === "resolved" ? html`対応済み（${at(r.resolved_at)}）：${r.resolution ?? ""}` : "対応中"}</td></tr></table>
${target}
${r.status !== "resolved" ? html`<fieldset><legend>この通報だけを対応済みにする</legend>${actionForm(`/reports/${id}/resolve`, "対応済みにする", { note: true })}</fieldset>` : ""}`, flash(c)),
  );
}

// ---------------------------------------------------------------
// 家庭（FR-081）
// ---------------------------------------------------------------

async function householdDetail(c: C) {
  const id = idParam(c);
  if (!id) return c.notFound();
  const db = c.var.db;
  const { rows } = await db.query<{
    display_name: string;
    status: string;
    created_at: Date;
    suspended_at: Date | null;
    exchange_restricted_at: Date | null;
    inviter_household_id: string | null;
    inviter_name: string | null;
    invited_by_admin: boolean;
  }>(
    `select h.display_name, h.status, h.created_at, h.suspended_at, h.exchange_restricted_at,
            i.issued_by_household_id as inviter_household_id, ih.display_name as inviter_name,
            (i.issued_by_admin_id is not null) as invited_by_admin
       from app.households h
       left join app.invitations i on i.id = h.invited_by_invitation_id
       left join app.households ih on ih.id = i.issued_by_household_id
      where h.id = $1`,
    [id],
  );
  const h = rows[0];
  if (!h) return c.notFound();
  await audit(c.var.admin, "admin.view_household", { type: "household", id });

  const children = await db.query<{ nickname: string; birth_month: string | null; status: string }>(
    "select nickname, to_char(birth_month, 'YYYY-MM') as birth_month, status from app.child_profiles where household_id = $1 order by created_at",
    [id],
  );
  const counts = await db.query<{ reported: number; no_show_reported: number; cancels: number; listings: number }>(
    `select (select count(*) from app.reports r where r.target_household_id = $1
               or r.target_listing_id in (select l.id from app.listings l where l.household_id = $1))::int as reported,
            (select count(*) from app.exchange_events ev join app.exchanges e on e.id = ev.exchange_id
              where ev.action = 'report_no_show' and ev.actor_household_id <> $1
                and (e.requester_household_id = $1 or e.partner_household_id = $1)
                and ev.occurred_at > $2::timestamptz - interval '90 days')::int as no_show_reported,
            (select count(*) from app.exchange_events ev where ev.action = 'cancel' and ev.actor_household_id = $1)::int as cancels,
            (select count(*) from app.listings l where l.household_id = $1 and l.status in ('published', 'reserved', 'hidden'))::int as listings`,
    [id, c.var.now],
  );
  const exchanges = await db.query<{ id: string; status: string; end_reason: string | null; created_at: Date; other_id: string; other_name: string }>(
    `select e.id, e.status, e.end_reason, e.created_at,
            case when e.requester_household_id = $1 then e.partner_household_id else e.requester_household_id end as other_id,
            o.display_name as other_name
       from app.exchanges e
       join app.households o on o.id = case when e.requester_household_id = $1 then e.partner_household_id else e.requester_household_id end
      where e.requester_household_id = $1 or e.partner_household_id = $1
      order by e.created_at desc limit 20`,
    [id],
  );
  const k = counts.rows[0];
  const today = c.var.now;
  return c.html(
    layout(`家庭：${h.display_name}`, html`
<table><tr><th>状態</th><td>${householdStatus(h.status)}${h.suspended_at ? html`（${at(h.suspended_at)} から）` : ""}</td></tr>
<tr><th>「来なかった」による一時停止</th><td>${h.exchange_restricted_at ? html`<span class="badge red">一時停止中</span>（${at(h.exchange_restricted_at)} から）` : "なし"}</td></tr>
<tr><th>登録した日時</th><td>${at(h.created_at)}</td></tr>
<tr><th>招待した人</th><td>${h.inviter_household_id ? hLink(h.inviter_household_id, h.inviter_name ?? "") : h.invited_by_admin ? "運営" : "—"}</td></tr>
<tr><th>子供</th><td>${children.rows.map((ch) => {
      const band = ageBand(ch.birth_month, today);
      return html`${ch.nickname}（${band ? ageBandLabel[band] : "対象外の年齢"}${ch.status === "active" ? "" : "・削除済み"}）<br>`;
    })}</td></tr>
<tr><th>公開中・交換中・非公開の出品</th><td>${k.listings} 件</td></tr>
<tr><th>この家庭や出品への通報（これまで）</th><td>${k.reported} 件</td></tr>
<tr><th>「来なかった」と報告された回数（90日）</th><td>${k.no_show_reported} 回</td></tr>
<tr><th>この家庭のキャンセルの回数（成立の前後とも）</th><td>${k.cancels} 回</td></tr></table>
<p class="note">メールアドレスなどの連絡先は、管理画面には出しません。</p>
${h.status === "active" ? html`<fieldset><legend>停止する（進行中の交換をすべてキャンセルし、相手に知らせる。FR-081）</legend>
${actionForm(`/households/${id}/suspend`, "停止する", { danger: true, confirm: "進行中の交換がすべてキャンセルされます" })}</fieldset>` : ""}
${h.status === "suspended" ? html`<fieldset><legend>停止を解除する（キャンセルした交換は戻りません）</legend>${actionForm(`/households/${id}/unsuspend`, "解除する")}</fieldset>` : ""}
${h.exchange_restricted_at ? html`<fieldset><legend>一時停止を解除する（14日で自動で解けます。早めに解くとき）</legend>${actionForm(`/households/${id}/lift-restriction`, "解除する")}</fieldset>` : ""}
<h2>交換（新しい20件）</h2>
${exchanges.rows.length === 0 ? html`<p class="note">ありません</p>` : html`<table><tr><th>交換</th><th>申し込んだ日時</th><th>相手</th><th>状態</th><th>終わり方</th></tr>
${exchanges.rows.map((e) => html`<tr><td>${exLink(e.id)}</td><td>${at(e.created_at)}</td><td>${hLink(e.other_id, e.other_name)}</td><td>${exchangeLabel(e.status)}</td><td>${reasonLabel(e.end_reason)}</td></tr>`)}</table>`}`, flash(c)),
  );
}

// ---------------------------------------------------------------
// 交換（FR-083、09 §5.3）
// ---------------------------------------------------------------

const ACTOR_LABEL: Record<string, string> = { guardian: "保護者", child: "子供", system: "システム", admin: "運営" };

async function exchangeDetail(c: C) {
  const id = idParam(c);
  if (!id) return c.notFound();
  const db = c.var.db;
  const { rows } = await db.query<{
    status: string;
    end_reason: string | null;
    created_at: Date;
    established_at: Date | null;
    ended_at: Date | null;
    step_deadline_at: Date | null;
    requester_household_id: string;
    requester_name: string;
    requester_child: string;
    partner_household_id: string;
    partner_name: string;
    partner_child: string;
  }>(
    `select e.status, e.end_reason, e.created_at, e.established_at, e.ended_at, e.step_deadline_at,
            e.requester_household_id, rh.display_name as requester_name, rc.nickname as requester_child,
            e.partner_household_id, ph.display_name as partner_name, pc.nickname as partner_child
       from app.exchanges e
       join app.households rh on rh.id = e.requester_household_id join app.child_profiles rc on rc.id = e.requester_child_id
       join app.households ph on ph.id = e.partner_household_id join app.child_profiles pc on pc.id = e.partner_child_id
      where e.id = $1`,
    [id],
  );
  const e = rows[0];
  if (!e) return c.notFound();
  await audit(c.var.admin, "admin.view_exchange", { type: "exchange", id });
  const items = await db.query<{ side: string; name: string; status: string }>(
    `select i.side, l.name, l.status from app.exchange_items i join app.listings l on l.id = i.listing_id
      where i.exchange_id = $1 order by i.side, l.name`,
    [id],
  );
  const events = await db.query<{ action: string; from_status: string | null; to_status: string; actor_type: string; actor_household_id: string | null; occurred_at: Date }>(
    `select action, from_status, to_status, actor_type, actor_household_id, occurred_at
       from app.exchange_events where exchange_id = $1 order by occurred_at, id`,
    [id],
  );
  const side = (hh: string | null) => (hh === e.requester_household_id ? "（申請した側）" : hh === e.partner_household_id ? "（相手側）" : "");
  return c.html(
    layout(`交換 ${short(id)}`, html`
<table><tr><th>状態</th><td>${exchangeLabel(e.status)}</td></tr><tr><th>終わり方</th><td>${reasonLabel(e.end_reason)}</td></tr>
<tr><th>申請した側</th><td>${hLink(e.requester_household_id, e.requester_name)}・${e.requester_child}</td></tr>
<tr><th>相手側</th><td>${hLink(e.partner_household_id, e.partner_name)}・${e.partner_child}</td></tr>
<tr><th>申し込み・成立・終わり</th><td>${at(e.created_at)} ／ ${at(e.established_at)} ／ ${at(e.ended_at)}</td></tr>
<tr><th>次の期限</th><td>${at(e.step_deadline_at)}</td></tr>
<tr><th>おもちゃ</th><td>${items.rows.map((i) => html`${i.side === "give" ? "申請した側が出す" : "申請した側がもらう"}：${i.name}（${listingLabel(i.status)}）<br>`)}</td></tr></table>
<p class="note">メッセージの本文は見られません（FR-084。法令の確認の後に決める）。</p>
${e.ended_at === null ? html`<fieldset><legend>運営がキャンセルする（禁止品と判断したときなど。09 §5.3）</legend>
${actionForm(`/exchanges/${id}/cancel`, "キャンセルする", { danger: true, confirm: "両方の家庭に「禁止品と判断したため終わりにした」と知らせます" })}</fieldset>` : ""}
<h2>履歴</h2><table><tr><th>日時</th><th>操作</th><th>誰が</th><th>状態</th></tr>
${events.rows.map((v) => html`<tr><td>${at(v.occurred_at)}</td><td>${v.action}</td><td>${ACTOR_LABEL[v.actor_type] ?? v.actor_type}${side(v.actor_household_id)}</td>
<td>${v.from_status ? exchangeLabel(v.from_status) : "—"} → ${exchangeLabel(v.to_status)}</td></tr>`)}</table>`, flash(c)),
  );
}

// ---------------------------------------------------------------
// 禁止品（FR-082）
// ---------------------------------------------------------------

async function prohibitedList(c: C) {
  const { rows } = await c.var.db.query<{ id: string; name: string; description: string; is_active: boolean; updated_at: Date }>(
    "select id, name, description, is_active, updated_at from app.prohibited_items order by is_active desc, name",
  );
  const form = (p?: (typeof rows)[number]) => html`<form method="post" action="${p ? `/prohibited-items/${p.id}` : "/prohibited-items"}">
<label>名前（50文字まで）<input type="text" name="name" maxlength="50" required value="${p?.name ?? ""}"></label>
<label>説明（利用者に見せる。500文字まで）<textarea name="description" maxlength="500">${p?.description ?? ""}</textarea></label>
<label><input type="checkbox" name="isActive" value="yes" ${p && !p.is_active ? "" : "checked"}> 利用者に見せる</label>
<button type="submit">${p ? "保存" : "追加"}</button></form>`;
  return c.html(
    layout("禁止品", html`
<p class="note">出品の画面で利用者に見せる一覧です（FR-021, 022）。</p>
${rows.map((p) => html`<fieldset><legend>${p.name}${p.is_active ? "" : "（見せていない）"}・${at(p.updated_at)}</legend>${form(p)}</fieldset>`)}
<fieldset><legend>新しく追加する</legend>${form()}</fieldset>`, flash(c)),
  );
}

async function saveProhibited(c: C) {
  const raw = c.req.param("id");
  const id = raw === undefined ? null : idParam(c);
  if (raw !== undefined && !id) return c.notFound();
  const b = await c.req.parseBody();
  try {
    await saveProhibitedItem(c.var.admin, id, {
      name: typeof b.name === "string" ? b.name : "",
      description: typeof b.description === "string" ? b.description : "",
      isActive: b.isActive === "yes",
    });
  } catch (e) {
    if (e instanceof AdminRefusal) return c.html(layout("できませんでした", html`<p class="err">${e.message}</p><p><a href="/prohibited-items">戻る</a></p>`), 409);
    throw e;
  }
  return c.redirect("/prohibited-items?done=saved", 303);
}

// ---------------------------------------------------------------
// 受け付けの一時停止・招待コード（FR-085, 006）
// ---------------------------------------------------------------

const SWITCH_LABEL: Record<SwitchKey, string> = { signup: "新規登録", listing: "出品の申請", exchange_request: "交換の申請" };

async function settingsPage(c: C, issued?: string) {
  const sw = await c.var.db.query<{ key: SwitchKey; is_enabled: boolean; updated_at: Date }>(
    "select key, is_enabled, updated_at from app.service_switches order by key",
  );
  const inv = await c.var.db.query<{ created_at: Date; expires_at: Date; used_at: Date | null }>(
    `select created_at, expires_at, used_at from app.invitations where issued_by_admin_id is not null
      order by created_at desc limit 20`,
  );
  return layout("受け付け・招待", html`
<h2>受け付けの一時停止（FR-085）</h2>
<table><tr><th>受け付け</th><th>いま</th><th>変えた日時</th><th></th></tr>
${sw.rows.map((s) => html`<tr><td>${SWITCH_LABEL[s.key] ?? s.key}</td><td>${s.is_enabled ? html`<span class="badge green">受け付け中</span>` : html`<span class="badge red">止めている</span>`}</td>
<td>${at(s.updated_at)}</td><td><form method="post" action="/settings/switches/${s.key}"><input type="hidden" name="enabled" value="${s.is_enabled ? "no" : "yes"}">
<button type="submit" class="${s.is_enabled ? "danger" : ""}">${s.is_enabled ? "止める" : "再開する"}</button></form></td></tr>`)}</table>
<h2>招待コードの発行（運営は上限なし。14日・1回限り）</h2>
${issued ? html`<p class="ok">発行しました：<b style="font-size:20px;letter-spacing:2px">${issued}</b><br><span class="note">この画面を閉じると、もう表示できません。</span></p>` : ""}
<form method="post" action="/settings/invitations"><button type="submit">招待コードを発行する</button></form>
<h3>運営が発行したコード（新しい20件。コードは表示しない）</h3>
<table><tr><th>発行</th><th>期限</th><th>使われた</th></tr>
${inv.rows.map((i) => html`<tr><td>${at(i.created_at)}</td><td>${at(i.expires_at)}</td><td>${at(i.used_at)}</td></tr>`)}</table>`, flash(c));
}

async function settings(c: C) {
  return c.html(await settingsPage(c));
}

async function toggleSwitch(c: C) {
  const key = c.req.param("key") as SwitchKey;
  if (!SWITCH_KEYS.includes(key)) return c.notFound();
  const b = await c.req.parseBody();
  await setSwitch(c.var.admin, key, b.enabled === "yes");
  return c.redirect("/settings?done=switched", 303);
}

async function newInvitation(c: C) {
  const code = await issueInvitation(c.var.admin);
  // コードを URL に入れないよう、転送せずにこの応答で見せる
  return c.html(await settingsPage(c, code));
}

// ---------------------------------------------------------------
// 監査ログ（FR-086）
// ---------------------------------------------------------------

async function auditList(c: C) {
  const action = (c.req.query("action") ?? "").trim().slice(0, 100);
  const target = (c.req.query("target") ?? "").trim();
  const before = c.req.query("before");
  const params: unknown[] = [];
  const where: string[] = [];
  if (action) {
    params.push(`${action.replace(/[\\%_]/g, "\\$&")}%`);
    where.push(`action like $${params.length}`);
  }
  if (UUID.test(target)) {
    params.push(target);
    where.push(`(target_id = $${params.length} or actor_id = $${params.length})`);
  }
  const beforeDate = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : null;
  if (beforeDate) {
    params.push(beforeDate);
    where.push(`occurred_at < $${params.length}`);
  }
  const { rows } = await c.var.db.query<{ actor_type: string; actor_id: string | null; action: string; target_type: string | null; target_id: string | null; metadata: unknown; occurred_at: Date }>(
    `select actor_type, actor_id, action, target_type, target_id, metadata, occurred_at from app.audit_events
      ${where.length ? `where ${where.join(" and ")}` : ""} order by occurred_at desc, id desc limit ${PAGE}`,
    params,
  );
  const last = rows.length === PAGE ? rows[rows.length - 1].occurred_at : null;
  const next = new URLSearchParams({ action, target, ...(last && { before: new Date(last).toISOString() }) });
  const link = (type: string | null, tid: string | null) =>
    tid && type === "household" ? hLink(tid, short(tid)) : tid && type === "exchange" ? exLink(tid) : tid && type === "report" ? html`<a href="/reports/${tid}">${short(tid)}</a>` : tid ? short(tid) : "—";
  return c.html(
    layout("監査ログ", html`
<form method="get" action="/audit"><label>操作（前方一致。例：admin.）<input type="text" name="action" value="${action}"></label>
<label>対象・操作した人の ID<input type="text" name="target" value="${target}"></label><button type="submit">探す</button></form>
<table><tr><th>日時</th><th>誰が</th><th>操作</th><th>対象</th><th>内容</th></tr>
${rows.map((r) => html`<tr><td>${at(r.occurred_at)}</td><td>${ACTOR_LABEL[r.actor_type] ?? r.actor_type} ${r.actor_id ? short(r.actor_id) : ""}</td><td>${r.action}</td>
<td>${r.target_type ?? ""} ${link(r.target_type, r.target_id)}</td><td>${JSON.stringify(r.metadata)}</td></tr>`)}</table>
${last ? html`<p><a href="/audit?${next.toString()}">もっと前</a></p>` : ""}`),
  );
}
