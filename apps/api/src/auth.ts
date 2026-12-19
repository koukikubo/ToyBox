import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { Env } from "./env";

/** Supabase Auth のアクセストークンの中で使う項目（S-03：JWT Claims Reference） */
export type AuthClaims = {
  /** Supabase Auth の利用者 ID（guardians.auth_user_id） */
  sub: string;
  /** 認証の方法と時刻（新しいものが先）。任意の項目なので、ないこともある */
  amr?: { method: string; timestamp: number }[];
};

// 公開鍵の取得結果は、同じ isolate の中で使い回す（jose が期限つきで保存する）
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwks(url: string) {
  let set = jwksCache.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, set);
  }
  return set;
}

/**
 * アクセストークンの署名・期限・発行者・対象を確かめる（11 §2.3、A-03）。
 * 確かめられなければ null を返す（理由は利用者に返さない）。
 */
export async function verifyAccessToken(env: Env, token: string): Promise<AuthClaims | null> {
  try {
    const { payload } = await jwtVerify(token, jwks(env.AUTH_JWKS_URL), {
      issuer: env.AUTH_ISSUER,
      audience: "authenticated",
    });
    if (typeof payload.sub !== "string") return null;
    return { sub: payload.sub, amr: readAmr(payload) };
  } catch {
    return null;
  }
}

function readAmr(payload: JWTPayload): AuthClaims["amr"] {
  const amr = payload.amr;
  if (!Array.isArray(amr)) return undefined;
  return amr.filter(
    (a): a is { method: string; timestamp: number } =>
      typeof a === "object" && a !== null && typeof a.method === "string" && typeof a.timestamp === "number",
  );
}
