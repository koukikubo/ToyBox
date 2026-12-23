#!/usr/bin/env bash
# ToyBox を試験用の環境に公開する（docs/15_deploy.md）。
# Mac の Finder で、このファイルをダブルクリックするだけ。ターミナルが開いて、順に進む。
#   1. main の最新を取ってくる
#   2. はじめてなら、試験用の環境を作る（scripts/setup-staging.sh。途中で聞かれたことに答える）
#   3. 型とテスト → DB の変更 → API → 管理画面 → 画面 の順に送り出し、動いているか確かめる
# 秘密（パスワード・鍵）は、Mac のキーチェーンと Cloudflare の秘密の設定にだけ置く。ファイルには書かない。

# Finder から開くと、ふだんのターミナルの設定（PATH）が読まれないので、よくある場所を足す
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi
export WRANGLER_SEND_METRICS=false
export SUPABASE_TELEMETRY_DISABLED=1

finish() {
  local rc=$?
  echo
  if [ $rc -eq 0 ]; then
    printf '\033[1;32m公開が終わりました。\033[0m\n'
  else
    printf '\033[1;31mとちゅうで止まりました。上に出ている理由を確かめてください。\033[0m\n'
    echo "（直したら、もう一度「公開する.command」をダブルクリックすれば、続きから進みます）"
  fi
  echo
  echo "Enter を押すと、この画面を閉じられます"
  IFS= read -r _
}
trap finish EXIT

set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=scripts/mac-lib.sh
source scripts/mac-lib.sh

printf '\033[1m==== ToyBox を試験用の環境に公開します ====\033[0m\n'

# ---- 道具 ----
command -v git >/dev/null || die "git がありません。ターミナルで「xcode-select --install」を実行して入れてください"
command -v node >/dev/null || die "Node.js がありません。https://nodejs.org/ から 22 の版を入れてください"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node.js が古いです（22 以上が要ります）。https://nodejs.org/ から入れ直してください"
command -v openssl >/dev/null || die "openssl がありません"
command -v security >/dev/null || die "この道具は Mac 専用です（キーチェーンを使います）"

# ---- 1. 最新を取ってくる ----
say "main の最新を取ってきます"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ]; then
  warn "今は main ではなく「${BRANCH}」です。取ってこずに、このまま公開します"
elif [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  warn "書きかけの変更があるので、取ってこずに、このまま公開します"
else
  git pull --ff-only --quiet || warn "最新を取ってこられませんでした。手元のまま公開します"
  ok "最新にしました（$(git log -1 --format='%h %s')）"
fi

say "道具を入れます（npm ci）"
npm ci --no-audit --no-fund --loglevel=error

# ---- 2. はじめての準備 ----
if node scripts/deploy-helper.mjs needs-setup; then
  bash scripts/setup-staging.sh
fi

# 管理画面のログイン（GitHub。D-068）。まだなら、管理画面はだれも入れないまま公開する
if node scripts/deploy-helper.mjs admin-pending; then
  say "管理画面のログイン（GitHub）の設定がまだです"
  echo "管理画面は、設定するまで、だれも入れない状態で公開します（あとで設定してかまいません）。" >&2
  if yes_no "いま設定しますか？（手順は docs/15_deploy.md §5）"; then
    ADMIN_ORIGIN="https://toy-admin-staging.$(node scripts/deploy-helper.mjs get ACCOUNT_SUBDOMAIN).workers.dev"
    cat >&2 <<EOF
ブラウザで GitHub の「OAuth アプリを作る」画面を開きます。次のとおりに入れて「Register application」を押してください：
  ・Application name：Toy or Toy admin staging
  ・Homepage URL：${ADMIN_ORIGIN}
  ・Authorization callback URL：${ADMIN_ORIGIN}/login/callback
  ・「Enable Device Flow」は付けない
EOF
    open_url "https://github.com/settings/applications/new"
    CLIENT_ID="$(ask "できたアプリの画面の Client ID" github)"
    node scripts/deploy-helper.mjs set "STAGING_GITHUB_CLIENT_ID=$CLIENT_ID"
    ok "Client ID を、deploy/staging.local.env に書きました"
  fi
fi

# ---- 3. 送り出す ----
# API の秘密が置かれているか（はじめての準備が途中で止まっていても、ここで足りないものを置く）
node scripts/deploy-helper.mjs render
ensure_api_secrets
if ! node scripts/deploy-helper.mjs admin-pending; then ensure_admin_secrets; fi
DB_URL="$(keychain_get)"
if [ -z "$DB_URL" ]; then DB_URL="$(ask_db_url)"; fi
STAGING_DB_URL="$DB_URL" bash scripts/deploy-staging.sh

SUB="$(node scripts/deploy-helper.mjs get ACCOUNT_SUBDOMAIN)"
WEB_URL="https://toy-web-staging.$SUB.workers.dev"
API_URL="https://toy-api-staging.$SUB.workers.dev"
ADMIN_URL="https://toy-admin-staging.$SUB.workers.dev"
echo
echo "  画面    ：$WEB_URL"
echo "  API     ：$API_URL"
echo "  管理画面：$ADMIN_URL"
open_url "$WEB_URL" >/dev/null 2>&1
osascript -e 'display notification "試験用の環境に公開しました" with title "ToyBox"' >/dev/null 2>&1 || true
