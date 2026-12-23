import { SignJWT, jwtVerify } from "jose";
import type { AdminEnv } from "../env";

/**
 * 管理画面のログイン（11 §6、D-068）。GitHub の OAuth で本人を確かめ、この Worker が署名したログインの印（Cookie）を渡す。
 * - state と PKCE（S256）で、よそから始められたログインと、横取りされたコードを断る
 * - GitHub で2段階認証が有効で、確認済みのメールアドレスを持つ人だけを返す。app.admins の確かめは呼ぶ側で行う
 * - GitHub のトークンは、確かめに使うだけで、どこにも残さない
 */
export const SESSION_HOURS = 8;
const SESSION_AUDIENCE = "toy-admin-session";
/** GitHub の応答を待つ時間 */
const GITHUB_TIMEOUT_MS = 10_000;

/** 設定が済んでいるか。済むまでは、だれも入れない */
export function loginReady(env: AdminEnv) {
  return Boolean(
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_ID !== "not-configured" && env.GITHUB_CLIENT_SECRET && (env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32,
  );
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function authorizeUrl(env: AdminEnv, redirectUri: string, state: string, verifier: string) {
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    // 読むだけ：2段階認証の有無（read:user）と、確認済みのメールアドレス（user:email）
    scope: "read:user user:email",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    allow_signup: "false",
  }).toString();
  return url.toString();
}

export type GitHubLogin = { ok: true; emails: string[] } | { ok: false; reason: "github" | "two_factor" };

/** GitHub から戻ったコードを確かめ、確認済みのメールアドレスを返す */
export async function confirmGitHub(env: AdminEnv, code: string, redirectUri: string, verifier: string): Promise<GitHubLogin> {
  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET ?? "",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    // コードが違うときも 200 で返り、access_token がない
    const token = res.ok ? ((await res.json()) as { access_token?: unknown }).access_token : undefined;
    if (typeof token !== "string" || !token) return { ok: false, reason: "github" };

    const read = async (path: string) => {
      const r = await fetch(`https://api.github.com${path}`, {
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "toy-admin" },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
      if (!r.ok) throw new Error("github_api");
      return r.json();
    };
    const [user, emails] = (await Promise.all([read("/user"), read("/user/emails")])) as [
      { two_factor_authentication?: unknown },
      { email: string; verified: boolean }[],
    ];
    // 読み取れないときも通さない
    if (user.two_factor_authentication !== true) return { ok: false, reason: "two_factor" };
    return { ok: true, emails: emails.filter((e) => e.verified === true).map((e) => e.email.toLowerCase()) };
  } catch (e) {
    console.error("admin_github_login_failed", e instanceof Error ? e.name : typeof e);
    return { ok: false, reason: "github" };
  }
}

const sessionKey = (env: AdminEnv) => new TextEncoder().encode(env.ADMIN_SESSION_SECRET);

export function signSession(env: AdminEnv, adminId: string, now = new Date()) {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(adminId)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_HOURS * 3600)
    .sign(sessionKey(env));
}

/** ログインの印を確かめ、運営者の ID を返す（だめなら null。理由は返さない） */
export async function verifySession(env: AdminEnv, token: string | undefined): Promise<string | null> {
  if (!token || !loginReady(env)) return null;
  try {
    const { payload } = await jwtVerify(token, sessionKey(env), {
      algorithms: ["HS256"],
      audience: SESSION_AUDIENCE,
      requiredClaims: ["sub", "exp"],
    });
    return payload.sub ?? null;
  } catch {
    return null;
  }
}
