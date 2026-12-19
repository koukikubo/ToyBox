/**
 * 画面の設定（D-051）。静的出力なので、ビルドのときの環境変数を埋め込む。
 * - NEXT_PUBLIC_API_URL：API の場所（例：https://toy-api.<アカウント>.workers.dev）
 * - NEXT_PUBLIC_SUPABASE_URL、NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY：Supabase Auth（公開してよい鍵だけ）
 */
export const config = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
};

/** 本物の API につなぐ設定があるか。なければ、登録とログインは使えない（見本は使える） */
export const isConfigured = Boolean(config.apiUrl && config.supabaseUrl && config.supabaseKey);
