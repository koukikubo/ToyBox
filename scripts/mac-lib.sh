# 公開する.command と scripts/setup-staging.sh で使う道具（Mac の bash 3.2 でも動く書き方にする）
# shellcheck shell=bash

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# 道具（試すときは、環境変数で差し替えられる）
WRANGLER="${WRANGLER:-$ROOT/node_modules/.bin/wrangler}"
# Supabase の道具（版を決めて使う。docs/15_deploy.md §2）
supabase_cli() {
  if [ -n "${SUPABASE_BIN:-}" ]; then "$SUPABASE_BIN" "$@"; else npx --yes supabase@3.7.0 "$@"; fi
}
# Mac のキーチェーンに置く名前（DB の接続文字列。パスワードを含むので、ファイルには書かない）
KEYCHAIN_SERVICE="toybox-staging-db-url"

# 写真の置き場（Workers KV）の名前（D-067）
IMAGES_KV_TITLE="toy-images-staging"
# その ID を出す（なければ空）。一覧は JSON で返る
images_kv_id() {
  local list
  list="$(cd "${TMPDIR:-/tmp}" && WRANGLER_HIDE_BANNER=true "$WRANGLER" kv namespace list)" || return 1
  printf '%s' "$list" | TITLE="$IMAGES_KV_TITLE" node -e '
    const t = require("fs").readFileSync(0, "utf8");
    const all = JSON.parse(t.slice(t.indexOf("[")));
    console.log(all.find((n) => n.title === process.env.TITLE)?.id ?? "");'
}

say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*" >&2; }
ok() { printf '\033[1;32m✔ %s\033[0m\n' "$*" >&2; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*" >&2; }
die() {
  printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2
  exit 1
}

# 入力を受け取る（$1：聞くこと、$2：形の種類。deploy-helper.mjs の check）。形が違えば聞き直す
ask() {
  local answer
  while true; do
    printf '%s\n> ' "$1" >&2
    IFS= read -r answer
    answer="$(printf '%s' "$answer" | tr -d '[:space:]')"
    if [ -z "${2:-}" ] || node "$ROOT/scripts/deploy-helper.mjs" check "$2" "$answer"; then
      printf '%s' "$answer"
      return
    fi
  done
}

# 画面に出さずに受け取る（パスワード・秘密の鍵）
ask_secret() {
  local answer
  while true; do
    printf '%s（入れた文字は画面に出ません）\n> ' "$1" >&2
    IFS= read -rs answer
    printf '\n' >&2
    if [ -z "${2:-}" ]; then
      [ -n "$answer" ] && { printf '%s' "$answer"; return; }
    elif node "$ROOT/scripts/deploy-helper.mjs" check "$2" "$answer"; then
      printf '%s' "$answer"
      return
    fi
  done
}

pause() {
  printf '\n%s\n' "${1:-終わったら Enter を押してください}" >&2
  IFS= read -r _
}

yes_no() {
  local a
  printf '%s [y/N]\n> ' "$1" >&2
  IFS= read -r a
  [ "$a" = "y" ] || [ "$a" = "Y" ]
}

open_url() {
  if command -v open >/dev/null 2>&1; then open "$1" >/dev/null 2>&1 || true; fi
  printf '  %s\n' "$1" >&2
}

keychain_get() {
  security find-generic-password -a "${USER:-$(id -un)}" -s "$KEYCHAIN_SERVICE" -w 2>/dev/null || true
}

keychain_set() {
  security add-generic-password -U -a "${USER:-$(id -un)}" -s "$KEYCHAIN_SERVICE" -l "ToyBox 試験用の DB" -w "$1" >/dev/null
}

# DB の接続文字列を聞いて、キーチェーンに置く（Supabase の Session pooler）
ask_db_url() {
  local pooler password url
  say "Supabase の DB への接続文字列を入れます"
  echo "Supabase のプロジェクトの画面の上の「Connect」→「Session pooler」の文字列をコピーして貼り付けてください" >&2
  echo "（postgresql://postgres.○○:[YOUR-PASSWORD]@○○.pooler.supabase.com:5432/postgres の形）" >&2
  while true; do
    printf '> ' >&2
    IFS= read -r pooler
    if node "$ROOT/scripts/deploy-helper.mjs" pooler-host "$pooler" >/dev/null; then break; fi
  done
  while true; do
    password="$(ask_secret "DB のパスワード（プロジェクトを作ったときのもの）")"
    url="$(DB_PASSWORD="$password" node "$ROOT/scripts/deploy-helper.mjs" db-url "$pooler")"
    # 間違ったパスワードを置くと、次から聞かれずに止まり続けるので、つながることを確かめてから置く
    if (cd "$ROOT" && supabase_cli db query --read-only --remote="$url" "select 1" >/dev/null); then break; fi
    warn "DB につながりませんでした。パスワードを確かめて、もう一度入れてください（忘れたら、Supabase の Database → Settings の「Reset database password」で作り直せます）"
  done
  keychain_set "$url"
  ok "Mac のキーチェーンに置きました（名前：${KEYCHAIN_SERVICE}）"
  printf '%s' "$url"
}

# DB の変更（マイグレーション）を当てる。2回目からは新しいものだけ
db_push() {
  (cd "$ROOT" && supabase_cli db push --yes --remote="$1")
}

# SQL を流す。秘密を含みうるので、本人だけが読めるファイルにして、終わったら消す
db_sql() {
  local dir rc
  dir="$(mktemp -d)"
  (umask 077 && printf '%s\n' "$2" >"$dir/q.sql")
  rc=0
  (cd "$ROOT" && supabase_cli db query --yes --remote="$1" -f "$dir/q.sql" >/dev/null) || rc=$?
  rm -rf "$dir"
  return $rc
}

# API の秘密（SUPABASE_SECRET_KEY、PARENT_MODE_SECRET）が Cloudflare に置かれているか確かめ、無ければ置く。
# はじめての準備が途中で止まったときのため、公開のたびに確かめる（呼ぶ前に deploy-helper.mjs の render を済ませる）
ensure_api_secrets() {
  local config="wrangler.staging.rendered.jsonc" secrets secret_key
  if ! secrets="$(cd "$ROOT/apps/api" && "$WRANGLER" secret list -c "$config" --env staging --format json 2>/dev/null)"; then
    # 秘密を置くには、API が一度送り出されている必要がある
    (cd "$ROOT/apps/api" && "$WRANGLER" deploy -c "$config" --env staging >/dev/null)
    secrets="$(cd "$ROOT/apps/api" && "$WRANGLER" secret list -c "$config" --env staging --format json)"
  fi
  if ! printf '%s' "$secrets" | grep -q '"SUPABASE_SECRET_KEY"'; then
    echo "Supabase の「Project Settings」→「API Keys」の Secret keys を開いてください。" >&2
    secret_key="$(ask_secret "sb_secret_ で始まる鍵を貼り付けてください" secret)"
    printf '%s' "$secret_key" | (cd "$ROOT/apps/api" && "$WRANGLER" secret put SUPABASE_SECRET_KEY -c "$config" --env staging >/dev/null)
    secret_key=""
    ok "SUPABASE_SECRET_KEY を置きました"
  fi
  if ! printf '%s' "$secrets" | grep -q '"PARENT_MODE_SECRET"'; then
    # 控えは要らない（替えると、保護者モードの PIN の入れ直しが要るだけ）
    openssl rand -base64 48 | tr -d '\n' | (cd "$ROOT/apps/api" && "$WRANGLER" secret put PARENT_MODE_SECRET -c "$config" --env staging >/dev/null)
    ok "PARENT_MODE_SECRET を作って置きました"
  fi
}

# 管理画面のログインの秘密（GITHUB_CLIENT_SECRET、ADMIN_SESSION_SECRET。D-068）が無ければ置く。
# GitHub の Client ID を入れて render を済ませてから呼ぶ
ensure_admin_secrets() {
  local config="wrangler.admin.staging.rendered.jsonc" secrets github_secret
  if ! secrets="$(cd "$ROOT/apps/api" && "$WRANGLER" secret list -c "$config" --env staging --format json 2>/dev/null)"; then
    (cd "$ROOT/apps/api" && "$WRANGLER" deploy -c "$config" --env staging >/dev/null)
    secrets="$(cd "$ROOT/apps/api" && "$WRANGLER" secret list -c "$config" --env staging --format json)"
  fi
  if ! printf '%s' "$secrets" | grep -q '"GITHUB_CLIENT_SECRET"'; then
    echo "GitHub の OAuth アプリの画面で「Generate a new client secret」を押し、出てきた値をコピーしてください（1回しか出ません）。" >&2
    github_secret="$(ask_secret "Client secret を貼り付けてください" github-secret)"
    printf '%s' "$github_secret" | (cd "$ROOT/apps/api" && "$WRANGLER" secret put GITHUB_CLIENT_SECRET -c "$config" --env staging >/dev/null)
    github_secret=""
    ok "GITHUB_CLIENT_SECRET を置きました"
  fi
  if ! printf '%s' "$secrets" | grep -q '"ADMIN_SESSION_SECRET"'; then
    # 控えは要らない（替えると、管理画面にログインし直すだけ）
    openssl rand -base64 48 | tr -d '\n' | (cd "$ROOT/apps/api" && "$WRANGLER" secret put ADMIN_SESSION_SECRET -c "$config" --env staging >/dev/null)
    ok "ADMIN_SESSION_SECRET を作って置きました"
  fi
}
