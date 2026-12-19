"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";

/**
 * Supabase Auth（ログインだけに使う。ADR-11、D-051）。
 * ログインの情報はブラウザに保存する（D-043）。データの読み書きは、すべて API を通す。
 */
let client: SupabaseClient | undefined;

export function supabase(): SupabaseClient {
  client ??= createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  return client;
}

/** パスキーの操作の失敗を、利用者に見せる文にする */
export function passkeyErrorMessage(error: { name?: string; message?: string; code?: string } | null | undefined): string {
  const text = `${error?.name ?? ""} ${error?.code ?? ""} ${error?.message ?? ""}`;
  if (/NotAllowed|cancel|abort/i.test(text)) return "パスキーの操作がキャンセルされました。もう一度ためしてください";
  if (/NotSupported|not supported/i.test(text)) return "この端末やブラウザでは、パスキーを使えません。別の端末でためしてください";
  return "パスキーの操作がうまくいきませんでした。時間をおいてためしてください";
}

/** 登録・復旧で受け取った1回だけのトークンでログインする（D-051） */
export async function signInWithToken(tokenHash: string): Promise<boolean> {
  const { error } = await supabase().auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  return !error;
}
