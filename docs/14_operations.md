# 14. 運用の手順（監視・バックアップ・復元）

第7段階②（D-055, D-060）。費用は0円のまま（D-051）。

| 仕組み | 置き場所 | いつ動くか |
|---|---|---|
| 死活監視 | `.github/workflows/health.yml` → API の `GET /health` | 15分ごと（数分〜十数分遅れることがある） |
| バックアップ | `.github/workflows/backup.yml` → R2 のバックアップ用のバケット | 毎日 日本時間 3:41 |
| 復元の訓練 | 本書 §3 の手順を手で行う | 公開の前に1回、その後は3か月に1回（NFR-AV-06） |

どちらの仕組みも、**設定が済むまでは何もしない**（リポジトリの変数が空なら、実行しても飛ばす）。公開（第7段階③）のときに、下の手順で設定する。

**このリポジトリは公開**なので、GitHub Actions の実行のログはだれでも読める。ログに秘密やデータの中身を出さない（ワークフローでは出していない。秘密の値は GitHub が伏せ字にする）。

---

## 1. 死活監視

### 1.1 設定

1. API を公開したら、GitHub のリポジトリの Settings → Secrets and variables → Actions → **Variables** に `HEALTH_URL` を作り、`https://<API の Worker>.workers.dev/health` を入れる（秘密ではないので変数でよい）
2. Actions → 「死活監視」→ **Run workflow** で手動で1回動かし、成功することを確かめる
3. 失敗の知らせが届くことを確かめる：`HEALTH_URL` をいったん存在しないアドレスに変えて手動で動かし、GitHub から通知（メールまたはアプリ）が届くかを見る。確かめたら元に戻す
   - 通知の設定は、GitHub の右上のアイコン → Settings → Notifications → **Actions** で「失敗したときだけ」にする
   - GitHub の説明では、定期実行の通知は**そのワークフローの定期実行の設定（cron）を最後に変えた人**に届く。届かなければ、自分で cron の行を一度変えて push し直す

### 1.2 失敗したとき

| 確かめること | 場所 |
|---|---|
| API のエラー | Cloudflare の管理画面 → Workers → API の Worker → **ログ**（`health_db_error` が出ていれば DB に届いていない） |
| Supabase が一時停止していないか | Supabase の管理画面。止まっていれば「再開」を押す。起きたら ADR-13 の条件（有料プランへ）を検討する |
| 無料枠を使い切っていないか | Cloudflare の管理画面の使用量。使い切ると日本時間の9時まで止まる（10 SEC-07） |

`/health` は中身を返さない（だれでも呼べるため）。原因はログで見る。

### 1.3 注意

- **公開のリポジトリで60日間なにも変更がないと、GitHub は定期実行を自動で止める**。開発が止まる時期は、Actions の画面で止まっていないかを月に1回見る（止まっていたら「Enable workflow」を押す）
- `/health` は DB に `select 1` を送る。15分ごと（1日96回）は、Workers・Hyperdrive の無料枠に比べて十分に小さい

---

## 2. バックアップ

### 2.1 中身

Supabase の公式の手順（`supabase db dump`）で、3つのファイルを書き出す。

| ファイル | 中身 |
|---|---|
| `roles.sql` | ロール（パスワードは入らない） |
| `schema.sql` | テーブルなどの定義（`auth`・`storage` などの Supabase の内部のスキーマは除く） |
| `data.sql` | データ。`auth`（ログインの情報）を含む。**`app.messages`（メッセージの中身）は除く**（D-041、10 §8.2） |

3つを1つにまとめ、`age` の**公開鍵**で暗号化して、R2 の非公開のバケットに `daily/<日時>.tar.gz.age` の名前で置く。

- 暗号化に使う**公開鍵**だけを GitHub に置く。復号に使う**秘密鍵**は、開発者の Mac（リポジトリの外）と、その控えだけに置く。GitHub が漏れても、バックアップは読めない（D-060）
- 14日を過ぎたものは、R2 の**ライフサイクルのルール**で自動で消える（NFR-AV-05）

### 2.2 設定（公開のときに1回）

1. **鍵の組を作る**（開発者のパソコンで）
   - `age` を入れる（Mac：`brew install age`、Windows：`winget install FiloSottile.age`）
   - `age-keygen -o toy-backup-key.txt` を実行する。表示される `age1…` で始まる文字列が**公開鍵**
   - 秘密鍵（`toy-backup-key.txt`、中身は `AGE-SECRET-KEY-…`）は、**開発者の Mac で管理する**（2026-12-22 に決定）
     - 置き場所は**リポジトリのフォルダの外**（例：`~/.config/toy-backup/key.txt`）。リポジトリに入れない（公開のため）
     - Mac の FileVault（ディスクの暗号化）を有効にしておく
     - Mac の故障に備えて、控えをもう1か所に置く（パスワードのアプリ、または紙に印刷して家で保管）
     - Claude Code のクラウドの作業場所には置かない（作業の後に消え、設定欄は暗号化されないため）
   - これをなくすと、バックアップを戻せない
2. **R2 のバケットを作る**（Cloudflare の管理画面 → R2）
   - 名前は例えば `toy-backup`。公開のアクセス（r2.dev・独自ドメイン）は**有効にしない**
   - バケットの Settings → **Object lifecycle rules** で「作られてから **14日** たったら削除」のルールを足す
3. **R2 の API トークンを作る**（R2 → Manage API tokens）
   - 権限は **Object Read & Write**、対象は**上のバケットだけ**
   - 表示されるアクセスキー ID・シークレット・エンドポイント（`https://<アカウントID>.r2.cloudflarestorage.com`）を控える
4. **Supabase の接続文字列を用意する**（Supabase の管理画面 → Connect）
   - **Session pooler** の文字列を使う（GitHub Actions は IPv6 につなげず、直接の接続は IPv6 だけのため）。形は `postgresql://postgres.<プロジェクトのID>:<パスワード>@aws-0-<地域>.pooler.supabase.com:5432/postgres`
   - パスワードに記号があれば URL の形に変換する（例：`@` → `%40`）
5. **GitHub に置く**（リポジトリの Settings）
   - Environments → **New environment** で `backup` を作り、Deployment branches を **main だけ**にする（承認する人は置かない。毎日、人の承認なしで動かすため。本番の公開の環境 `production` は承認が要るので使わない。D-070）
   - `backup` の **Environment secrets** に置く：`SUPABASE_DB_URL`（4）、`R2_ACCESS_KEY_ID`・`R2_SECRET_ACCESS_KEY`・`R2_ENDPOINT`（3）
   - リポジトリの **Variables** に置く：`BACKUP_AGE_RECIPIENT`（1 の公開鍵）、`BACKUP_BUCKET`（2 のバケットの名前）、`BACKUP_ENABLED` = `true`
6. Actions → 「バックアップ」→ **Run workflow** で手動で1回動かし、R2 のバケットにファイルができたことを確かめる。続けて §3 の復元の訓練を1回行う

### 2.3 費用

| もの | 使う量の目安 | 無料の範囲 |
|---|---|---|
| GitHub Actions | 1回1〜2分 | 公開のリポジトリは無料 |
| R2 の保存 | 1回数MB × 14日分 | 10GB まで無料 |
| R2 の書き込み | 1日1回 | 月100万回まで無料 |
| ライフサイクルのルール | — | 追加の費用なし |

---

## 3. 復元（訓練も同じ手順）

**本番の DB にいきなり戻さない**。まず**新しい Supabase のプロジェクト**（無料プランは2つまで。検証用を使ってもよい）か、**手元の Supabase**（`supabase start`。Docker が必要）に戻して確かめる。

**ふつうの PostgreSQL には戻せない**。`schema.sql` には Supabase が用意する `auth`（ログインの情報）などの定義が入らず、`data.sql` には `auth` のデータが入るため、Supabase の用意がない DB では手順3が途中で止まり、全体が取り消される。

1. R2 の管理画面から、戻したい日の `daily/….tar.gz.age` を落とす
2. Mac で復号して開く（秘密鍵のファイルを指定する）

   ```bash
   age -d -i ~/.config/toy-backup/key.txt backup.tar.gz.age | tar -xzf -
   ```

3. 戻す先の接続文字列を `$DB_URL` に入れ、Supabase の公式の手順のとおり、1つのトランザクションで戻す（データを入れる間はトリガーを止める）

   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "$DB_URL"
   ```

4. 戻した後にすること
   - API のロール（`toy_api`）のパスワードを設定し直し、Hyperdrive の設定を新しい DB に向ける（ロールのパスワードはバックアップに入らない）
   - 件数を確かめる：家庭・出品・交換の数が、戻した日の時点と合うか
   - **メッセージは戻らない**（中身を保存していないため）。交換の途中だった家庭には、アプリの中の通知で、メッセージを送り直すよう知らせる
   - 最大1日分のデータ（交換の承認など）が失われる。影響のあった利用者に知らせる（NFR-AV-04）
5. 本番に戻すと決めたら、API を一時的に止めてから戻す

### 3.1 訓練の記録

| 日付 | 戻したバックアップ | 戻した先 | 結果 | 気づいたこと |
|---|---|---|---|---|
| 2026-12-22 | 手元のテスト用のデータ（`app` だけの同じ形の書き出し。`auth` なし） | 手元の PostgreSQL 17 | 件数が一致。メッセージの中身は入っていない。暗号化したファイルからは本文が読めない | 暗号化と `app` の戻し方だけの確認。`auth` を含む本物のバックアップは、Supabase のプロジェクトに戻して確かめる（公開の前に1回行う） |

---

## 4. まだ確かめていないこと

- Supabase の本物のプロジェクトでの書き出しと復元（とくに `auth` のパスキーの情報が戻るか）
- 失敗の通知が、だれに届くか（§1.1 の 3）
- `/health` を15分ごとに呼ぶことで、Supabase の無料プランの一時停止（使われていない期間で止まる）を防げるか（防げなくても、止まれば監視で気づける）
