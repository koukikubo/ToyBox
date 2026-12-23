# DB 物理設計

| 項目 | 内容 |
|---|---|
| 版 | v0.3 |
| 状態 | §10 の10項目を開発者が承認（D-041、2026-12-19）。工程10の決定（D-043）で、保護者の項目と秘密情報の表を追加 |
| 作成日 | 2026-12-19 |
| 工程 | 9. DB 物理設計 |
| 入力 | [08_db-logical-design.md](./08_db-logical-design.md)（D-038, D-039）、[09_exchange-workflow.md](./09_exchange-workflow.md)（D-040）、[07_architecture.md](./07_architecture.md)（ADR-04, 05, 07） |
| 成果物 | この文書と、テーブル定義の草案 [sql/10_schema-draft.sql](./sql/10_schema-draft.sql) |
| 次の工程 | 10. API 設計 |

## この文書の範囲

- 論理設計（08）の各テーブルを、PostgreSQL の型、制約、インデックス、権限に落とします
- テーブル定義の草案（SQL）は、手元の PostgreSQL（PGlite）で実行し、制約が意図どおりに働くことを確かめました（§8）
- マイグレーション（DB の変更を記録したファイル）の実際の作成は、工程13（実装）で行います
- 認証の項目（ADR-11）は、工程10で方式が決まってから追加します
- DB に関わる攻撃への備えを §9 にまとめます（画面と API の側は工程10）

---

## 1. 前提にした事実（公式の情報）

| No | 事実 | 設計への影響 | 出典 |
|---|---|---|---|
| F-01 | Supabase の新規プロジェクトの既定は **PostgreSQL 17**。18 は、まだ提供されていない | PG 18 の `uuidv7()` は使えない（§3.1） | [S-01][S-02] |
| F-02 | Supabase は `public` スキーマを Data API（REST）で自動的に公開する。RLS のないテーブルは、プロジェクトの URL を知る人が読み書きできる | テーブルは公開しないスキーマに置き、RLS も有効にする（§2） | [S-03][S-04] |
| F-03 | Data API に公開するスキーマは、設定で外せる。外したスキーマは API から一切触れない | 同上 | [S-05] |
| F-04 | Hyperdrive は、**読み取りの結果を既定で60秒キャッシュする**。キャッシュは設定で無効にできる | 承認した直後に古い状態が見える。無効にする（§6） | [S-06][S-07] |
| F-05 | Hyperdrive はトランザクション単位で接続を使い回す。`SET` は次のクエリに残らない。トランザクション単位のアドバイザリロックは使えるが、`LISTEN/NOTIFY` は使えない。長いトランザクションは接続を占有する | セッションの設定に頼らない。トランザクションは短くする（§5） | [S-08] |
| F-06 | Hyperdrive から Supabase へは、Cloudflare の手順では「Direct connection」の接続文字列を使う。一方、Supabase の無料プランの Direct connection は **IPv6 のみ** | Hyperdrive から IPv6 に届くかは公式の記載が見つからない。**工程13の最初に接続を試して決める**（§6） | [S-09][S-10] |
| F-07 | PostgreSQL の enum 型は、値を追加できるが、**削除や並べ替えはできない**（型を作り直す必要がある） | 状態は文字列＋CHECK 制約にする（§3.2） | [S-11] |
| F-08 | Supabase CLI は、SQL のマイグレーションファイル（`supabase/migrations/`）を作り、`db push` で本番に適用できる。管理画面で直接スキーマを変えると履歴とずれる | マイグレーションは SQL のファイルで管理する（§7） | [S-12][S-13] |

---

## 2. スキーマと権限

| 項目 | 方針 |
|---|---|
| スキーマ | アプリのテーブルは **`app` スキーマ**に置く。`public` には置かない |
| Data API | `app` は「Exposed schemas」に入れない。画面やアプリから Supabase に直接アクセスしない（ADR-04） |
| RLS | 念のため、全テーブルで RLS を有効にし、ポリシーは API のロールにだけ作る。`anon`・`authenticated` には何も許さない |
| API のロール | `toy_api`。`app` のテーブルの読み書きだけを許す。テーブルの作成・変更（DDL）はできない |
| パスワード | `toy_api` のパスワードはリポジトリに入れない。Supabase の管理画面で設定し、Hyperdrive の設定にだけ登録する（NFR-SE-09） |
| マイグレーション | テーブルの作成・変更は、所有者のロール（`postgres`）で、開発者の手元か GitHub Actions から行う |

**二重の守り**にしている理由：Data API の設定を誤って変えても、RLS がデータを守ります。RLS を誤って外しても、公開しないスキーマが守ります。

---

## 3. 型と命名の決まり

### 3.1 ID

| 案 | 長所 | 短所 |
|---|---|---|
| **A. UUID v4（`gen_random_uuid()`）【推奨】** | PG 17 に標準である。URL に出しても件数や順番を推測されない。スマホアプリ側でも ID を作れる | 16バイトで、連番より大きい。挿入の順番がばらばらで、索引の効率は連番より落ちる |
| B. 連番（bigint） | 小さく、速い | URL に出すと、件数や他人の ID を推測されやすい |
| C. UUID v7（時刻順） | 索引の効率が良い | PG 17 には標準の関数がない（F-01）。API 側で作る必要がある |

想定の規模（§4）では、索引の効率の差は問題になりません。**A を推奨**します。Supabase が PG 18 を提供したら、C への切り替えを検討できます（既存の ID はそのまま使えます）。

### 3.2 型

| 対象 | 型 | 理由 |
|---|---|---|
| 日時 | `timestamptz` | UTC で保存し、日本時間で表示する（NFR-DI-06） |
| 生年月 | `date`（月の1日）＋「1日であること」の CHECK | 月の比較が簡単。年齢の計算は日本時間の月で行う |
| 状態・種類 | `text` ＋ CHECK 制約 | enum は値を削除できない（F-07）。状態の見直しは試験運用で起こりうる |
| 文字列 | `text` ＋ 文字数の CHECK | PostgreSQL では `varchar(n)` と性能が変わらない。上限は §10 で確認 |
| 通知の差し込み値・監査ログの補足 | `jsonb` | 項目が通知の種類ごとに違う |
| 画像 | 置き場（Workers KV。D-067）のキー（`text`）だけ | 画像そのものは DB に入れない（08 §3.2） |

### 3.3 命名

- テーブルは複数形のスネークケース（`exchange_events`）
- 外部キーは `<相手の単数形>_id`（`listing_id`）
- 日時は `_at`、真偽値は `is_`
- 制約の名前は PostgreSQL の自動の名前を使う（エラーの判定は、制約の種類とテーブルで行う）

---

## 4. 容量の見積もり（無料プラン 500MB に対して）

試験運用の想定（約300家庭。D-031）で、1年分を見積もります。

| テーブル | 1年後の行数（想定） | 1行の大きさ（索引込みの目安） | 合計 |
|---|---|---|---|
| households, guardians, child_profiles | 各 300〜600 | 0.5KB | 1MB 未満 |
| listings | 6,000（1家庭20件） | 1KB | 6MB |
| listing_images | 18,000（1件3枚） | 0.3KB | 6MB |
| exchanges, exchange_items | 3,000 / 9,000 | 0.5KB | 6MB |
| exchange_events | 20,000 | 0.4KB | 8MB |
| messages | 常に数千（終わると削除） | 0.5KB | 数MB |
| notification_outbox | 送信済みを30日で削除 | 0.5KB | 数MB |
| audit_events | 100,000 | 0.4KB | 40MB |
| **合計** | | | **約 80MB** |

500MB の2割程度です。ADR-13 の移行条件（400MB）に近づく要因は、監査ログの量です。使用量は監視で確認します（ADR-09）。

---

## 5. 整合性の守り方

### 5.1 データベースの制約で守ること（NFR-DI-05）

| 守ること | 制約 | 根拠 |
|---|---|---|
| 1つの出品は、同時に1つの交換にしか確保されない | `listing_reservations` の主キーが `listing_id` | NFR-DI-01, D-039 |
| 確保できるのは、その交換の対象の出品だけ | `listing_reservations (exchange_id, listing_id)` → `exchange_items` の外部キー | |
| 自分の家庭と交換できない | `exchanges` の CHECK（申請した家庭 ≠ 相手の家庭） | BR-21 |
| 別の家庭の子供で出品・申請できない | 「子供と家庭」の組での外部キー | NFR-SE-02 |
| 進行中なら期限があり、終わったら終了日時と理由がある | `exchanges` の CHECK | 09 §2 |
| 受け取りの確認は1家庭1回 | `exchange_receipts` の主キー | E-09 |
| 同じ操作を2回受けても1回分 | `exchange_events (actor_household_id, idempotency_key)` の一意索引 | T-03 |
| 出来事の記録は書き換えない | 更新・削除を拒むトリガー | FR-051 |
| 監査ログは書き換えず、1年を過ぎたものだけ消せる | トリガー | FR-112, D-031 |
| 同じ家庭が同じ対象を2回通報しても1件 | 対応中の通報に限った一意索引 | BR-41 |
| 通報の対象は1つだけ | `num_nonnulls(...) = 1` の CHECK | |
| MVP では1つの家庭に保護者1人 | `guardians.household_id` の一意制約（2人にするときに外す） | D-038 |
| 1つの招待コードで入れるのは1家庭 | 一意索引 | R-01 |

### 5.2 アプリで守ること（制約では表しにくいもの）

| 守ること | 方法 |
|---|---|
| 交換の「出す」「もらう」がそれぞれ1つ以上 | 申請の処理で確かめる。テストで保証する |
| 状態は決められた順番でしか変わらない | 「今の状態が X のときだけ」の条件つき更新（T-01）。下の例 |
| 子供1人の申請3件、1つの出品に届く申請5件まで | 数える前に、子供と出品の行をロックする（5.3） |
| 招待コードは1家庭3つまで | 数える前に、家庭の行をロックする |
| 年齢・「来なかった」による一時停止 | 申請と承認の処理で確かめる |

**状態の変更の例（T-01）**

```sql
update app.exchanges
   set status = 'pending_partner_child', step_deadline_at = $now + interval '3 days', updated_at = $now
 where id = $id and status = 'pending_own_parent'
returning id;
-- 0行なら、すでに別の状態になっている（2回押し、相手の操作、期限切れ）。何も変えずにエラーを返す
```

論理設計にあった `version`（楽観的ロックの番号）は、**この条件つき更新で足りるため、作りません**（§10 No.4）。

### 5.3 同時に操作されたとき（T-02）

成立（E-08）は、1つのトランザクションで次の順に行います（実装：`packages/db/src/establish.ts`）。

1. 交換の状態をロックせずに読み、承認待ちでなければ終了する（2回目の承認を「状態の衝突」として返すため）
2. 対象の出品を **ID の順に** `select ... for update` でロックし、すべて「公開中」か確かめる
3. 交換を条件つきで「成立」に更新する（0行なら終了）
4. `listing_reservations` に行を作る（一意制約に違反したら、全体を取り消す）
5. 出品を「確保中」にする
6. 同じ出品を含む、成立前の他の交換を「無効」にする
7. 出来事と通知の予約を記録する

**ロックの順番は「出品（ID の順）→ 交換」**にそろえ、デッドロックを防ぎます。分離レベルは PostgreSQL の既定（READ COMMITTED）で、行のロックと一意制約で守ります。

> 工程13で順番を変えました（2026-12-19）。当初の「交換を先に更新し、次に出品をロック」の順では、同じおもちゃを含む2つの成立が同時に来ると、互いの交換の行（手順6の無効化）と出品を待ち合ってデッドロックになりました。PostgreSQL 17 で2本の接続から同時に50回試し、当初の順と、出品のロックを外した場合はどちらもデッドロックで失敗し、今の順では毎回1つだけが成立することを確かめました（13 §8 の5）。
>
> ほかの処理（定期実行での期限切れ、成立後のキャンセルなど）も、出品と交換の両方を変えるときは同じ「出品 → 交換」の順にロックします。

### 5.4 定期実行（T-04）

```sql
select id from app.exchanges
 where step_deadline_at <= now()
 order by step_deadline_at
 limit 50
 for update skip locked;
```

1回の実行で少しずつ処理し、1件ずつ条件つき更新で終わらせます。利用者の操作と同時でも、片方だけが成功します。

---

## 6. 接続

| 項目 | 方針 |
|---|---|
| 経路 | Workers → Hyperdrive → Supabase（ADR-04） |
| Hyperdrive のキャッシュ | **無効にする**（F-04）。承認の直後に古い状態を見せないため。無料プランのクエリ数（1日10万）は、キャッシュの有無に関係なく数えられる前提で、規模に対して十分（§10 No.5） |
| 接続先 | Cloudflare の手順どおり Direct connection を使う。ただし無料プランは IPv6 のみのため（F-06）、**工程13の最初に接続を試す**。つながらない場合は、Supabase の Session pooler（5432番）を使う |
| ドライバー | node-postgres（8.16.3 以上）または Postgres.js。名前つきのプリペアドステートメントを使う（F-05） |
| セッションの設定 | `SET` に頼らない。タイムゾーンは UTC のまま扱い、日本時間への変換は API で行う |

---

## 7. マイグレーション

| 項目 | 方針 |
|---|---|
| 形式 | SQL のファイル（`supabase/migrations/<時刻>_<名前>.sql`）。最初のファイルは [sql/10_schema-draft.sql](./sql/10_schema-draft.sql) をもとに作る |
| 道具 | Supabase CLI（F-08）。本番への適用は `supabase db push`（GitHub Actions から） |
| 決まり | 管理画面でスキーマを直接変えない。適用済みのファイルは書き換えず、新しいファイルを足す |
| 手元の確認 | Supabase CLI の手元の環境は Docker を使う。CI では使い捨ての PostgreSQL にマイグレーションを流し、制約のテストを行う |

---

## 8. 消すデータとバックアップ

### 8.1 定期的に消すデータ（ADR-05 の定期実行）

| データ | 消す時点 | 根拠 |
|---|---|---|
| messages | 交換が終わった処理の中で、すぐ（定期実行ではない） | D-011 |
| report_message_evidence | 通報の対応が終わってから30日後 | NFR-PR-01 |
| 退会した家庭の個人情報 | 退会から30日後に匿名化（08 §5） | NFR-PR-02 |
| notification_outbox | 送信済みのものを30日後 | |
| audit_events | 1年後（トリガーが1年未満の削除を拒む） | D-031 |

### 8.2 バックアップとメッセージ

毎日のバックアップ（ADR-07）は14日間保存します。そのままでは、**交換が終わって削除したメッセージが、バックアップの中に最大14日残ります**。D-011（終わったら物理削除）と食い違うため、次を提案します（§10 No.6）。

- **バックアップから `messages` の中身を除く**（`pg_dump --exclude-table-data=app.messages`）
- 影響：復元したとき、進行中の交換のメッセージは消えています。日時や場所を決め直してもらう必要があります。交換そのもの（状態や確保）は復元されます

### 8.3 検証の結果

草案の SQL を PGlite（WebAssembly で動く PostgreSQL。手元で試したのは 19.0）で実行し、次を確かめました。使った機能は、すべて PostgreSQL 17 にもあるものです。

| 確かめたこと | 結果 |
|---|---|
| 同じ出品を2つの交換で確保する | 一意制約で拒否 |
| 交換の対象でない出品を確保する | 外部キーで拒否 |
| 別の家庭の子供で出品する | 外部キーで拒否 |
| 自分の家庭と交換する／期限のない進行中の交換／理由のない終了 | CHECK で拒否 |
| 同じキーの操作を2回記録する | 一意索引で拒否 |
| 出来事の記録の更新・削除 | トリガーで拒否 |
| 1年未満の監査ログの削除／1年を過ぎたものの削除 | 拒否／成功 |
| 受け取りの確認を2回／同じ対象を2回通報／1家庭に保護者2人／大文字違いの同じメールアドレス | 拒否 |
| 全テーブルの RLS | 有効 |

---

## 9. セキュリティ（DB に関わる攻撃への備え）

画面と API の側の攻撃（XSS、ログインの総当たり、セッションの乗っ取りなど）は、工程10（API 設計）でまとめます。ここでは、**DB と、DB につながる経路・鍵・アカウント**を扱います。

### 9.1 前提にした事実（公式の情報）

| No | 事実 | 出典 |
|---|---|---|
| F-09 | Supabase は、保存しているデータを AES-256 で暗号化し、通信は TLS で暗号化している。バックアップも暗号化の対象 | [S-14] |
| F-10 | Supabase の責任は基盤まで。スキーマ、データ、利用者の管理、アプリの作りは、利用者の責任 | [S-15] |
| F-11 | Supabase は、DB への接続に SSL を強制する設定がある。有効にすると、SSL を使わない外部からの接続は拒否される | [S-16] |
| F-12 | Supabase は、DB に接続できる IP アドレスを制限できる（直接の接続にも、プーラーにも効く）。IPv6 で接続する場合は、IPv6 の範囲も登録が必要。**無料プランで使えるかは、公式の文書で確認できなかった** | [S-17] |
| F-13 | Hyperdrive は、Cloudflare の公開している IP アドレスの範囲から接続するため、DB 側でその範囲だけを許可できる。ただし、その範囲は Cloudflare の他の製品とも共有されている | [S-18] |
| F-14 | Supabase の組織で2段階認証を必須にする設定は、有料プラン（Pro 以上）だけ。個人のアカウントの2段階認証は、別に設定できる | [S-19][S-20] |
| F-15 | ロールごとに `statement_timeout`（1つのクエリの時間の上限）を設定できる | [S-21] |
| F-16 | Hyperdrive の無料プランは、1日10万クエリまで。超えると、その日（UTC の0時＝日本時間の9時まで）はクエリが失敗する。DB への接続は1つの設定で約20まで。60秒を超えるクエリは打ち切られる | [S-22] |

### 9.2 攻撃と対策

「状態」は、**済**＝この文書までで設計済み、**本書**＝この章で決める、**工程10／13**＝その工程で具体化する、です。

| No | 攻撃・リスク | 対策 | 状態 |
|---|---|---|---|
| SEC-01 | **SQL インジェクション**（入力に SQL を混ぜて、他人のデータを読む・消す） | SQL は必ずプレースホルダー（`$1`）で値を渡す。SQL の文字列に入力をつなげない。並び順など、値で渡せない部分は、決まった候補の中から選ぶ。コードの確認項目とテストに入れる。万一のときも、API のロールはテーブルの作成・削除ができない（§2） | 本書・工程13 |
| SEC-02 | Supabase の REST API（Data API）から直接読み書きされる | 公開しない `app` スキーマ＋RLS（§2） | 済 |
| SEC-03 | **DB に、インターネットから直接ログインされる** | ① API のロールと所有者のロールに、長く推測できないパスワード（32文字以上の乱数）を使う。② SSL を強制する（F-11）。③ IP アドレスの制限は、§9.3 のとおり工程13で試して決める | 本書・工程13 |
| SEC-04 | **パスワードや鍵が漏れる** | §9.4 の置き場所を守る。漏れたら §9.4 の手順で差し替える。使わない鍵（service_role キーなど）は、どこにも保存しない | 本書 |
| SEC-05 | **Supabase、Cloudflare、GitHub のアカウントの乗っ取り**（乗っ取られると、DB の対策はすべて意味がなくなる） | 3つのアカウントすべてで、個人の2段階認証を必須にする（組織での強制は有料のため、運用のルールにする。F-14）。GitHub の秘密情報は、本番用の環境（Environment）に限定する | 本書 |
| SEC-06 | **他人のデータを見る・操作する**（ID を書き換えるなど） | 認可はすべて API で確かめる（NFR-SE-02）。DB への問い合わせには、必ずログイン中の家庭の ID を条件に入れる。UUID で ID を推測しにくくする。「家庭と子供の組」の外部キー（§5.1）。認可のテストを用意する | 済・工程10 |
| SEC-07 | **重いクエリや大量のアクセスで、DB や無料枠を使い切らせる**（サービスを止める） | ① API のロールに `statement_timeout` を **5秒**で設定する（F-15）。② 一覧の取得は、1回 **50件まで**。③ 利用者ごとの回数の制限（NFR-SE-06）。④ 無料枠の使用量を監視し、ADR-13 の条件で有料プランに移る。無料枠を使い切ると日本時間の9時まで止まる（F-16）ことを、運用の手順に書く | 本書・工程10 |
| SEC-08 | **エラーやログから情報が漏れる** | DB のエラーの文言を、画面や API の応答に出さない（決まったエラーの種類に置き換える）。SQL のパラメータ（メールアドレスやメッセージの本文）をログに出さない。ログの保存は30日（NFR-PR-04） | 本書・工程13 |
| SEC-09 | **バックアップが漏れる** | 暗号化して、公開しない R2 のバケットに保存する（ADR-07）。保存は14日。メッセージの中身は入れない（§8.2）。暗号化の鍵は、バックアップと別の場所に置く（§9.4） | 済・本書 |
| SEC-10 | 保存しているデータを盗まれる（ディスクの持ち出しなど） | Supabase の保存時の暗号化（F-09）。MVP では、アプリでの追加の暗号化は行わない（持っている個人情報を最小にしているため。BR-05） | 済 |
| SEC-11 | **ライブラリへの攻撃**（npm のパッケージを経由して、接続情報を盗む） | ロックファイルでバージョンを固定し、`npm ci` で入れる。脆弱性を自動で確認する（NFR-SE-08）。API の依存ライブラリは最小にする。DB の接続情報は API（Workers）にしか渡さない | 済・工程13 |
| SEC-12 | API が乗っ取られ、記録を書き換えられる | 交換の出来事と監査ログは、トリガーで書き換えを拒む（§5.1）。所有者のロールならトリガーを外せるが、所有者のパスワードは API に渡さない | 済 |
| SEC-13 | 利用者が、大量のデータを集める（スクレイピング） | 招待制（D-036）。出品の閲覧にもログインを必須にする。回数の制限。他の家庭には、地域名・ニックネーム・年齢帯だけを見せる | 済・工程10 |
| SEC-14 | DB に保存した文字列が、画面で悪用される（保存型 XSS） | 画面では必ず文字列として表示する（React の標準の表示。HTML として埋め込まない）。メッセージは文字だけ（D-029） | 工程11・13 |

### 9.3 IP アドレスの制限（SEC-03 の③）

| 案 | 長所 | 短所 |
|---|---|---|
| A. 制限しない（パスワード＋SSL で守る） | 設定が簡単。GitHub Actions からのバックアップやマイグレーションがそのまま使える | パスワードが漏れたら、どこからでも接続できる |
| B. Hyperdrive の範囲だけを許可する | 外からの接続を大きく減らせる | 無料プランで使えるか未確認（F-12）。範囲は Cloudflare の他の製品と共有（F-13）。**GitHub Actions の接続元は固定されていないため、毎日のバックアップとマイグレーションがつながらなくなる** |

**提案**：MVP では **A** で始め、工程13で次を確かめます。

1. 無料プランで IP アドレスの制限を使えるか
2. バックアップとマイグレーションを、制限をかけたままで行う方法があるか

両方とも可能なら、B に切り替えます。

### 9.4 秘密情報の置き場所と、漏れたときの手順

| 秘密情報 | 使う場所 | 置き場所 | 漏れたとき |
|---|---|---|---|
| `toy_api` のパスワード | API（Hyperdrive 経由） | Hyperdrive の設定だけ | 管理画面でパスワードを変え、Hyperdrive の設定を更新する |
| 所有者（`postgres`）のパスワード | マイグレーション、バックアップ | GitHub の本番用の環境（`production`）の秘密情報 `SUPABASE_DB_URL`（セッションプーラーの接続文字列。14_operations.md §2）。開発者のパスワード管理ソフト | Supabase の管理画面で変え、GitHub の秘密情報を更新する |
| バックアップの暗号化の鍵（D-060 で変更） | 暗号化：バックアップ。復号：復元 | 暗号化に使う**公開鍵**は GitHub のリポジトリの変数（漏れても復号はできない）。復号に使う**秘密鍵**は**開発者の Mac（リポジトリの外）と、その控え（パスワードのアプリか紙）だけ**（GitHub には置かない。GitHub が漏れてもバックアップは読めない） | 秘密鍵が漏れたら、新しい鍵の組を作って公開鍵を替え、古い鍵で暗号化したバックアップは期限（14日）で消えるのを待つ |
| R2 のアクセスキー | バックアップの保存 | GitHub の秘密情報 | Cloudflare の管理画面で無効にし、作り直す |
| Supabase の秘密鍵（secret key） | 招待のメールを送る（11 §2.2） | Workers の秘密の設定だけ | Supabase の管理画面で作り直し、Workers の設定を更新する |
| Supabase の公開用の鍵（publishable key） | 画面とスマホアプリからのログイン | 画面のコード（公開されてよい鍵。`app` スキーマは読めない） | 作り直して、画面を出し直す |
| 保護者モードの鍵と PIN のハッシュに使う秘密の値 | API | Workers の秘密の設定だけ | 値を替える（すべての保護者モードの鍵が無効になり、PIN の再設定が必要になる） |
| Supabase の旧形式の anon キー、service_role キー | **使わない** | どこにも保存しない | Supabase の管理画面で作り直す |

**共通の手順**：漏れた疑いがあれば、まず差し替えます。次に、監査ログと Supabase のログで、不審な接続や操作がないかを確認します。個人情報が漏れた可能性があれば、運営の手順（工程15までに作成）に従って対応します。

---

## 10. 確認していただいたこと（D-041 で承認済み）

| No | 項目 | 提案 | 理由 |
|---|---|---|---|
| 1 | テーブルの置き場所 | 公開しない `app` スキーマに置き、RLS も有効にする（§2） | Supabase の既定では `public` が外から読み書きできる（F-02） |
| 2 | ID | UUID v4（§3.1） | URL に出しても推測されない。PG 17 で使える |
| 3 | 状態の型 | 文字列＋CHECK 制約（enum にしない） | 状態の見直しに対応しやすい（F-07） |
| 4 | 同時更新の検出 | `version` 列を作らず、状態の条件つき更新で行う（§5.2） | 交換の操作はすべて状態の変更なので、条件つき更新で足りる。過剰な仕組みを避ける |
| 5 | Hyperdrive のキャッシュ | 無効にする（§6） | 承認の直後に古い状態が見えると、2回押しや誤解の原因になる |
| 6 | バックアップとメッセージ | バックアップからメッセージの中身を除く（§8.2） | 「終わったら物理削除」を、バックアップも含めて守る |
| 7 | 文字数などの上限 | ニックネーム10文字、家庭の表示名20文字、出品名40文字、説明300文字、メッセージ500文字、通報の補足500文字、**出品の写真は3枚まで** | プロトタイプの値をもとにした案。写真の枚数は、これまで決めていなかった |
| 8 | DB への接続の IP アドレスの制限 | MVP では制限せず、パスワードと SSL の強制で守る。工程13で使えるか確かめ、使えれば切り替える（§9.3） | 無料プランで使えるか未確認で、使うと毎日のバックアップが止まる |
| 9 | 重いクエリと大量アクセスへの備え | API のロールのクエリの時間の上限は5秒、一覧は1回50件まで（SEC-07） | 無料枠を使い切ると、日本時間の9時までサービスが止まる |
| 10 | アカウントの2段階認証 | Supabase、Cloudflare、GitHub のすべてで必須（運用のルール） | 乗っ取られると、DB の対策がすべて意味をなくす |

---

## 出典

- [S-01] Postgres 18 on Supabase の提供状況（利用者による確認、2026-12）：https://github.com/NicolaiDolmer/CyclingZone/issues/6529
- [S-02] PostgreSQL のサポート期限と Supabase の既定のバージョン：https://pulore.com/postgresql-end-of-life
- [S-03] Supabase：Row Level Security：https://supabase.com/docs/guides/database/postgres/row-level-security
- [S-04] Supabase：Securing your data：https://supabase.com/docs/guides/database/secure-data
- [S-05] Supabase：Using Custom Schemas：https://supabase.com/docs/guides/api/using-custom-schemas
- [S-06] Cloudflare：Hyperdrive の設定の作成（キャッシュの既定値）：https://developers.cloudflare.com/api/resources/hyperdrive/subresources/configs/methods/create/
- [S-07] Cloudflare：Wrangler の Hyperdrive コマンド：https://developers.cloudflare.com/workers/wrangler/commands/hyperdrive/
- [S-08] Cloudflare：Hyperdrive の対応機能：https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/
- [S-09] Cloudflare：Hyperdrive から Supabase に接続する：https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/
- [S-10] Supabase：IPv4 と IPv6 の対応：https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP
- [S-11] PostgreSQL 17：Enumerated Types：https://www.postgresql.org/docs/17/datatype-enum.html
- [S-12] Supabase：Database migrations：https://supabase.com/docs/guides/deployment/database-migrations
- [S-13] Supabase：Local development workflow：https://supabase.com/docs/guides/local-development/cli-workflows

- [S-14] Supabase：Security at Supabase：https://supabase.com/security
- [S-15] Supabase：Shared Responsibility Model：https://supabase.com/docs/guides/deployment/shared-responsibility-model
- [S-16] Supabase：Postgres SSL Enforcement：https://supabase.com/docs/guides/platform/ssl-enforcement
- [S-17] Supabase：Network Restrictions：https://supabase.com/docs/guides/platform/network-restrictions
- [S-18] Cloudflare：Hyperdrive の Firewall and networking configuration：https://developers.cloudflare.com/hyperdrive/configuration/firewall-and-networking-configuration/
- [S-19] Supabase：Enforce MFA on Organization：https://supabase.com/docs/guides/platform/mfa/org-mfa-enforcement
- [S-20] Supabase：Multi-factor Authentication（アカウント）：https://supabase.com/docs/guides/platform/multi-factor-authentication
- [S-21] Supabase：Timeouts：https://supabase.com/docs/guides/database/postgres/timeouts
- [S-22] Cloudflare：Hyperdrive の Limits：https://developers.cloudflare.com/hyperdrive/platform/limits/

S-01 と S-02 は Supabase の公式ではありません。Supabase の公式の変更履歴では、PG 18 の提供の記載を見つけられませんでした。プロジェクトを作るときに、管理画面でバージョンを確かめます。
