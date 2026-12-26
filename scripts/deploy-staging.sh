#!/usr/bin/env bash
# 試験用の環境に送り出す（docs/15_deploy.md §4）。開発者の Mac で使う。
# ふだんは、リポジトリの一番上の「公開する.command」をダブルクリックする（それがこのスクリプトを呼ぶ）。
#   bash scripts/deploy-staging.sh
# 先に `npx wrangler login` で Cloudflare にログインしておく。
# 試験用の環境の値は deploy/staging.local.env から入れる（scripts/deploy-helper.mjs の render）。
# DB の変更（マイグレーション）は、環境変数 STAGING_DB_URL があるときだけ当てる（公開する.command は Mac のキーチェーンから渡す）
# GitHub Actions（.github/workflows/deploy.yml、D-070）からも呼ぶ。そのときは CLOUDFLARE_API_TOKEN と CLOUDFLARE_ACCOUNT_ID で
# Cloudflare に入り、確認（型とテスト）はその前の仕事で済ませているので SKIP_CHECKS=1 で飛ばす
set -euo pipefail
cd "$(dirname "$0")/.."
# 道具（試すときは、環境変数で差し替えられる）
WRANGLER="${WRANGLER:-$PWD/node_modules/.bin/wrangler}"
supabase_cli() {
  if [ -n "${SUPABASE_BIN:-}" ]; then "$SUPABASE_BIN" "$@"; else npx --yes supabase@3.7.0 "$@"; fi
}

# GitHub の入力欄に貼ると、うしろに改行や空白が付くことがある。どの値にも空白は入らないので、取り除いてから使う
for name in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID STAGING_DB_URL ACCOUNT_SUBDOMAIN STAGING_PROJECT_REF \
  STAGING_PUBLISHABLE_KEY STAGING_IMAGES_KV_ID STAGING_HYPERDRIVE_ID TEAM_NAME STAGING_ACCESS_AUD; do
  value="${!name:-}"
  trimmed="${value//[[:space:]]/}"
  if [ "$value" != "$trimmed" ]; then
    # 秘密は、取り除いたあとの形でも記録に出ないように、GitHub に伏せてもらう
    case "$name" in
      CLOUDFLARE_* | STAGING_DB_URL) if [ "${GITHUB_ACTIONS:-}" = "true" ]; then echo "::add-mask::$trimmed"; fi ;;
    esac
    export "$name=$trimmed"
    echo "（$name に入っていた改行や空白を取り除きました）"
  fi
done

# 値を入れた設定ファイルの写しを作る（値が足りなければ、何もせずに止まる）
node scripts/deploy-helper.mjs render

set -a
# shellcheck disable=SC1091
source deploy/staging.rendered.env
set +a

if [ "${SKIP_CHECKS:-}" != "1" ]; then
  echo "== 確認（型とテスト） =="
  npm run typecheck
  npm test
fi

if [ -n "${STAGING_DB_URL:-}" ]; then
  # API より先に当てる（新しい API は新しい DB を前提にする）。2回目からは、新しいものだけが当たる
  echo "== DB の変更（マイグレーション） =="
  supabase_cli db push --yes --remote="$STAGING_DB_URL"
else
  echo "（STAGING_DB_URL が無いので、DB の変更は当てません）"
fi

echo "== API =="
(cd apps/api && "$WRANGLER" deploy -c wrangler.staging.rendered.jsonc --env staging)

echo "== 管理画面 =="
(cd apps/api && "$WRANGLER" deploy -c wrangler.admin.staging.rendered.jsonc --env staging)

echo "== 画面 =="
(cd apps/web && rm -rf .next out && npx next build && node ../../scripts/web-headers.mjs out && "$WRANGLER" deploy --env staging)

echo "== 動いているか =="
if curl -fsS --max-time 20 "$NEXT_PUBLIC_API_URL/health"; then
  echo
  echo "送り出しが終わりました"
else
  echo "API の /health が応答しません。Cloudflare の Workers のログを見てください（docs/14_operations.md §1.2）" >&2
  exit 1
fi
