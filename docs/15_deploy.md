# 15. 公開の手順（試験用）

第7段階③（D-061）。**まず試験用だけを公開し**、スマホで実際に動きを確かめてから、本番を作る。作業は**開発者の Mac** で行う。秘密（パスワード・鍵）は、Mac の外（チャット、リポジトリ）に出さない。

できあがるもの（`<アカウント>` は Cloudflare の workers.dev のサブドメイン）：

| もの | アドレス | 中身 |
|---|---|---|
| 画面 | `https://toy-web-staging.<アカウント>.workers.dev` | `apps/web` の静的出力 |
| API | `https://toy-api-staging.<アカウント>.workers.dev` | `apps/api` |
| 管理画面 | `https://toy-admin-staging.<アカウント>.workers.dev` | `apps/api/src/admin`。GitHub でのログインで守る（D-068） |
| DB・ログイン | Supabase の試験用のプロジェクト | — |
| 写真 | Workers KV の名前空間 `toy-images-staging` | — |

**費用**：すべて無料の範囲（0円）。**カードは登録しない**（D-067。写真の置き場は、カードの要らない Workers KV に、管理画面の守りは GitHub でのログインにした。D-068）。

---

## ボタン1つで公開する（ふだんはこれだけ）

リポジトリの一番上の **`公開する.command`** を、Mac の Finder で**ダブルクリック**する。ターミナルが開いて、順に進む。

- **はじめての1回**：試験用の環境を作るところから始まる（下の §1〜§3 を自動で行う。20〜30分）。ブラウザで Cloudflare・Supabase の画面が開くので、画面に出る案内のとおりに操作し、聞かれた値を貼り付ける
- **2回目から**：何も聞かれずに、main の最新を取ってくる → 型とテスト → DB の変更（マイグレーション）→ API → 管理画面 → 画面 → 動いているかの確認、まで進み、最後に画面を開く
- 途中で止まっても、直してから**もう一度ダブルクリックすれば、続きから**進む

先に入れておくもの：**Node.js 22**（https://nodejs.org/ ）と **git**（ターミナルで `xcode-select --install`）。リポジトリは §0 の手順 2 で取ってくる。

**値と秘密の置き場所**（D-061。どれも GitHub には出ない）

| もの | 置き場所 |
|---|---|
| 秘密ではない値（アドレスの名前、Supabase のプロジェクトの ID、公開してよい鍵、写真の置き場（KV）の ID、Hyperdrive の ID、GitHub の OAuth アプリの Client ID） | Mac の `deploy/staging.local.env`（git に入れない）。公開のたびに、設定ファイルの `REPLACE_…` に入れた写し（`*.rendered.*`）を作って使う |
| DB の接続文字列（パスワード入り） | Mac の**キーチェーン**（名前：`toybox-staging-db-url`）。「キーチェーンアクセス」で見られる |
| Supabase の secret key、保護者モードの秘密の値、GitHub の Client secret、管理画面のログインの印の秘密の値 | Cloudflare の秘密の設定だけ（Mac にも残さない） |
| API 用の DB のロール（toy_api）のパスワード | 作って DB と Hyperdrive に入れるだけ（控えは要らない） |

**管理画面の守り（§5）は、あとからでよい**。設定するまで、管理画面は**だれも入れない**状態で公開される。設定するときは、`公開する.command` を押して「いま設定しますか？」に `y` と答え、画面の案内のとおりに GitHub の OAuth アプリを作り、Client ID と Client secret を貼り付ける。

以下の §0〜§5 は、ボタンが中で行っていることの説明（うまくいかないときに見る）。

---

## 0. Mac の準備

1. Node.js 22、Git を入れる
2. リポジトリを取ってきて、道具を入れる

   ```bash
   git clone https://github.com/koukikubo/ToyBox.git
   ```

   ```bash
   cd ToyBox && npm ci
   ```

3. Cloudflare にログインする（ブラウザが開く）

   ```bash
   npx wrangler login
   ```

4. 秘密を作るための道具を確かめる：`openssl rand -base64 32` を実行して、ランダムな文字列が出ればよい

**作業の途中で出てくる値の控え方**
- **秘密ではない値**（プロジェクトの ID、アドレス、publishable key、Hyperdrive の ID など）：`deploy/staging.local.env` に書く（名前は、下の手順の → の後ろに書いたもの。git には入れない）
- **秘密の値**（DB のパスワード、secret key、`toy_api` のパスワード）：Mac のパスワードのアプリに控える。ファイルには書かない

---

## 1. Supabase（試験用のプロジェクト）

1. Supabase の管理画面で **New project**
   - 名前：`toy-staging`、地域：**Tokyo（Northeast Asia）**
   - DB のパスワード：自動で作られたものを、パスワードのアプリに控える
2. プロジェクトの ID（URL の `https://<ID>.supabase.co` の部分）を控える → `STAGING_PROJECT_REF`
3. **Project Settings → API Keys**
   - `sb_publishable_…`（公開してよい鍵）→ `STAGING_PUBLISHABLE_KEY`
   - `sb_secret_…`（秘密の鍵）→ パスワードのアプリへ。§3 の手順 5 で使う
4. **Data API**：公開するスキーマ（Exposed schemas）に `app` を**入れない**（最初の設定のまま `public` だけ）
5. **Authentication → Sign In / Providers**：**Allow new users to sign up を切る**（利用者は API が招待コードを確かめてから作る。D-043）
6. **Authentication → URL Configuration**：Site URL を画面のアドレス `https://toy-web-staging.<アカウント>.workers.dev` にする
7. **Authentication → Passkeys**（ベータ）：有効にする
   - Relying Party ID：`toy-web-staging.<アカウント>.workers.dev`（`https://` を付けない）
   - Allowed origins：`https://toy-web-staging.<アカウント>.workers.dev`
   - **注意**：この値を後で変えると、登録したパスキーがすべて使えなくなる。§3 の手順 1 でサブドメインを決めてから入れる

## 2. DB を作る（マイグレーション）

Supabase の **Connect → Session pooler** の文字列（ユーザーは `postgres.<プロジェクトのID>`、パスワードは §1 の DB のパスワード）を使う。リポジトリの一番上で：

```bash
npx supabase@3.7.0 db push --remote="postgresql://postgres.<プロジェクトのID>:<DBのパスワード>@aws-0-<地域>.pooler.supabase.com:5432/postgres"
```

`supabase/migrations` のファイルが順に当たる（テーブル、API のロール `toy_api`、おもちゃの種類）。2回目からは、新しいファイルだけが当たる。**§3 の Hyperdrive の前に行う**（`toy_api` のロールは、このマイグレーションで作られる）。

続けて、Supabase の **SQL Editor** で、試験用の地域と、管理画面に入れる人を入れる：

```sql
insert into app.regions (name) values ('試験の地域');
insert into app.admins (email) values ('管理画面に GitHub でログインするときのメールアドレス');
```

## 3. Cloudflare

1. **workers.dev のサブドメインを決める**（Workers & Pages → 右側の Subdomain）。決めた名前 → `ACCOUNT_SUBDOMAIN`。後で変えるとアドレスとパスキーが変わるので、変えない前提で決める
2. **写真の置き場（Workers KV）を作る**（D-067）。出てきた ID → `STAGING_IMAGES_KV_ID`

   ```bash
   npx wrangler kv namespace create toy-images-staging
   ```
3. **DB のつなぎ口（Hyperdrive）を作る**
   - 先に Supabase の **SQL Editor** で、API 用のロール（§2 のマイグレーションで作られる）にパスワードを付ける（パスワードは `openssl rand -base64 32` で作り、パスワードのアプリに控える。記号 `/` `+` `=` は URL で困るので、出たら作り直すか英数字だけにする）

     ```sql
     alter role toy_api with login password 'ここに作ったパスワード';
     ```

   - Supabase の **Connect** で **Direct connection** の接続文字列を見て、ユーザーを `toy_api` に替えて作る（Cloudflare の手順は Direct connection を勧めている）

     ```bash
     npx wrangler hyperdrive create toy-staging --caching-disabled --connection-string="postgresql://toy_api:<パスワード>@db.<プロジェクトのID>.supabase.co:5432/postgres"
     ```

   - **つながらないと言われたら**（同じく `--caching-disabled` を付けて。Supabase の無料プランの Direct connection は IPv6 だけのため。10 F-06）：**Session pooler** の文字列で作り直す。ユーザー名は `toy_api.<プロジェクトのID>`、ホストは `aws-0-<地域>.pooler.supabase.com`、ポートは `5432`
   - `--caching-disabled` を必ず付ける。Hyperdrive は最初の設定では読み取りの結果を60秒ためて使い回すため、保存した直後に古い内容が見えてしまう（D-041 でためない決まり）
   - 出てきた ID → `STAGING_HYPERDRIVE_ID`
4. 値を `deploy/staging.local.env` に書く（`node scripts/deploy-helper.mjs set 名前=値`）。設定ファイルの `REPLACE_…` は変えない（公開のたびに、値を入れた写しを作る）。管理画面の `STAGING_GITHUB_CLIENT_ID` は §5 で決まるので、それまでは書かない（だれも入れない値が入る）
5. **API の秘密を置く**（値は聞かれたときに貼り付ける。画面にもログにも残らない）

   ```bash
   node scripts/deploy-helper.mjs render
   ```

   ```bash
   cd apps/api && npx wrangler secret put SUPABASE_SECRET_KEY -c wrangler.staging.rendered.jsonc --env staging
   ```

   ```bash
   npx wrangler secret put PARENT_MODE_SECRET -c wrangler.staging.rendered.jsonc --env staging
   ```

   `PARENT_MODE_SECRET` には `openssl rand -base64 48` で作った値を入れる（控えは要らない。替えると保護者モードの PIN の入れ直しが要るだけ）

## 4. 送り出す

```bash
bash scripts/deploy-staging.sh
```

型とテスト →（`STAGING_DB_URL` があれば）DB の変更 → API → 管理画面 → 画面 の順に送り出し、最後に API の `/health` を確かめる。`deploy/staging.local.env` の値が足りないと、何もせずに止まる。

## 5. 管理画面を守る（GitHub でのログイン。D-068）

`公開する.command` を押して「いま設定しますか？」に `y` と答えると、2〜4 を案内つきで行う。

1. 自分の GitHub の**2段階認証**を有効にしておく（有効でないと入れない）
2. GitHub の **Settings → Developer settings → OAuth Apps → New OAuth App**（https://github.com/settings/applications/new ）で、アプリを作る
   - Application name：`Toy or Toy admin staging`
   - Homepage URL：`https://toy-admin-staging.<アカウント>.workers.dev`
   - Authorization callback URL：`https://toy-admin-staging.<アカウント>.workers.dev/login/callback`
   - Enable Device Flow は付けない
3. **Client ID**（公開してよい値）→ `STAGING_GITHUB_CLIENT_ID`
4. **Generate a new client secret** で出た値と、`openssl rand -base64 48` で作った値を、管理画面の秘密に置く（リポジトリの一番上で `node scripts/deploy-helper.mjs render` をしてから、`apps/api` で）

   ```bash
   npx wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.admin.staging.rendered.jsonc --env staging
   ```

   ```bash
   npx wrangler secret put ADMIN_SESSION_SECRET -c wrangler.admin.staging.rendered.jsonc --env staging
   ```

5. もう一度送り出す
6. 確かめる：管理画面を開くと「ログインが必要です」と出る。「GitHub でログイン」を押し、GitHub で許可すると、管理画面のホームが出る。入れるのは、GitHub の**確認済みのメールアドレス**が、§2 で `app.admins` に入れたものと同じ人だけ

**困ったとき**：ログインの印が漏れたかもしれないときは、`ADMIN_SESSION_SECRET` を置き直す（全員ログアウトになる）。

## 6. 監視を動かす（docs/14_operations.md §1）

GitHub のリポジトリの **Variables** に `HEALTH_URL` = `https://toy-api-staging.<アカウント>.workers.dev/health` を置く。試験用のバックアップは取らない（本番を作るときに docs/14_operations.md §2 の手順で設定する）。

## 7. スマホで確かめる

| 確かめること | 見るところ |
|---|---|
| 画面が開く。ホーム画面に追加できる | iPhone の Safari、Android の Chrome |
| 招待コードで登録し、**パスキー**を作れる。いったんログアウトして、パスキーでログインし直せる | 登録・ログインの画面 |
| 復旧コードでログインし直せる | 復旧の画面 |
| 子供の登録、保護者モードの PIN | 保護者の画面 |
| 写真を撮って出品し、保護者が承認し、別の家庭から「探す」に出る | 2台のスマホか、2つのブラウザ |
| 交換の申し込み → 両方の保護者の承認 → メッセージ → 受取確認 | 同上 |
| 写真に位置情報が残っていない（ADR-06） | 送った写真を落として、情報を見る |
| 通報で一時停止になり、管理画面に出る | 管理画面 |

最初の招待コードは、管理画面の「受け付け・招待」で作る。

うまくいかないところは、Cloudflare の Workers のログ（API・管理画面）と、ブラウザの開発者ツールのコンソールを見る。

## 8. 値の控え

試験用の環境の値は、Mac の `deploy/staging.local.env` とキーチェーンにある。リポジトリの設定ファイルは変わらないので、変更の束にするものはない。Mac を替えるときは、`deploy/staging.local.env` を新しい Mac にコピーする（無ければ、はじめての準備のときと同じことを聞かれる。Hyperdrive は作り直しになる）。

---

## まだ確かめていないこと（試験用で確かめる）

- Hyperdrive から Supabase の Direct connection（IPv6）につながるか（10 F-06）
- Supabase のパスキー（ベータ）が、workers.dev のアドレスで登録・ログインできるか
- 画面の安全のための設定（`scripts/web-headers.mjs` が作る Content-Security-Policy）で、本物の Supabase へのログインが止められないか（手元では、見本の API で画面が壊れないことだけを確かめた）
- 定期実行（Cron Triggers）が、無料プランの CPU 時間（10ms）に収まるか（11 §5.6）
- Supabase のメールのログイン（Email）を切っても、このサービスのログイン（API が作る1回だけのトークン）が動くか。動くなら切る（docs/17_security-review.md R2）
- 管理画面の GitHub でのログインを、本物の GitHub で通すこと（手元では「まね」の GitHub で確かめた。D-068）

確かめたこと（2026-12-24、本物の Mac・Cloudflare・Supabase）：`公開する.command` で、はじめての準備から公開まで通った。API の `/health` が DB につながり、画面が開いた
