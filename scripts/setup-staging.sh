#!/usr/bin/env bash
# 試験用の環境を、はじめて作る（docs/15_deploy.md §1〜§3）。公開する.command が、必要なときに呼ぶ。
# 途中で止まっても、もう一度実行すれば、終わっていないところから続ける。
#
# 秘密の扱い（D-061）：
# - DB の接続文字列（パスワード入り）は、Mac のキーチェーンにだけ置く
# - Supabase の secret key と保護者モードの秘密の値は、Cloudflare の秘密の設定にだけ送る（どこにも残さない）
# - API 用の DB のロール（toy_api）のパスワードは、ここで作って DB と Hyperdrive に入れるだけ（控えは要らない）
set -euo pipefail
# shellcheck source=scripts/mac-lib.sh
source "$(dirname "$0")/mac-lib.sh"
cd "$ROOT"

say "試験用の環境を作ります（はじめての1回だけ。20〜30分）"
echo "途中で止まっても、もう一度「公開する」を押せば、続きから始まります。" >&2

# ---- 1. Cloudflare にログイン ----
say "1/8 Cloudflare にログイン"
if "$WRANGLER" whoami 2>/dev/null | grep -q "You are logged in"; then
  ok "ログイン済みです"
else
  echo "ブラウザが開くので、Cloudflare にログインして「Allow」を押してください" >&2
  "$WRANGLER" login
fi

# ---- 2. workers.dev のサブドメイン ----
SUBDOMAIN="$(node scripts/deploy-helper.mjs get ACCOUNT_SUBDOMAIN)"
if [ -z "$SUBDOMAIN" ]; then
  say "2/8 アドレスの名前（workers.dev のサブドメイン）"
  echo "Cloudflare の画面で「Workers & Pages」を開くと、右側に「○○○.workers.dev」と出ています。" >&2
  echo "まだ無ければ、そこで決めてください（あとで変えると、アドレスとパスキーが変わるので、変えない前提で）。" >&2
  open_url "https://dash.cloudflare.com/"
  SUBDOMAIN="$(ask "○○○.workers.dev の ○○○ の部分を入れてください" subdomain)"
  node scripts/deploy-helper.mjs set "ACCOUNT_SUBDOMAIN=$SUBDOMAIN"
  ok "アドレスの名前を deploy/staging.local.env に書きました"
else
  ok "2/8 アドレスの名前は決まっています（$SUBDOMAIN）"
fi
WEB_HOST="toy-web-staging.$SUBDOMAIN.workers.dev"

# ---- 3. Supabase のプロジェクト ----
REF="$(node scripts/deploy-helper.mjs get STAGING_PROJECT_REF)"
if [ -z "$REF" ] || [ -z "$(node scripts/deploy-helper.mjs get STAGING_PUBLISHABLE_KEY)" ]; then
  say "3/8 Supabase の試験用のプロジェクト"
  cat >&2 <<EOF
ブラウザで Supabase を開きます。次のとおりにプロジェクトを作ってください：
  ・「New project」
  ・名前：toy-staging
  ・地域（Region）：Northeast Asia (Tokyo)
  ・DB のパスワード：「Generate a password」で作り、Mac のパスワードのアプリに控える（あとで1回使います）
できあがるまで1〜2分かかります。
EOF
  open_url "https://supabase.com/dashboard/projects"
  pause "プロジェクトができたら Enter を押してください"
  REF="$(ask "プロジェクトの ID（ブラウザのアドレスの /project/○○○ の部分）" ref)"
  echo "左の「Project Settings」→「API Keys」を開いてください。" >&2
  PUBLISHABLE="$(ask "sb_publishable_ で始まる鍵（公開してよい鍵）を貼り付けてください" publishable)"
  node scripts/deploy-helper.mjs set "STAGING_PROJECT_REF=$REF" "STAGING_PUBLISHABLE_KEY=$PUBLISHABLE"
  ok "プロジェクトの ID と公開してよい鍵を、deploy/staging.local.env に書きました"
fi

say "4/8 Supabase の設定（ブラウザで行います）"
cat >&2 <<EOF
Supabase のプロジェクト（$REF）の画面で、次の4つを設定してください。すでにしてあれば、そのまま Enter。

  ① Authentication → Sign In / Providers
       「Allow new users to sign up」を【切る】
  ② Authentication → URL Configuration
       Site URL：https://$WEB_HOST
  ③ Authentication → Passkeys（ベータ）を【有効】にして
       Relying Party ID：$WEB_HOST
       Allowed origins ：https://$WEB_HOST
       （この2つは、あとで変えると、登録したパスキーがすべて使えなくなります）
  ④ Project Settings → Data API
       Exposed schemas に「app」を【入れない】（最初の「public」だけのまま）
EOF
open_url "https://supabase.com/dashboard/project/$REF/auth/providers"
pause

# ---- 5. DB を作る（マイグレーション） ----
say "5/8 DB を作ります（マイグレーション）"
DB_URL="$(keychain_get)"
if [ -z "$DB_URL" ]; then DB_URL="$(ask_db_url)"; fi
db_push "$DB_URL"
ok "DB の変更を当てました"

# 試験用の地域と、管理画面に入れる人
REGION_SQL="insert into app.regions (name) values ('試験の地域') on conflict (name) do nothing;"
db_sql "$DB_URL" "$REGION_SQL"
echo >&2
echo "管理画面に入れる人のメールアドレスを入れます（あとで管理画面に GitHub でログインするときのもの）。" >&2
echo "このアドレスは、DB にだけ入ります（ファイルには書きません）。" >&2
ADMIN_EMAIL="$(ask "メールアドレス" email)"
db_sql "$DB_URL" "insert into app.admins (email) values ('$ADMIN_EMAIL') on conflict ((lower(email))) do nothing;"
ok "試験の地域と、管理画面に入れる人を入れました"

# ---- 6. 写真の置き場（R2） ----
say "6/8 写真の置き場（R2）"
if "$WRANGLER" r2 bucket list 2>/dev/null | grep -q "toy-images-staging"; then
  ok "toy-images-staging はあります"
else
  echo "R2 を使うのがはじめてなら、Cloudflare の画面で R2 を有効にする必要があります（カードの登録を求められることがあります。無料の範囲なら請求はありません）。" >&2
  until "$WRANGLER" r2 bucket create toy-images-staging; do
    open_url "https://dash.cloudflare.com/?to=/:account/r2/overview"
    pause "R2 を有効にしたら Enter を押してください（もう一度作ります）"
  done
  ok "toy-images-staging を作りました（公開のアクセスは有効にしません。写真は API から配ります）"
fi

# ---- 7. DB のつなぎ口（Hyperdrive） ----
if [ -z "$(node scripts/deploy-helper.mjs get STAGING_HYPERDRIVE_ID)" ]; then
  say "7/8 DB のつなぎ口（Hyperdrive）"
  # API 用のロールのパスワードを作る（英数字だけ。URL で困らないように）
  API_PW="$(openssl rand -hex 32)"
  db_sql "$DB_URL" "alter role toy_api with login password '$API_PW';"
  ok "API 用のロール（toy_api）にパスワードを付けました"
  POOLER_HOST="$(DB_URL="$DB_URL" node -e 'console.log(new URL(process.env.DB_URL).hostname)')"
  # 設定ファイルの無い場所で作る（wrangler が設定ファイルを書き換えようとして、質問してくるのを避ける）
  TMP="$(mktemp -d)"
  HD_OUT="$TMP/out.txt"
  # 最初の設定のままだと、読み取りの結果を60秒ためて使い回す。保存した直後に古い内容が見えるので、ためない（D-041）
  if (cd "$TMP" && "$WRANGLER" hyperdrive create toy-staging --caching-disabled \
    --connection-string="postgresql://toy_api:$API_PW@db.$REF.supabase.co:5432/postgres") >"$HD_OUT" 2>&1; then
    ok "Direct connection でつなぎました"
  else
    # Supabase の無料プランの Direct connection は IPv6 だけのため、つながらないことがある（10 F-06）
    warn "Direct connection でつながらなかったので、Session pooler でつなぎます"
    if ! (cd "$TMP" && "$WRANGLER" hyperdrive create toy-staging --caching-disabled \
      --connection-string="postgresql://toy_api.$REF:$API_PW@$POOLER_HOST:5432/postgres") >"$HD_OUT" 2>&1; then
      sed -E 's#://[^@]*@#://（隠しました）@#g' "$HD_OUT" >&2
      rm -rf "$TMP"
      die "Hyperdrive を作れませんでした。同じ名前（toy-staging）が残っていれば、Cloudflare の画面の Hyperdrive で消してから、もう一度「公開する」を押してください（または、その ID を deploy/staging.local.env の STAGING_HYPERDRIVE_ID= に書く。そのときは DB のロール toy_api のパスワードも合わせる必要があるので、消して作り直すほうが簡単）"
    fi
  fi
  # 「Created new Hyperdrive … config: <ID>」の行から読む（ほかの32文字の値、たとえばアカウントの ID と取りちがえない）
  HD_ID="$(grep -oE 'config: [0-9a-f]{32}' "$HD_OUT" | grep -oE '[0-9a-f]{32}' | tail -1 || true)"
  rm -rf "$TMP"
  [ -n "$HD_ID" ] || die "Hyperdrive の ID を読み取れませんでした。Cloudflare の画面の Hyperdrive で toy-staging の ID を確かめてください"
  node scripts/deploy-helper.mjs set "STAGING_HYPERDRIVE_ID=$HD_ID"
  ok "Hyperdrive の ID を deploy/staging.local.env に書きました"
else
  ok "7/8 Hyperdrive は作ってあります"
fi

# ---- 8. API の秘密 ----
say "8/8 API の秘密を Cloudflare に置きます"
# 値を入れた設定ファイルの写しを作る（管理画面の守り（Access）は、あとで設定する。それまでは、管理画面はだれも入れない）
node scripts/deploy-helper.mjs render
API_CONFIG="wrangler.staging.rendered.jsonc"
# 秘密を置くには、API が一度送り出されている必要がある
(cd apps/api && "$WRANGLER" deploy -c "$API_CONFIG" --env staging >/dev/null)
SECRETS="$(cd apps/api && "$WRANGLER" secret list -c "$API_CONFIG" --env staging --format json 2>/dev/null || echo "[]")"
if ! printf '%s' "$SECRETS" | grep -q '"SUPABASE_SECRET_KEY"'; then
  echo "Supabase の「Project Settings」→「API Keys」の Secret keys を開いてください。" >&2
  SECRET_KEY="$(ask_secret "sb_secret_ で始まる鍵を貼り付けてください" secret)"
  printf '%s' "$SECRET_KEY" | (cd apps/api && "$WRANGLER" secret put SUPABASE_SECRET_KEY -c "$API_CONFIG" --env staging >/dev/null)
  SECRET_KEY=""
  ok "SUPABASE_SECRET_KEY を置きました"
fi
if ! printf '%s' "$SECRETS" | grep -q '"PARENT_MODE_SECRET"'; then
  # 控えは要らない（替えると、保護者モードの PIN の入れ直しが要るだけ）
  openssl rand -base64 48 | tr -d '\n' | (cd apps/api && "$WRANGLER" secret put PARENT_MODE_SECRET -c "$API_CONFIG" --env staging >/dev/null)
  ok "PARENT_MODE_SECRET を作って置きました"
fi

ok "試験用の環境の準備ができました"
