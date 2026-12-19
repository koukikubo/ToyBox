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
            // テストだけで使う：トークンを作るための秘密鍵
            TEST_PRIVATE_JWK: JSON.stringify(privateJwk),
          },
          hyperdrives: {
            // テストだけで使う：データを用意するための管理者の接続
            TEST_ADMIN_DB: db.urls.admin,
          },
          outboundService(request: Request) {
            if (request.url === JWKS_URL) return Response.json({ keys: [publicJwk] });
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
