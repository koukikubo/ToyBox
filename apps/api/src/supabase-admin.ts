import { createClient } from "@supabase/supabase-js";
import type { Env } from "./env";

/**
 * Supabase Auth の管理の操作（D-051）。秘密鍵を使うので、API の中だけで使う。
 * メールは送らない：
 * - 利用者は createUser で作る（確認のメールを送らない。メールアドレスは確かめ済みとして扱う設定にする）
 * - 1回だけのログインのトークンは generateLink で作り、メールではなく API の応答で画面に渡す。
 *   画面は verifyOtp({ token_hash, type: "magiclink" }) でログインし、続けてパスキーを登録する
 */

function client(env: Env) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 利用者を作る。メールアドレスがすでに使われているときは taken */
export async function createAuthUser(env: Env, email: string): Promise<{ id: string } | "taken" | "unavailable"> {
  const { data, error } = await client(env).auth.admin.createUser({ email, email_confirm: true });
  if (data.user) return { id: data.user.id };
  const status = error?.status ?? 0;
  return status >= 400 && status < 500 ? "taken" : "unavailable";
}

/** 1回だけのログインのトークン（ハッシュ）を作る。メールは送らない */
export async function issueLoginToken(env: Env, email: string): Promise<string | null> {
  const { data, error } = await client(env).auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.hashed_token) return null;
  return data.properties.hashed_token;
}

/** 利用者のパスキーをすべて消す（なくした端末のパスキーを使えなくする） */
export async function removePasskeys(env: Env, userId: string): Promise<boolean> {
  const admin = client(env).auth.admin;
  const list = await admin.passkey.listPasskeys({ userId });
  if (list.error || !list.data) return false;
  for (const p of list.data) {
    const del = await admin.passkey.deletePasskey({ userId, passkeyId: p.id });
    if (del.error && del.error.status !== 404) return false;
  }
  return true;
}

/** 利用者を消す */
export async function deleteAuthUser(env: Env, userId: string): Promise<"deleted" | "not_found" | "error"> {
  const { error } = await client(env).auth.admin.deleteUser(userId);
  if (!error) return "deleted";
  return error.status === 404 ? "not_found" : "error";
}
