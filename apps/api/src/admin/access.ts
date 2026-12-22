import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AdminEnv } from "../env";

/**
 * Cloudflare Access の署名つきトークン（Cf-Access-Jwt-Assertion）を確かめる（11 §6、A-09、D-055）。
 * Access を通った要求にだけ付く。公開鍵は <チーム>/cdn-cgi/access/certs から取り、
 * 発行者（チームのアドレス）と対象（アプリケーションの AUD タグ）を確かめる。
 * 確かめられれば、ログインした人のメールアドレスを返す（だめなら null。理由は返さない）。
 */
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export async function verifyAccessJwt(env: AdminEnv, token: string | undefined): Promise<string | null> {
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const team = env.ACCESS_TEAM_DOMAIN.replace(/\/+$/, "");
  let set = jwksCache.get(team);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`));
    jwksCache.set(team, set);
  }
  try {
    const { payload } = await jwtVerify(token, set, { issuer: team, audience: env.ACCESS_AUD });
    return typeof payload.email === "string" && payload.email.length > 0 ? payload.email : null;
  } catch {
    return null;
  }
}
