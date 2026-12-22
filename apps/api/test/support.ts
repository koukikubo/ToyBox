import { env, exports } from "cloudflare:workers";
import { SignJWT, generateKeyPair, importJWK, type JWK } from "jose";
import pg from "pg";
import { Fixtures } from "@toy/db/fixtures";
import type { Env } from "../src/env";
import { hashPin } from "../src/parent-key";

/** テストだけの設定（vitest.config.ts）を含めた環境 */
export const testEnv = env as unknown as Env & { TEST_PRIVATE_JWK: string; TEST_ADMIN_DB: Hyperdrive };

let adminClient: Promise<pg.Client> | undefined;

/** データを用意するための管理者の接続（テストのファイルの中で使い回す） */
export function admin(): Promise<pg.Client> {
  adminClient ??= (async () => {
    const c = new pg.Client({ connectionString: testEnv.TEST_ADMIN_DB.connectionString });
    await c.connect();
    return c;
  })();
  return adminClient;
}

let shared: Fixtures | undefined;

export async function fixtures() {
  shared ??= new Fixtures(await admin());
  return shared;
}

type TokenOptions = {
  /** パスキーでログインしてからの秒数。省くと amr を入れない */
  passkeyLoginSecondsAgo?: number;
  /** amr の方法を変える（パスキー以外でのログイン。既定は passkey） */
  amrMethod?: string;
  /** 期限までの秒数（負なら期限切れ） */
  expiresInSeconds?: number;
  /** 別の鍵で署名する（偽物のトークン） */
  forged?: boolean;
};

/** Supabase Auth のアクセストークンと同じ形のトークンを作る */
export async function makeToken(sub: string, opts: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const key = opts.forged
    ? (await generateKeyPair("ES256")).privateKey
    : await importJWK(JSON.parse(testEnv.TEST_PRIVATE_JWK) as JWK, "ES256");
  const claims: Record<string, unknown> = { role: "authenticated", session_id: crypto.randomUUID() };
  if (opts.passkeyLoginSecondsAgo !== undefined) {
    claims.amr = [{ method: opts.amrMethod ?? "passkey", timestamp: now - opts.passkeyLoginSecondsAgo }];
  }
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid: "test" })
    .setSubject(sub)
    .setIssuer(testEnv.AUTH_ISSUER)
    .setAudience("authenticated")
    .setIssuedAt(now)
    .setExpirationTime(now + (opts.expiresInSeconds ?? 3600))
    .sign(key);
}

export type TestFamily = {
  householdId: string;
  childId: string;
  guardianId: string;
  authUserId: string;
  token: string;
};

export const TEST_PIN = "4826";

/** 登録の済んだ家庭（保護者1人、子供1人、PIN 設定済み） */
export async function newFamily(): Promise<TestFamily> {
  const f = await fixtures();
  const { householdId, childId } = await f.family();
  const authUserId = crypto.randomUUID();
  const guardianId = await f.guardian(householdId, authUserId);
  await (await admin()).query("update app.guardians set pin_hash = $2 where id = $1", [
    guardianId,
    await hashPin(testEnv.PARENT_MODE_SECRET, guardianId, TEST_PIN),
  ]);
  return { householdId, childId, guardianId, authUserId, token: await makeToken(authUserId) };
}

type CallOptions = {
  method?: string;
  token?: string;
  parentKey?: string;
  childId?: string;
  body?: unknown;
  headers?: Record<string, string>;
};

/** API を呼ぶ（Workers の中で、本物と同じ入口から） */
export async function call(path: string, opts: CallOptions = {}): Promise<Response> {
  const headers = new Headers(opts.headers);
  if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
  if (opts.parentKey) headers.set("X-Parent-Mode", opts.parentKey);
  if (opts.childId) headers.set("X-Child-Id", opts.childId);
  // 接続元ごとの回数の制限（D-062）に、ほかのテストの呼び出しが数えられないよう、呼び出しごとに別の接続元にする
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", `198.51.100.${Math.floor(Math.random() * 250) + 1}-${crypto.randomUUID()}`);
  let body: string | Uint8Array | undefined;
  const method = opts.method ?? "GET";
  if (opts.body instanceof Uint8Array) {
    // 写真の送信（POST /v1/images）
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/octet-stream");
    body = opts.body;
  } else if (opts.body !== undefined && method !== "GET" && method !== "HEAD") {
    headers.set("Content-Type", "application/json");
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  }
  return exports.default.fetch(
    new Request(`https://api.test${path}`, { method, headers, body }),
  );
}

/** PIN で保護者モードに入り、鍵を返す */
export async function enterParentMode(family: TestFamily, pin = TEST_PIN): Promise<string> {
  const res = await call("/v1/parent-mode", { method: "POST", token: family.token, body: { pin } });
  if (res.status !== 200) throw new Error(`保護者モードに入れない：${res.status}`);
  return ((await res.json()) as { parentModeKey: string }).parentModeKey;
}

export async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

/** 偽物の Supabase（vitest.config.ts）が消した利用者とパスキー */
export async function supabaseLog(): Promise<{ deletedUsers: string[]; deletedPasskeys: string[] }> {
  return (await fetch("https://supabase.test/__test/log")).json();
}
