// 公開の手伝い（docs/15_deploy.md）。公開する.command と scripts/ の公開のスクリプトから呼ぶ。
//
// 試験用の環境の値（アドレスの名前、Supabase のプロジェクトの ID など。秘密ではない）は、
// Mac の deploy/staging.local.env にだけ置く（git には入れない。.gitignore）。
// GitHub Actions で公開するときは、同じ名前の環境変数（GitHub の環境 staging の Variables）から受け取る（D-070）。
// リポジトリの設定ファイルは REPLACE_… のまま変えず、公開のたびに、値を入れた写しを作って使う（render）。
// こうすると、git pull で手元の書き換えとぶつからない。
//
// 秘密は引数に取らない（ほかのプログラムから見えるため）。必要なものは環境変数で受け取る。
//
//   node scripts/deploy-helper.mjs check KIND VALUE   値の形を確かめる（だめなら理由を出して 1 で終わる）
//   node scripts/deploy-helper.mjs pooler-host POOLER  Session pooler の文字列か確かめ、ホスト名を出す
//   node scripts/deploy-helper.mjs db-url POOLER       DB_PASSWORD を入れた接続文字列を出す
//   node scripts/deploy-helper.mjs set NAME=VALUE ...  deploy/staging.local.env に値を書く
//   node scripts/deploy-helper.mjs get NAME            deploy/staging.local.env の値を出す（なければ空）
//   node scripts/deploy-helper.mjs needs-setup         はじめての準備が要れば 0、要らなければ 1
//   node scripts/deploy-helper.mjs access-pending      管理画面の守り（Access）が未設定なら 0、設定済みなら 1
//   node scripts/deploy-helper.mjs render              値を入れた設定ファイルの写しを作る（足りなければ 1）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL = join(root, "deploy/staging.local.env");

/** 元の設定ファイル → 値を入れた写し（写しは .gitignore。wrangler の main の場所がずれないよう、同じフォルダに作る） */
export const RENDERED = [
  ["deploy/staging.env", "deploy/staging.rendered.env"],
  ["apps/api/wrangler.jsonc", "apps/api/wrangler.staging.rendered.jsonc"],
  ["apps/api/wrangler.admin.jsonc", "apps/api/wrangler.admin.staging.rendered.jsonc"],
];

// 値は、決まった文字だけにする（JSON や .env の書き方を壊さないため）
const PATTERNS = {
  subdomain: [/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, "英小文字・数字・- だけで書いてください（.workers.dev の前の部分）"],
  ref: [/^[a-z0-9]{15,40}$/, "プロジェクトの ID（https://○○○.supabase.co の ○○○ の部分）を入れてください"],
  publishable: [/^sb_publishable_[A-Za-z0-9_-]{10,}$/, "sb_publishable_ で始まる鍵を入れてください"],
  secret: [/^sb_secret_[A-Za-z0-9_-]{10,}$/, "sb_secret_ で始まる鍵を入れてください"],
  kv: [/^[0-9a-f]{32}$/, "32文字の ID（0〜9 と a〜f）ではありません"],
  hyperdrive: [/^[0-9a-f]{32}$/, "32文字の ID（0〜9 と a〜f）ではありません"],
  team: [/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, "チーム名（○○○.cloudflareaccess.com の ○○○）を入れてください"],
  aud: [/^[A-Za-z0-9]{20,128}$/, "AUD タグ（英数字の長い文字列）を入れてください"],
  email: [/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/, "メールアドレスの形ではありません"],
  account: [/^[0-9a-f]{32}$/, "アカウント ID（32文字の 0〜9 と a〜f）ではありません"],
  cftoken: [/^[A-Za-z0-9_-]{30,}$/, "Cloudflare の API トークンの形ではありません。作ったときに一度だけ出る文字列を貼り付けてください"],
};

/** 値の名前と形。設定ファイルの REPLACE_<名前> に入る */
const NAMES = {
  ACCOUNT_SUBDOMAIN: "subdomain",
  STAGING_PROJECT_REF: "ref",
  STAGING_PUBLISHABLE_KEY: "publishable",
  STAGING_IMAGES_KV_ID: "kv",
  STAGING_HYPERDRIVE_ID: "hyperdrive",
  TEAM_NAME: "team",
  STAGING_ACCESS_AUD: "aud",
};
/** はじめての準備で決まるもの（管理画面の守りは、あとからでよい） */
const REQUIRED = ["ACCOUNT_SUBDOMAIN", "STAGING_PROJECT_REF", "STAGING_PUBLISHABLE_KEY", "STAGING_IMAGES_KV_ID", "STAGING_HYPERDRIVE_ID"];
/** 管理画面の守りが未設定の間に入れておく値。本物の Access のトークンは、これでは通らないので、だれも入れない */
const LOCKED = { TEAM_NAME: "not-configured", STAGING_ACCESS_AUD: "notconfigurednotconfigured" };

function fail(message) {
  console.error(message);
  process.exit(1);
}

function check(kind, value) {
  const p = PATTERNS[kind];
  if (!p) fail(`知らない種類です：${kind}`);
  if (!p[0].test(value ?? "")) fail(p[1]);
}

function readLocal() {
  const values = {};
  if (!existsSync(LOCAL)) return values;
  for (const line of readFileSync(LOCAL, "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m && NAMES[m[1]] && PATTERNS[NAMES[m[1]]][0].test(m[2])) values[m[1]] = m[2];
  }
  return values;
}

/** 同じ名前の環境変数（GitHub Actions）。形が違えば、黙って使わずに止める */
function readEnv() {
  const values = {};
  for (const [name, kind] of Object.entries(NAMES)) {
    const v = process.env[name];
    if (!v) continue;
    if (!PATTERNS[kind][0].test(v)) fail(`環境変数 ${name} の形が違います：${PATTERNS[kind][1]}`);
    values[name] = v;
  }
  return values;
}

function writeLocal(values) {
  const lines = [
    "# 試験用の環境の値（秘密ではない）。公開する.command が書く。git には入れない（.gitignore）",
    "# 消しても、次の公開のときに聞かれるだけ。ただし Hyperdrive の ID は、Cloudflare の画面で確かめて入れ直す",
    ...Object.keys(NAMES)
      .filter((k) => values[k])
      .map((k) => `${k}=${values[k]}`),
  ];
  writeFileSync(LOCAL, `${lines.join("\n")}\n`);
}

/** Supabase の Session pooler の文字列か確かめる */
function pooler(text) {
  let url;
  try {
    url = new URL((text ?? "").trim());
  } catch {
    fail("接続文字列の形ではありません。Supabase の Connect → Session pooler の文字列を、そのまま貼り付けてください");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol) || !url.hostname.endsWith(".pooler.supabase.com")) {
    fail("Session pooler の文字列ではありません（ホストが ○○.pooler.supabase.com のもの）");
  }
  return url;
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "check":
    check(args[0], args[1]);
    break;
  case "pooler-host":
    console.log(pooler(args[0]).hostname);
    break;
  case "db-url": {
    const url = pooler(args[0]);
    const password = process.env.DB_PASSWORD;
    if (!password) fail("DB のパスワードがありません");
    url.password = encodeURIComponent(password);
    console.log(url.toString());
    break;
  }
  case "set": {
    const values = readLocal();
    for (const a of args) {
      const i = a.indexOf("=");
      const name = a.slice(0, i);
      const value = a.slice(i + 1);
      if (!NAMES[name]) fail(`知らない名前です：${name}`);
      check(NAMES[name], value);
      values[name] = value;
    }
    writeLocal(values);
    break;
  }
  case "get":
    console.log(readLocal()[args[0]] ?? "");
    break;
  case "needs-setup": {
    const values = readLocal();
    process.exit(REQUIRED.every((k) => values[k]) ? 1 : 0);
    break;
  }
  case "access-pending": {
    const values = readLocal();
    process.exit(values.TEAM_NAME && values.STAGING_ACCESS_AUD ? 1 : 0);
    break;
  }
  case "render": {
    const values = { ...LOCKED, ...readLocal(), ...readEnv() };
    const missing = REQUIRED.filter((k) => !values[k]);
    if (missing.length) fail(`値が足りません：${missing.join("、")}（Mac では公開する.command から、GitHub では環境 staging の Variables に入れてください）`);
    for (const [from, to] of RENDERED) {
      let text = readFileSync(join(root, from), "utf8");
      for (const [k, v] of Object.entries(values)) text = text.replaceAll(`REPLACE_${k}`, v);
      // 行の頭が // や # の説明の行は見ない
      const left = text.split("\n").filter((line) => /^\s*[^/#\s].*REPLACE_/.test(line));
      if (left.length) fail(`${from} に、値の入っていない REPLACE_ が残っています：\n${left.join("\n")}`);
      writeFileSync(join(root, to), `${from.endsWith(".env") ? "#" : "//"} ${from} から作った写し（deploy-helper.mjs の render）。手で直さない\n${text}`);
    }
    break;
  }
  default:
    fail("使い方は、このファイルの先頭を見てください");
}
