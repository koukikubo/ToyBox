// 画面（静的出力）に付ける応答ヘッダーを、out/_headers に書き出す（D-043 の XSS 対策、D-061）。
// Cloudflare の Workers の静的アセットは、出力の中の _headers を読んで、ヘッダーを付ける。
// つなぎ先（API・Supabase）は環境ごとに違うので、ビルドのときの環境変数から作る。
//   使い方：NEXT_PUBLIC_API_URL=… NEXT_PUBLIC_SUPABASE_URL=… node scripts/web-headers.mjs apps/web/out
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const outDir = process.argv[2];
const origin = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} がありません`);
  return new URL(value).origin;
};
if (!outDir) throw new Error("出力のフォルダを指定してください");
const api = origin("NEXT_PUBLIC_API_URL");
const supabase = origin("NEXT_PUBLIC_SUPABASE_URL");

const csp = [
  "default-src 'self'",
  // Next.js の静的出力は、ページの中にスクリプトを直接書くため 'unsafe-inline' が要る（静的出力では nonce を使えない）。
  // 外のスクリプトは読み込ませない
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  // 写真は API から配る（D-051）。送る前の写真の下見は blob:
  `img-src 'self' data: blob: ${api}`,
  "font-src 'self'",
  `connect-src 'self' ${api} ${supabase}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=(), microphone=(), payment=()
`;
writeFileSync(join(outDir, "_headers"), headers);
console.log(`${join(outDir, "_headers")} を書きました`);
