#!/usr/bin/env bash
# 自動の公開（GitHub Actions）の準備（D-070、docs/15_deploy.md §7）。Mac で、はじめに1回だけダブルクリックする。
#   1. GitHub に環境 staging（試験用）と production（本番。承認が要る）を作り、どちらも main からだけ使えるようにする
#   2. 試験用の値（deploy/staging.local.env）を、環境 staging の Variables に入れる
#   3. 秘密（Cloudflare の API トークン・アカウント ID、DB の接続文字列）を、環境 staging の Secrets に入れる
# 秘密は画面に出さず、ファイルにも書かない（キーチェーンと、聞いた答えから、そのまま GitHub に渡す）。
# 先に「公開する.command」で試験用の環境を作ってあること（その値を使う）。GitHub の道具 gh を使う。

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi
export WRANGLER_SEND_METRICS=false

finish() {
  local rc=$?
  echo
  if [ $rc -eq 0 ]; then
    printf '\033[1;32m準備が終わりました。これから main に入ったものは、自動で試験用の環境に公開されます。\033[0m\n'
  else
    printf '\033[1;31mとちゅうで止まりました。上に出ている理由を確かめてください。\033[0m\n'
    echo "（直したら、もう一度ダブルクリックすれば、はじめからやり直せます。同じものは上書きされます）"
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

printf '\033[1m==== 自動の公開（GitHub Actions）の準備 ====\033[0m\n'

# ---- 道具 ----
command -v gh >/dev/null 2>&1 || die "GitHub の道具 gh がありません。ターミナルで「brew install gh」を実行してから、もう一度ダブルクリックしてください"
command -v node >/dev/null 2>&1 || die "Node.js がありません。先に「公開する.command」の準備をしてください"
if ! gh auth status >/dev/null 2>&1; then
  say "GitHub にログインします（ブラウザが開きます）"
  gh auth login --web --git-protocol https
fi
REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
ok "リポジトリ：$REPO"

node scripts/deploy-helper.mjs needs-setup && die "試験用の環境の値がまだありません。先に「公開する.command」で試験用の環境を作ってください"

# ---- 1. 環境（main からだけ使える） ----
say "GitHub に環境 staging と production を作ります"
ME_ID="$(gh api user --jq .id)"
make_env() {
  # $1：名前、$2：承認が要るなら yes
  if [ "$2" = "yes" ]; then
    # 本番は、あなた（いま gh でログインしている人）の承認のあとに動く。1人で使うので、自分の承認を認める
    printf '{"reviewers":[{"type":"User","id":%s}],"prevent_self_review":false,"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' "$ME_ID" |
      gh api -X PUT "repos/$REPO/environments/$1" --input - >/dev/null
  else
    printf '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' |
      gh api -X PUT "repos/$REPO/environments/$1" --input - >/dev/null
  fi
  # main だけを許す（すでにあれば、そのまま）
  if ! gh api "repos/$REPO/environments/$1/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main; then
    gh api -X POST "repos/$REPO/environments/$1/deployment-branch-policies" -f name=main -f type=branch >/dev/null
  fi
  ok "環境 $1（main からだけ）"
}
make_env staging no
make_env production yes

# ---- 2. 秘密ではない値 ----
say "試験用の値を、環境 staging の Variables に入れます"
for name in ACCOUNT_SUBDOMAIN STAGING_PROJECT_REF STAGING_PUBLISHABLE_KEY STAGING_IMAGES_KV_ID STAGING_HYPERDRIVE_ID TEAM_NAME STAGING_ACCESS_AUD; do
  value="$(node scripts/deploy-helper.mjs get "$name")"
  if [ -n "$value" ]; then
    gh variable set "$name" --env staging --repo "$REPO" --body "$value" >/dev/null
    ok "$name"
  else
    warn "$name はまだ無いので飛ばします（管理画面の守りの値は、あとからでよい）"
  fi
done

# ---- 3. 秘密 ----
say "秘密を、環境 staging の Secrets に入れます（画面には出しません）"
DB_URL="$(keychain_get)"
[ -n "$DB_URL" ] || die "キーチェーンに DB の接続文字列がありません。先に「公開する.command」で一度公開してください"
printf '%s' "$DB_URL" | gh secret set STAGING_DB_URL --env staging --repo "$REPO" >/dev/null
unset DB_URL
ok "STAGING_DB_URL（キーチェーンから）"

ACCOUNT_ID="$(ask "Cloudflare のアカウント ID を入れてください（Cloudflare の画面の右側、または Workers & Pages の右に出る 32文字）" account)"
printf '%s' "$ACCOUNT_ID" | gh secret set CLOUDFLARE_ACCOUNT_ID --env staging --repo "$REPO" >/dev/null
ok "CLOUDFLARE_ACCOUNT_ID"

say "Cloudflare の API トークンを作ります（ブラウザが開きます）"
echo "  「Create Token」→ テンプレートの「Edit Cloudflare Workers」→ Account Resources をこのアカウントに、" >&2
echo "  Zone Resources は「All zones」のままでよい → 「Continue to summary」→「Create Token」" >&2
echo "  出てきたトークンは一度しか表示されません。下にそのまま貼り付けてください（チャットには貼らないでください）" >&2
open_url "https://dash.cloudflare.com/profile/api-tokens"
TOKEN="$(ask_secret "Cloudflare の API トークン" cftoken)"
printf '%s' "$TOKEN" | gh secret set CLOUDFLARE_API_TOKEN --env staging --repo "$REPO" >/dev/null
unset TOKEN
ok "CLOUDFLARE_API_TOKEN"

say "いまの main で、自動の公開を1回動かします"
gh workflow run deploy.yml --repo "$REPO" --ref main
open_url "https://github.com/$REPO/actions/workflows/deploy.yml"
