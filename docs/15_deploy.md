# 15. 公開の手順（試験用）

第7段階③（D-061）。**まず試験用だけを公開し**、スマホで実際に動きを確かめてから、本番を作る。はじめての環境づくりは**開発者の Mac** で行い、そのあとの公開は GitHub Actions が自動で行う（D-070）。秘密（パスワード・鍵）は、チャットとリポジトリには出さない（置くのは Mac のキーチェーン・Cloudflare の秘密の設定・GitHub の環境の Secrets だけ）。

できあがるもの（`<アカウント>` は Cloudflare の workers.dev のサブドメイン）：

| もの | アドレス | 中身 |
|---|---|---|
| 画面 | `https://toy-web-staging.<アカウント>.workers.dev` | `apps/web` の静的出力 |
| API | `https://toy-api-staging.<アカウント>.workers.dev` | `apps/api` |
| 管理画面 | `https://toy-admin-staging.<アカウント>.workers.dev` | `apps/api/src/admin`。Cloudflare Access で守る |
| DB・ログイン | Supabase の試験用のプロジェクト | — |
| 写真 | Workers KV の名前空間 `toy-images-staging` | — |

**費用**：すべて無料の範囲（0円）。**カードは登録しない**（D-067。写真の置き場は、カードの要らない Workers KV にした）。**Zero Trust**（管理画面の守り）で、使い始めるときにカードの登録を求められたら、作業を止めて、別の守り方を相談する。

---

## 自動の公開（GitHub Actions。D-070）

**はじめの準備（§7 の `GitHubの準備.command`）が済んだら、ふだんは何もしなくてよい。** 変更の束を main に取り込むと、`.github/workflows/deploy.yml` が次の順に動く。

1. テスト（`ci.yml` と同じもの：型・業務ルール・画面のビルド、DB と API、画面）。1つでも落ちたら公開しない
2. **試験用の環境へ公開**（環境 `staging`）：DB の変更 → API → 管理画面 → 画面 → `/health` の確認。中身は `scripts/deploy-staging.sh`（Mac のボタンと同じ）
3. **本番へ公開**（環境 `production`）：GitHub の Actions の画面で、あなたが「Review deployments」→「Approve」を押してから動く。**本番はまだ作っていない**（D-061）ので、リポジトリの Variables に `PRODUCTION_ENABLED=true` を置くまで、この段は動かない

- 鍵は、GitHub の**環境（Environment）の Secrets** にだけ置く。環境は **main からだけ**使える（ほかのブランチや、よそからの変更の束では、鍵は読めない）
- 公開は1つずつ。前の公開が終わるまで、次は待つ
- 手で動かすとき：GitHub の Actions → Deploy →「Run workflow」（main）
- Mac の `公開する.command` も、これまでどおり使える（はじめての環境づくりや、GitHub が止まっているとき）

---

## ボタン1つで公開する（Mac から）

リポジトリの一番上の **`公開する.command`** を、Mac の Finder で**ダブルクリック**する。ターミナルが開いて、順に進む。

- **はじめての1回**：試験用の環境を作るところから始まる（下の §1〜§3 を自動で行う。20〜30分）。ブラウザで Cloudflare・Supabase の画面が開くので、画面に出る案内のとおりに操作し、聞かれた値を貼り付ける
- **2回目から**：何も聞かれずに、main の最新を取ってくる → 型とテスト → DB の変更（マイグレーション）→ API → 管理画面 → 画面 → 動いているかの確認、まで進み、最後に画面を開く
- 途中で止まっても、直してから**もう一度ダブルクリックすれば、続きから**進む

先に入れておくもの：**Node.js 22**（https://nodejs.org/ ）と **git**（ターミナルで `xcode-select --install`）。リポジトリは §0 の手順 2 で取ってくる。

**値と秘密の置き場所**（D-061。リポジトリには入らない。自動の公開のための写しは、GitHub の環境 staging に置く。§7-2）

| もの | 置き場所 |
|---|---|
| 秘密ではない値（アドレスの名前、Supabase のプロジェクトの ID、公開してよい鍵、写真の置き場（KV）の ID、Hyperdrive の ID、Access のチーム名・AUD） | Mac の `deploy/staging.local.env`（git に入れない）。公開のたびに、設定ファイルの `REPLACE_…` に入れた写し（`*.rendered.*`）を作って使う |
| DB の接続文字列（パスワード入り） | Mac の**キーチェーン**（名前：`toybox-staging-db-url`）。「キーチェーンアクセス」で見られる |
| Supabase の secret key、保護者モードの秘密の値 | Cloudflare の秘密の設定だけ（Mac にも残さない） |
| API 用の DB のロール（toy_api）のパスワード | 作って DB と Hyperdrive に入れるだけ（控えは要らない） |

**管理画面の守り（§5）は、あとからでよい**。設定するまで、管理画面は**だれも入れない**状態で公開される。設定するときは、Zero Trust の画面で §5 の 1〜4 を行ってから、`公開する.command` を押して「いま設定しますか？」に `y` と答え、チーム名と AUD タグを貼り付ける。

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
5. **Authentication → Sign In / Providers**：**Allow new users to sign up を切る**（利用者は API が作る。画面の「はじめての登録」はこの API を通るので、切ってもだれでも登録できる。D-043、D-068）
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
4. 値を `deploy/staging.local.env` に書く（`node scripts/deploy-helper.mjs set 名前=値`）。設定ファイルの `REPLACE_…` は変えない（公開のたびに、値を入れた写しを作る）。管理画面の `TEAM_NAME`・`STAGING_ACCESS_AUD` は §5 で決まるので、それまでは書かない（だれも入れない値が入る）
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

## 5. 管理画面を守る（Cloudflare Access）

1. Cloudflare の **Zero Trust** を始める（チーム名を決める → `TEAM_NAME`。無料プランを選ぶ）
2. **Settings → Authentication** で、ログインの方法に **GitHub** を足す（画面の案内のとおり、GitHub の OAuth アプリを作る）。GitHub の2段階認証を有効にしておく（D-043）
3. Workers & Pages → `toy-admin-staging` → **Settings → Domains & Routes** → workers.dev の **Enable Cloudflare Access**
   - 入れてよいメールアドレスを、§2 で `app.admins` に入れたものだけにする
4. Zero Trust → **Access → Applications** で、できたアプリの **AUD タグ**を控える → `STAGING_ACCESS_AUD`
5. チーム名と AUD タグを入れて、もう一度送り出す（`公開する.command` を押して、「いま設定しますか？」に `y`）
6. 確かめる：別のブラウザ（ログインしていない状態）で管理画面を開くと、Cloudflare のログインの画面が出る。ログインすると管理画面のホームが出る

## 6. 監視を動かす（docs/14_operations.md §1）

GitHub のリポジトリの **Variables** に `HEALTH_URL` = `https://toy-api-staging.<アカウント>.workers.dev/health` を置く。試験用のバックアップは取らない（本番を作るときに docs/14_operations.md §2 の手順で設定する）。

## 7. スマホで確かめる

| 確かめること | 見るところ |
|---|---|
| 画面が開く。ホーム画面に追加できる | iPhone の Safari、Android の Chrome |
| 「はじめての登録」から登録し、**パスキー**を作れる。いったんログアウトして、パスキーでログインし直せる | 登録・ログインの画面 |
| 復旧コードでログインし直せる | 復旧の画面 |
| 子供の登録、保護者モードの PIN | 保護者の画面 |
| 写真を撮って出品し、保護者が承認し、別の家庭から「探す」に出る | 2台のスマホか、2つのブラウザ |
| 交換の申し込み → 両方の保護者の承認 → メッセージ → 受取確認 | 同上 |
| 写真に位置情報が残っていない（ADR-06） | 送った写真を落として、情報を見る |
| 通報で一時停止になり、管理画面に出る | 管理画面 |

招待コードは要らない（D-068）。新規登録を止めたいときは、管理画面の「受け付け」で止める。

うまくいかないところは、Cloudflare の Workers のログ（API・管理画面）と、ブラウザの開発者ツールのコンソールを見る。

## 7-2. 自動の公開の準備（GitHub。はじめに1回だけ）

先に `公開する.command` で、試験用の環境を一度作って公開しておく（その値を使う）。Mac に GitHub の道具 `gh` を入れる（ターミナルで `brew install gh`）。

リポジトリの一番上の **`GitHubの準備.command`** をダブルクリックする。次のことを順に行う。

| すること | 中身 |
|---|---|
| 環境を作る | `staging`（試験用）と `production`（本番。**あなたの承認が要る**）。どちらも「Deployment branches」を **main だけ**にする |
| 秘密ではない値 | `deploy/staging.local.env` の値を、環境 `staging` の **Variables** に入れる（`ACCOUNT_SUBDOMAIN`・`STAGING_PROJECT_REF`・`STAGING_PUBLISHABLE_KEY`・`STAGING_IMAGES_KV_ID`・`STAGING_HYPERDRIVE_ID`・`TEAM_NAME`・`STAGING_ACCESS_AUD`） |
| 秘密 | 環境 `staging` の **Secrets** に入れる。`STAGING_DB_URL`（キーチェーンから）、`CLOUDFLARE_ACCOUNT_ID`（聞かれる）、`CLOUDFLARE_API_TOKEN`（Cloudflare の画面で作って貼る。テンプレート「Edit Cloudflare Workers」） |
| 試しに動かす | いまの main で Deploy を1回動かし、Actions の画面を開く |

秘密は画面に出さず、ファイルにも書かない。チャットにも貼らない。手で入れるときは、GitHub のリポジトリの Settings → Environments で同じものを作る。

**Mac を使わずに、ブラウザだけで準備する**（同じことを手で行う）

1. GitHub の ToyBox → Settings → Environments
   - `staging`（1回目の自動の公開でできている）：Deployment branches を「Selected branches」にして `main` を足す
   - `production`：New environment で作る。Required reviewers に自分、Deployment branches は `main` だけ
2. `staging` の **Variables**

   | 名前 | 見る場所 |
   |---|---|
   | `ACCOUNT_SUBDOMAIN` | Cloudflare → Workers & Pages の右側の Subdomain（`○○.workers.dev` の ○○） |
   | `STAGING_IMAGES_KV_ID` | Cloudflare → Storage & Databases → Workers KV → `toy-images-staging` の ID |
   | `STAGING_HYPERDRIVE_ID` | Cloudflare → Storage & Databases → Hyperdrive → 試験用の設定の ID |
   | `STAGING_PROJECT_REF` | Supabase の試験用のプロジェクトのアドレス `https://○○.supabase.co` の ○○ |
   | `STAGING_PUBLISHABLE_KEY` | Supabase → Project Settings → API Keys の `sb_publishable_…` |
   | `TEAM_NAME`・`STAGING_ACCESS_AUD` | 管理画面の守り（§5）を設定したときだけ |

3. `staging` の **Secrets**

   | 名前 | 見る場所 |
   |---|---|
   | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages の右側の Account ID |
   | `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token → テンプレート「Edit Cloudflare Workers」 |
   | `STAGING_DB_URL` | Supabase → Connect → **Session pooler** の文字列の `[YOUR-PASSWORD]` に DB のパスワードを入れたもの。パスワードが分からなければ Supabase → Database → Settings で作り直す（英数字だけにすると、URL の形に直さずにすむ）。作り直しても API は止まらない（API は別のロール toy_api で入る）が、Mac のキーチェーンの値は古くなる |

4. Actions → Deploy → Run workflow（main）

この環境（Claude Code のクラウド）からは、GitHub の環境・Secrets・Variables の設定を変えられない（接続の仕組みが止める）。鍵はチャットに貼らない。

**Cloudflare の API トークン**：この環境からは Cloudflare の説明のページを開けないため、テンプレート「Edit Cloudflare Workers」で足りるかは、はじめの公開で確かめる。権限が足りないと公開が止まり、Actions のログに理由が出る。

---

## 8. 値の控え

試験用の環境の値は、Mac の `deploy/staging.local.env` とキーチェーンにある。リポジトリの設定ファイルは変わらないので、変更の束にするものはない。Mac を替えるときは、`deploy/staging.local.env` を新しい Mac にコピーする（無ければ、はじめての準備のときと同じことを聞かれる。Hyperdrive は作り直しになる）。

---

## まだ確かめていないこと（試験用で確かめる）

- Hyperdrive から Supabase の Direct connection（IPv6）につながるか（10 F-06）
- Supabase のパスキー（ベータ）が、workers.dev のアドレスで登録・ログインできるか
- 画面の安全のための設定（`scripts/web-headers.mjs` が作る Content-Security-Policy）で、本物の Supabase へのログインが止められないか（手元では、見本の API で画面が壊れないことだけを確かめた）
- 定期実行（Cron Triggers）が、無料プランの CPU 時間（10ms）に収まるか（11 §5.6）
- Supabase のメールのログイン（Email）を切っても、このサービスのログイン（API が作る1回だけのトークン）が動くか。動くなら切る（docs/17_security-review.md R2）
- `公開する.command` は、この環境（Linux）で、Cloudflare・Mac の部分を「まね」に替えて、はじめから終わりまで通した（DB の変更は本物の PostgreSQL に当てた）。本物の Mac と Cloudflare・Supabase では、まだ動かしていない
- 自動の公開（`deploy.yml`）と `GitHubの準備.command` は、書き方の確認（actionlint・bash -n）と、値を環境変数から受け取る部分（`deploy-helper.mjs render`）だけを確かめた。本物の GitHub・Cloudflare では、まだ動かしていない
