import { createHash } from "node:crypto";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { exportJWK, generateKeyPair } from "jose";
import { defineConfig } from "vitest/config";
import { createTestDb } from "@toy/db/testing";

/**
 * API のテスト（13 §3 の L3）。Workers の実行環境（workerd）の中で動かす。
 * - DB：使い捨ての PostgreSQL 17 のデータベースを作り、Hyperdrive の代わりにつなぐ（13 §8 の2）
 * - ログイン：テスト用の鍵を作り、Supabase Auth の公開鍵の URL への要求に、その公開鍵を返す（13 §8 の3）
 */
const JWKS_URL = "https://auth.test/auth/v1/.well-known/jwks.json";

/**
 * Supabase Auth の管理の API（supabase-js の auth.admin が呼ぶもの）の代わり（D-051）。
 * - POST /auth/v1/admin/users（createUser）：exists@ で始まるメールアドレスは登録済み、down@ は Supabase の障害
 * - POST /auth/v1/admin/generate_link（generateLink）：linkdown@ は障害。それ以外は推測できないトークンを返す
 * - GET・DELETE /auth/v1/admin/users/:id/passkeys：利用者ごとに2つのパスキーがあるとして扱う
 * - GET・DELETE /auth/v1/admin/users/:id（deleteUser は、消す前に利用者を読む）
 * - GET /__test/log：テストから、消した利用者とパスキーを確かめる
 */
const SUPABASE = "https://supabase.test";
const deletedUsers: string[] = [];
const deletedPasskeys: string[] = [];
const PASSKEY_IDS = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

async function fakeSupabase(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/__test/log") return Response.json({ deletedUsers, deletedPasskeys });
  if (request.headers.get("apikey") !== "test-only-secret-key") {
    return Response.json({ msg: "unauthorized" }, { status: 401 });
  }
  const path = url.pathname;
  if (request.method === "POST" && path === "/auth/v1/admin/users") {
    const { email } = (await request.json()) as { email: string };
    if (email.startsWith("exists@")) {
      return Response.json({ code: 422, error_code: "email_exists", msg: "already registered" }, { status: 422 });
    }
    if (email.startsWith("down@")) return Response.json({ msg: "unavailable" }, { status: 503 });
    return Response.json({ id: crypto.randomUUID(), aud: "authenticated", role: "authenticated", email });
  }
  if (request.method === "POST" && path === "/auth/v1/admin/generate_link") {
    const { email, type } = (await request.json()) as { email: string; type: string };
    if (type !== "magiclink") return Response.json({ msg: "bad type" }, { status: 400 });
    if (email.startsWith("linkdown@")) return Response.json({ msg: "unavailable" }, { status: 503 });
    return Response.json({
      id: crypto.randomUUID(),
      email,
      action_link: "https://supabase.test/auth/v1/verify",
      email_otp: "000000",
      hashed_token: `hashed-${crypto.randomUUID()}`,
      redirect_to: "",
      verification_type: "magiclink",
    });
  }
  const passkeys = path.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]+)\/passkeys(?:\/([0-9a-f-]+))?$/);
  if (passkeys && request.method === "GET" && !passkeys[2]) {
    return Response.json(PASSKEY_IDS.map((id) => ({ id, friendly_name: "phone", created_at: "2026-12-01T00:00:00Z" })));
  }
  if (passkeys && request.method === "DELETE" && passkeys[2]) {
    deletedPasskeys.push(`${passkeys[1]}/${passkeys[2]}`);
    return new Response(null, { status: 204 });
  }
  const user = path.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/);
  // deleteUser は、消す前に利用者を読む（supabase-js の互換のため）
  if (user && request.method === "GET") {
    return Response.json({ id: user[1], aud: "authenticated", role: "authenticated", email: "someone@example.com" });
  }
  if (user && request.method === "DELETE") {
    deletedUsers.push(user[1]);
    return Response.json({});
  }
  return Response.json({ msg: "not found" }, { status: 404 });
}

/**
 * 管理画面のテスト：GitHub の代わり（D-068）。
 * ログインのコードは「メールアドレス~種類~PKCE の challenge」の形で、テストが作る。種類は、
 * ok、no2fa（2段階認証なし）、unknown2fa（有無が読めない）、unverified（メールアドレスが未確認）、down（API の障害）
 */
async function fakeGitHub(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.href === "https://github.com/login/oauth/access_token" && request.method === "POST") {
    const f = new URLSearchParams(await request.text());
    const code = f.get("code") ?? "";
    const challenge = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
    const valid =
      f.get("client_id") === "test-github-client" &&
      f.get("client_secret") === "test-only-github-secret" &&
      f.get("redirect_uri") === "https://admin.test/login/callback" &&
      code.split("~")[2] === challenge;
    // 本物の GitHub も、違うコードには 200 でエラーを返す
    return Response.json(valid ? { access_token: code, token_type: "bearer" } : { error: "bad_verification_code" });
  }
  const [email, kind] = (request.headers.get("Authorization") ?? "").replace("Bearer ", "").split("~");
  // 本物の GitHub は User-Agent のない要求を断る
  if (!email || !request.headers.get("User-Agent")) return Response.json({}, { status: 403 });
  if (kind === "down") return Response.json({}, { status: 503 });
  if (url.pathname === "/user") {
    return Response.json({ login: "someone", ...(kind !== "unknown2fa" && { two_factor_authentication: kind !== "no2fa" }) });
  }
  if (url.pathname === "/user/emails") {
    return Response.json([
      { email: "other@example.com", verified: true, primary: true },
      { email, verified: kind !== "unverified", primary: false },
    ]);
  }
  return Response.json({}, { status: 404 });
}

// テストのファイルごとに呼ばれるため、DB と鍵は1回だけ作って使い回す
let shared: ReturnType<typeof prepare> | undefined;

async function prepare() {
  const db = await createTestDb();
  // テストが終わったら、使い捨ての DB を消す
  process.once("beforeExit", () => void db.close());
  const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
  return {
    db,
    publicJwk: { ...(await exportJWK(publicKey)), kid: "test", alg: "ES256", use: "sig" },
    privateJwk: { ...(await exportJWK(privateKey)), kid: "test", alg: "ES256" },
  };
}

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      shared ??= prepare();
      const { db, publicJwk, privateJwk } = await shared;
      // wrangler.jsonc の HYPERDRIVE を、テストの DB（API のロール）につなぐ（Hyperdrive の手元での使い方、T-02）
      process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = db.urls.api;
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            AUTH_ISSUER: "https://auth.test/auth/v1",
            AUTH_JWKS_URL: JWKS_URL,
            PARENT_MODE_SECRET: "test-only-parent-mode-secret",
            ALLOWED_ORIGIN: "https://app.test",
            SUPABASE_URL: "https://supabase.test",
            SUPABASE_SECRET_KEY: "test-only-secret-key",
            TERMS_VERSION: "2027-01",
            // 管理画面（toy-admin）の設定
            GITHUB_CLIENT_ID: "test-github-client",
            GITHUB_CLIENT_SECRET: "test-only-github-secret",
            ADMIN_SESSION_SECRET: "test-only-admin-session-secret-0123456789",
            API_ORIGIN: "https://api.test",
            // テストだけで使う：トークンを作るための秘密鍵
            TEST_PRIVATE_JWK: JSON.stringify(privateJwk),
          },
          hyperdrives: {
            // テストだけで使う：データを用意するための管理者の接続
            TEST_ADMIN_DB: db.urls.admin,
          },
          async outboundService(request: Request) {
            if (request.url === JWKS_URL) return Response.json({ keys: [publicJwk] });
            const { origin } = new URL(request.url);
            if (origin === SUPABASE) return fakeSupabase(request);
            if (origin === "https://github.com" || origin === "https://api.github.com") return fakeGitHub(request);
            return new Response("外への通信はテストでは使わない", { status: 599 });
          },
        },
      };
    }),
  ],
  test: {
    testTimeout: 30_000,
  },
});
