#!/usr/bin/env bash
# 試験用の環境に送り出す（docs/15_deploy.md §4）。開発者の Mac で、リポジトリの一番上から実行する。
#   bash scripts/deploy-staging.sh
# 先に `npx wrangler login` で Cloudflare にログインしておく。DB の変更（マイグレーション）は、このスクリプトでは当てない（§3）
set -euo pipefail
cd "$(dirname "$0")/.."

# 置き換え忘れを止める
# （行の頭が // や # の説明の行は見ない）
if grep -nE '^[[:space:]]*[^/#[:space:]].*REPLACE_' deploy/staging.env apps/api/wrangler.jsonc apps/api/wrangler.admin.jsonc; then
  echo "上の REPLACE_… を、Cloudflare と Supabase の値に置き換えてから、もう一度実行してください" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source deploy/staging.env
set +a

echo "== 確認（型とテスト） =="
npm run typecheck
npm test

echo "== API =="
(cd apps/api && npx wrangler deploy --env staging)

echo "== 管理画面 =="
(cd apps/api && npx wrangler deploy -c wrangler.admin.jsonc --env staging)

echo "== 画面 =="
(cd apps/web && rm -rf .next out && npx next build && node ../../scripts/web-headers.mjs out && npx wrangler deploy --env staging)

echo "== 動いているか =="
if curl -fsS --max-time 20 "$NEXT_PUBLIC_API_URL/health"; then
  echo
  echo "送り出しが終わりました"
else
  echo "API の /health が応答しません。Cloudflare の Workers のログを見てください（docs/14_operations.md §1.2）" >&2
  exit 1
fi
