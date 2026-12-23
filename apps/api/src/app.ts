import { PARENT_MODE_MINUTES } from "@toy/shared";
import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import pg from "pg";
import { z } from "zod";
import { verifyAccessToken, type AuthClaims } from "./auth";
import type { Env } from "./env";
import { ApiError, errors } from "./errors";
import { hashPin, issueParentKey, readParentKey, verifyPin } from "./parent-key";
import { addMinutes, pinSchema, readJson, type AppEnv, type Ctx, type RouteSpec, type Session } from "./context";
import { createHousehold, startSignup } from "./signup";
import { recoverAccount } from "./recovery";
import { createChild, createInvitation, deleteChild, listAvatars, listInvitations, updateChild, withdraw } from "./account";
import { getExchange, listExchanges, listMessages, listThanks, performAction, requestExchange, sendMessage, sendThanks } from "./exchanges";
import { createReport } from "./reports";
import { listNotifications, markNotificationsRead, unreadCount } from "./notifications";
import {
  addFavorite,
  approveListing,
  createListing,
  getListing,
  listCategories,
  listFavorites,
  listMyListings,
  listProhibitedItems,
  rejectListing,
  removeFavorite,
  searchListings,
  serveImage,
  updateListing,
  uploadImage,
  withdrawListing,
} from "./listings";

export type { RouteSpec, Who } from "./context";

/** 保護者モードの鍵の期限：最後の操作から30分（D-043） */
/** PIN を続けて間違えてよい回数。これに達したらパスキーでのログインが必要（D-043、D-051） */
export const PIN_MAX_FAILURES = 5;
/** パスキーでログインした直後とみなす時間（D-046、D-051） */
export const AFTER_LOGIN_SECONDS = 5 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------
// エンドポイントの一覧（11 §5）。認可のテストはこの表から作る（13 §4.3）。
// ここに書いたものだけが登録されるので、表への書き忘れは起きない。
// ---------------------------------------------------------------

export const ROUTES: RouteSpec[] = [
  { method: "GET", path: "/v1/regions", who: "public", handler: listRegions },
  { method: "POST", path: "/v1/signup", who: "public", handler: startSignup },
  { method: "POST", path: "/v1/households", who: "registering", handler: createHousehold },
  // パスキーをなくしたとき（D-051）
  { method: "POST", path: "/v1/recovery", who: "public", handler: recoverAccount },
  { method: "GET", path: "/v1/me", who: "either", allowInactive: true, handler: getMe },
  { method: "PUT", path: "/v1/me/pin", who: "parent", handler: changePin },
  { method: "POST", path: "/v1/parent-mode", who: "either", handler: enterParentMode },
  { method: "DELETE", path: "/v1/parent-mode", who: "parent", handler: leaveParentMode },
  { method: "GET", path: "/v1/children", who: "either", handler: listChildren },
  // 子供・招待コード・退会（11 §5.1, §5.2、D-053）
  { method: "POST", path: "/v1/children", who: "parent", handler: createChild },
  { method: "PATCH", path: "/v1/children/:id", who: "parent", handler: updateChild },
  { method: "DELETE", path: "/v1/children/:id", who: "parent", handler: deleteChild },
  { method: "GET", path: "/v1/avatars", who: "public", handler: listAvatars },
  { method: "GET", path: "/v1/invitations", who: "parent", handler: listInvitations },
  { method: "POST", path: "/v1/invitations", who: "parent", handler: createInvitation },
  { method: "DELETE", path: "/v1/me", who: "parent", handler: withdraw },
  // 出品と探す（11 §5.3）
  { method: "GET", path: "/v1/categories", who: "either", handler: listCategories },
  { method: "GET", path: "/v1/prohibited-items", who: "either", handler: listProhibitedItems },
  { method: "GET", path: "/v1/listings", who: "either", handler: searchListings },
  { method: "GET", path: "/v1/listings/:id", who: "either", handler: getListing },
  { method: "POST", path: "/v1/images", who: "child", handler: uploadImage },
  { method: "POST", path: "/v1/listings", who: "child", handler: createListing },
  { method: "GET", path: "/v1/my/listings", who: "either", handler: listMyListings },
  { method: "POST", path: "/v1/listings/:id/approve", who: "parent", handler: approveListing },
  { method: "POST", path: "/v1/listings/:id/reject", who: "parent", handler: rejectListing },
  { method: "PATCH", path: "/v1/listings/:id", who: "parent", handler: updateListing },
  { method: "POST", path: "/v1/listings/:id/withdraw", who: "parent", handler: withdrawListing },
  { method: "GET", path: "/v1/favorites", who: "child", handler: listFavorites },
  { method: "PUT", path: "/v1/favorites/:listingId", who: "child", handler: addFavorite },
  { method: "DELETE", path: "/v1/favorites/:listingId", who: "child", handler: removeFavorite },
  // 交換（11 §5.4）。子供の画面では X-Child-Id の子供の交換だけを返す（D-049）
  { method: "POST", path: "/v1/exchanges", who: "child", handler: requestExchange },
  { method: "GET", path: "/v1/exchanges", who: "either", handler: listExchanges },
  { method: "GET", path: "/v1/exchanges/:id", who: "either", handler: getExchange },
  // 操作ごとに、保護者か子供かを処理の中で確かめる（11 §5.4 の表）
  { method: "POST", path: "/v1/exchanges/:id/actions", who: "either", handler: performAction },
  { method: "GET", path: "/v1/exchanges/:id/messages", who: "parent", handler: listMessages },
  { method: "POST", path: "/v1/exchanges/:id/thanks", who: "child", handler: sendThanks },
  { method: "GET", path: "/v1/thanks", who: "child", handler: listThanks },
  { method: "POST", path: "/v1/exchanges/:id/messages", who: "parent", handler: sendMessage },
  // 通報（11 §5.5）
  { method: "POST", path: "/v1/reports", who: "parent", handler: createReport },
  // アプリの中の通知（D-051）
  { method: "GET", path: "/v1/notifications", who: "parent", handler: listNotifications },
  { method: "POST", path: "/v1/notifications/read", who: "parent", handler: markNotificationsRead },
];

export function createApp(routes: RouteSpec[] = ROUTES) {
  const app = new Hono<AppEnv>();

  app.use("/v1/*", (c, next) =>
    cors({
      origin: c.env.ALLOWED_ORIGIN,
      allowHeaders: ["Authorization", "Content-Type", "X-Parent-Mode", "X-Child-Id", "Idempotency-Key"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      maxAge: 600,
    })(c, next),
  );
  app.use("/v1/*", withDb);

  for (const spec of routes) {
    app.on(spec.method, spec.path, authorize(spec), spec.handler);
  }
  // 写真（だれでも見られる。キーは推測できない。D-051）
  app.get("/images/:key", serveImage);

  // 死活監視（ADR-09、D-060）。GitHub Actions が定期的に呼ぶ。DB まで届くかも確かめる。
  // だれでも呼べるため、中身（エラーの文言、件数など）は返さない
  app.get("/health", async (c) => {
    const db = new pg.Client({ connectionString: c.env.HYPERDRIVE.connectionString });
    db.on("error", () => {});
    try {
      await db.connect();
      await db.query("select 1");
      return c.json({ status: "ok" }, 200, { "Cache-Control": "no-store" });
    } catch (e) {
      console.error("health_db_error", e instanceof Error ? e.name : typeof e);
      return c.json({ status: "error" }, 503, { "Cache-Control": "no-store" });
    } finally {
      c.executionCtx.waitUntil(db.end().catch(() => {}));
    }
  });

  app.notFound(() => {
    throw errors.notFound();
  });
  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return c.json({ error: { code: err.code, message: err.message, ...(err.fields && { fields: err.fields }) } }, err.status);
    }
    // 内部の情報（DB のエラーの文言、入力の値）は返さない。ログにも本文は出さない（NFR-SE-10）
    console.error("unhandled_error", err instanceof Error ? err.name : typeof err);
    return c.json({ error: { code: "internal_error", message: "うまくいきませんでした。時間をおいて試してください" } }, 500);
  });
  return app;
}

/** 要求ごとに DB に1本つなぎ、終わったら閉じる（Hyperdrive がプールする） */
const withDb: MiddlewareHandler<AppEnv> = async (c, next) => {
  const db = new pg.Client({ connectionString: c.env.HYPERDRIVE.connectionString });
  await db.connect();
  c.set("db", db);
  c.set("now", new Date());
  try {
    await next();
  } finally {
    // 閉じた後に、ソケットの読み取りが「閉じている」というエラーを出すことがある（pg-cloudflare）。
    // 終わった接続のエラーなので、受け止めて捨てる
    db.on("error", () => {});
    // 応答を待たせないよう、閉じるのは応答の後に行う
    c.executionCtx.waitUntil(db.end());
  }
};

/** 認可（11 §4.2）。誰が呼べるかを、サーバー側で確かめる（NFR-SE-02, 03） */
function authorize(spec: RouteSpec): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (spec.who === "public") return next();
    const db = c.var.db;
    const now = c.var.now;

    const token = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "")?.[1];
    const claims = token ? await verifyAccessToken(c.env, token) : null;
    if (!claims || !UUID.test(claims.sub)) throw errors.unauthenticated();
    // 1人で1分に120回まで（11 §8 の「それ以外」、D-062）
    if (c.env.REQUEST_LIMITER) {
      const { success } = await c.env.REQUEST_LIMITER.limit({ key: claims.sub });
      if (!success) throw errors.rateLimited();
    }
    c.set("claims", claims);
    // 登録の途中：家庭はまだないので、ここから先の確かめは処理の中で行う
    if (spec.who === "registering") return next();

    const g = await db.query<{ id: string; household_id: string; status: string }>(
      `select g.id, g.household_id, h.status
         from app.guardians g join app.households h on h.id = g.household_id
        where g.auth_user_id = $1`,
      [claims.sub],
    );
    const guardian = g.rows[0];
    if (!guardian) throw errors.notRegistered();
    if (guardian.status !== "active" && !spec.allowInactive) throw errors.householdInactive();

    const isParentMode = await touchParentKey(c, guardian.id, now);
    const session: Session = {
      claims,
      guardianId: guardian.id,
      householdId: guardian.household_id,
      householdStatus: guardian.status,
      isParentMode,
    };

    if (spec.who === "parent" && !isParentMode) throw errors.parentModeRequired();
    if (spec.who === "child" && isParentMode) throw errors.childModeRequired();
    // 子供の操作では子供の ID が必須。「どちらでも」でも、子供モードで子供の ID が付いていれば確かめて使う
    const childHeader = c.req.header("X-Child-Id");
    if (spec.who === "child" || (spec.who === "either" && !isParentMode && childHeader !== undefined)) {
      const childId = childHeader ?? "";
      const child = UUID.test(childId)
        ? await db.query("select 1 from app.child_profiles where id = $1 and household_id = $2 and status = 'active'", [
            childId,
            guardian.household_id,
          ])
        : { rowCount: 0 };
      if (child.rowCount !== 1) throw errors.childInvalid();
      session.childId = childId;
    }

    c.set("session", session);
    return next();
  };
}

/**
 * 保護者モードの鍵が有効なら、期限を「今から30分」に延ばして true を返す。
 * 署名を先に確かめ、偽物の鍵では DB を見ない。
 */
async function touchParentKey(c: Ctx, guardianId: string, now: Date): Promise<boolean> {
  const key = c.req.header("X-Parent-Mode");
  if (!key) return false;
  const sessionId = await readParentKey(c.env.PARENT_MODE_SECRET, key);
  if (!sessionId) return false;
  const r = await c.var.db.query(
    `update app.guardians set parent_mode_expires_at = $3
      where id = $1 and parent_mode_session_id = $2 and parent_mode_expires_at > $4`,
    [guardianId, sessionId, addMinutes(now, PARENT_MODE_MINUTES), now],
  );
  return r.rowCount === 1;
}


// ---------------------------------------------------------------
// 処理
// ---------------------------------------------------------------

async function listRegions(c: Ctx) {
  const { rows } = await c.var.db.query<{ id: string; name: string }>(
    "select id, name from app.regions where is_active order by name",
  );
  return c.json({ items: rows });
}

async function childrenOf(db: pg.Client, householdId: string) {
  const { rows } = await db.query<{ id: string; nickname: string; avatar: string; birth_month: string | null }>(
    `select id, nickname, avatar, to_char(birth_month, 'YYYY-MM') as birth_month
       from app.child_profiles where household_id = $1 and status = 'active' order by created_at, id`,
    [householdId],
  );
  return rows.map((r) => ({ id: r.id, nickname: r.nickname, avatar: r.avatar, birthMonth: r.birth_month }));
}

async function getMe(c: Ctx) {
  const s = c.var.session;
  const { rows } = await c.var.db.query<{ display_name: string; exchange_restricted_at: Date | null }>(
    "select display_name, exchange_restricted_at from app.households where id = $1",
    [s.householdId],
  );
  return c.json({
    household: {
      id: s.householdId,
      displayName: rows[0].display_name,
      status: s.householdStatus,
      exchangeRestricted: rows[0].exchange_restricted_at !== null,
    },
    mode: s.isParentMode ? "parent" : "child",
    children: await childrenOf(c.var.db, s.householdId),
    // 保護者への通知のうち、まだ読んでいない数（子供の画面でも「おうちの人へのお知らせ」の印に使う。D-051）
    unreadNotifications: await unreadCount(c, s.guardianId),
  });
}

async function listChildren(c: Ctx) {
  return c.json({ items: await childrenOf(c.var.db, c.var.session.householdId) });
}

const enterSchema = z.union([z.object({ pin: pinSchema }), z.object({ afterLogin: z.literal(true) })]);

/** 保護者モードに入る（11 §2.4）。PIN か、パスキーでログインした直後であること */
async function enterParentMode(c: Ctx) {
  const input = await readJson(c, enterSchema);
  const { db, now, session } = c.var;

  await db.query("begin");
  let outcome: { key: string } | ApiError;
  try {
    const { rows } = await db.query<{ pin_hash: string | null; pin_failed_count: number; parent_mode_left_at: Date | null }>(
      "select pin_hash, pin_failed_count, parent_mode_left_at from app.guardians where id = $1 for update",
      [session.guardianId],
    );
    const g = rows[0];
    if ("afterLogin" in input) {
      // 子供モードへ切り替えたあとは、そのあとにパスキーでログインし直さないかぎり PIN が必要（D-054）
      outcome = isRecentPasskeyLogin(session.claims, now, g.parent_mode_left_at) ? await issue(c) : errors.recentLoginRequired();
    } else if (g.pin_failed_count >= PIN_MAX_FAILURES) {
      outcome = errors.pinLocked();
    } else if (g.pin_hash && (await verifyPin(c.env.PARENT_MODE_SECRET, session.guardianId, input.pin, g.pin_hash))) {
      outcome = await issue(c);
    } else {
      const failed = g.pin_failed_count + 1;
      await db.query("update app.guardians set pin_failed_count = $2, updated_at = $3 where id = $1", [
        session.guardianId,
        failed,
        now,
      ]);
      outcome = failed >= PIN_MAX_FAILURES ? errors.pinLocked() : errors.pinIncorrect();
    }
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  if (outcome instanceof ApiError) throw outcome;
  return c.json({ parentModeKey: outcome.key, expiresInMinutes: PARENT_MODE_MINUTES });
}

/** 新しい鍵を発行する。前の鍵は無効になる（有効な鍵は1つだけ）。PIN の失敗の回数も戻す */
async function issue(c: Ctx): Promise<{ key: string }> {
  const sessionId = crypto.randomUUID();
  await c.var.db.query(
    `update app.guardians
        set parent_mode_session_id = $2, parent_mode_expires_at = $3, pin_failed_count = 0, updated_at = $4
      where id = $1`,
    [c.var.session.guardianId, sessionId, addMinutes(c.var.now, PARENT_MODE_MINUTES), c.var.now],
  );
  return { key: await issueParentKey(c.env.PARENT_MODE_SECRET, sessionId) };
}

/**
 * パスキーでログインした直後か（トークンの amr の時刻で判定。amr がなければ false）。
 * Supabase Auth はパスキーでのログインを amr の "passkey" で表す（supabase/auth の internal/models/factor.go）。
 * 登録や復旧の1回だけのトークンでのログインは含めない（その後にパスキーでログインし直してもらう）
 */
function isRecentPasskeyLogin(claims: AuthClaims, now: Date, leftAt: Date | null): boolean {
  const passkey = claims.amr?.find((a) => a.method === "passkey");
  if (!passkey) return false;
  if (leftAt && passkey.timestamp * 1000 <= leftAt.getTime()) return false;
  const elapsed = now.getTime() / 1000 - passkey.timestamp;
  return elapsed >= -60 && elapsed <= AFTER_LOGIN_SECONDS;
}

/** 子供モードに切り替える。鍵をサーバー側で無効にする（11 §2.4） */
async function leaveParentMode(c: Ctx) {
  await c.var.db.query(
    `update app.guardians
        set parent_mode_session_id = null, parent_mode_expires_at = null, parent_mode_left_at = $2, updated_at = $2
      where id = $1`,
    [c.var.session.guardianId, c.var.now],
  );
  return c.body(null, 204);
}

async function changePin(c: Ctx) {
  const { pin } = await readJson(c, z.object({ pin: pinSchema }));
  const s = c.var.session;
  await c.var.db.query(
    "update app.guardians set pin_hash = $2, pin_failed_count = 0, updated_at = $3 where id = $1",
    [s.guardianId, await hashPin(c.env.PARENT_MODE_SECRET, s.guardianId, pin), c.var.now],
  );
  return c.body(null, 204);
}
