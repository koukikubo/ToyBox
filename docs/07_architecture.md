# システムアーキテクチャ設計

| 項目 | 内容 |
|---|---|
| 版 | v0.2 |
| 作成日 | 2026-12-19 |
| 更新 | 2026-12-19：バックエンドを Rails から「Cloudflare Workers ＋ Supabase（無料）」に変更（D-037）。v0.1 の ADR-03〜05・07・11 を置き換え |
| 工程 | 6. システムアーキテクチャ設計 |
| 入力 | [04_functional-requirements.md](./04_functional-requirements.md)、[05_non-functional-requirements.md](./05_non-functional-requirements.md)、[06_mvp-scope.md](./06_mvp-scope.md)、引継書 §6〜§8 |
| 次の工程 | 7. DB 論理設計 |

## 方針（D-037）

> **無料で始め、耐えられなくなったら移行する。** 画面・API・将来のスマホアプリを TypeScript でそろえ、API の作りを守ることで、中身を後から入れ替えられるようにする。

- 料金や仕様は、2026-12-19 時点で公式ページを検索して確認したものです。**変わる可能性があるため、契約・実装の前に公式ページで再確認してください**
- 根拠の URL は末尾の「参照した公式情報」にまとめています（[S-xx]）

---

## 1. 全体構成

```
 保護者のスマホ（PWA）              将来：スマホアプリ（React Native）
        │                                   │
        ▼                                   ▼
 ┌────────────────────────── Cloudflare ──────────────────────────┐
 │ app.<domain>  静的ファイル配信（Workers の静的アセット）        │
 │               Next.js を静的出力したもの（ADR-01, 02）          │
 │ api.<domain>  API（Workers、TypeScript）（ADR-03）              │
 │               ├─ Cron Triggers：期限切れ、メッセージ削除（ADR-05）│
 │               └─ Hyperdrive 経由で PostgreSQL に接続（ADR-04）  │
 │ img.<domain>  画像（Workers KV。API から配る）（ADR-06、D-067）│
 └────────────────────────────────────────────────────────────────┘
                    │
                    ▼
        Supabase（東京リージョン）PostgreSQL（ADR-04）

 GitHub Actions：デプロイ、毎日のデータベースバックアップ → R2（暗号化）（ADR-07）
 外部サービス：メール送信（ADR-08）、監視（ADR-09）
```

---

## 2. 技術選定の記録（ADR）

### ADR-01：フロントエンドは Next.js の静的出力（Static Export）とする（v0.1 から変更なし）

| 選択肢 | メリット | デメリット |
|---|---|---|
| **(a) 静的出力（採用）** | サーバーを持たないので、費用と運用の手間が最小。静的ファイルの配信は無料・無制限 [S-08] | Server Actions、Cookie や Request に依存する Route Handler、`generateStaticParams()` のない動的ルートなどが使えない [S-05]。`/toys/123` のような URL は工夫が必要（例：`/toys?id=123`） |
| (b) サーバーで動かす | Next.js の機能をすべて使える | 構成が複雑になる。処理が API と Next.js の2か所に分かれる |

**スマホアプリについて**：Next.js の画面のコードは React Native ではそのまま使えません。共有できるのは、型、API の呼び出し、入力チェック、業務ルールです（ADR-14）。

### ADR-02：フロントエンドの配信は Cloudflare Workers の静的アセットとする（v0.1 から変更なし）

Cloudflare は新しいプロジェクトに Pages ではなく Workers を勧めており、新機能も Workers に集中している [S-03][S-06]。静的アセットへのリクエストは無料・無制限 [S-08]。

### ADR-03：API は Cloudflare Workers 上に TypeScript で作る（v0.1 の Rails から変更）

| 項目 | 内容 |
|---|---|
| 選択肢 | (a) Cloudflare Workers（TypeScript） (b) Rails 8.1 を Lightsail で動かす（v0.1 の案） (c) Supabase の機能（自動生成 API と行単位のアクセス制御）だけで作る |
| 採用 | **(a)** |

| 選択肢 | メリット | デメリット |
|---|---|---|
| **(a) Workers** | 無料プランで1日10万リクエスト [S-09]。画面・API・スマホアプリを TypeScript でそろえられる。認可をすべて API で確かめられる（NFR-SE-02） | 無料プランの CPU 時間は1リクエストあたり10ms（データベースの待ち時間は含まない）[S-20]。重い処理（画像の加工など）はできない。認証やバックグラウンド処理を自分で組む部分が Rails より多い |
| (b) Rails | 認証の土台や Solid Queue が標準で用意されている | サーバー代がかかる（Lightsail で月 $7 から [S-14]）。Rails 8.1 のセキュリティ修正は 2027-10-10 まで [S-01] |
| (c) Supabase のみ | 作る量が最も少ない | 画面から直接データベースを操作するため、アクセス制御の設定を1つ誤ると子供の情報が漏れる。交換の状態遷移のような複雑な業務ルールを、データベースの関数で書く必要がある |

**フレームワーク**：Workers 上で使う Web フレームワークは、実装の前に Cloudflare の公式ドキュメントで確認して選びます。

### ADR-04：データベースは Supabase の PostgreSQL（無料プラン、東京リージョン）を「データベースとしてだけ」使う

| 項目 | 内容 |
|---|---|
| 採用理由 | PostgreSQL なので、外部キー、一意制約、トランザクションなど、これまでの DB の設計方針（NFR-DI）をそのまま使える。東京リージョンを選べる [S-22]。移行するときにデータを持っていきやすい |
| 使い方 | 画面やアプリから Supabase に直接アクセスしない。**すべて API（ADR-03）を通す**。API からは Hyperdrive で接続する（無料プランで使える。1日10万クエリまで）[S-21] |
| 無料プランの制約 | データベースは 500MB まで。**1週間利用がないと一時停止**される。**自動バックアップがない** [S-19] |
| 制約への対策 | 一時停止：試験運用中は毎日使われる想定。止まったら気づけるよう監視する（ADR-09）。バックアップ：ADR-07 で自前で取る |
| 他の候補 | Neon：日本に一番近いリージョンがシンガポール [S-23]。Firebase：外部キーや一意制約を持てない方式で、NFR-DI-05 を満たせない |

### ADR-05：定期的な処理は Workers の Cron Triggers で行う（v0.1 の Solid Queue から変更）

| 項目 | 内容 |
|---|---|
| 対象 | 期限切れの判定（FR-049）、メッセージの削除（FR-067）、通知メールの送信の再試行 |
| 方式 | Cron Triggers で定期的に API の処理を呼び出す。Cron Triggers は Workers だけの機能 [S-06] |
| 要確認 | 無料プランでの Cron Triggers の数や実行の制限は、実装の前に公式ドキュメントで確認する |
| 注意 | 1回の実行で処理しきれない件数にならないよう、少しずつ処理する作りにする（10ms の CPU 制限） |

### ADR-06：画像は Cloudflare Workers KV に保存し、加工はスマホ側で行う（D-067 で R2 から変更）

| 項目 | 内容 |
|---|---|
| 保存 | Workers KV。カードの登録なしで使える。無料枠は保存 1GB、1日に読み取り10万回・書き込み1,000回・削除1,000回（https://developers.cloudflare.com/kv/platform/limits/ ）。（変更前：R2。10GB まで無料だが、カードの登録を求められることがある [S-07]） |
| 加工 | Workers では重い処理ができないため、**スマホ側で縮小・再変換してから送る**。再変換により、位置情報などのメタデータも取り除かれる想定。サーバー側では、ファイルの種類とサイズを確かめる |
| 要確認 | スマホ側の再変換で、位置情報が確実に取り除かれるかを、実装時に iPhone と Android の実機で確かめる（FR-023） |
| 公開の制御 | 非公開になった出品（D-019）の画像に外部からアクセスできないようにする。方式は工程10で決める |

### ADR-07：バックアップは GitHub Actions で毎日取り、R2 に暗号化して保存する（v0.1 から変更）

| 項目 | 内容 |
|---|---|
| 要件 | RPO 24時間（D-031）／別の場所に暗号化して14日保存（NFR-AV-05）／3か月に1回の復元訓練（NFR-AV-06） |
| 方式 | GitHub Actions の定期実行で、PostgreSQL のダンプを毎日取り、暗号化して R2 のバックアップ用バケットに保存する。14日を過ぎたものは自動で削除する |
| 理由 | Supabase の無料プランには自動バックアップがないため [S-19] |
| **実装（D-060）** | `.github/workflows/backup.yml`。Supabase の公式の手順（`supabase db dump` でロール・定義・データの3つ）で書き出し、データから `app.messages` を除く。`age` の**公開鍵**で暗号化する（秘密鍵は開発者の手元だけ）。R2 の非公開のバケットに置き、14日の削除は R2 のライフサイクルのルールで行う。GitHub Actions は IPv6 で接続できないため、Supabase の**セッションプーラー**（IPv4）を使う。設定と復元の手順は [14_operations.md](./14_operations.md) |

### ADR-08：メールは使わない（D-051。D-050 の Resend は取り消し）

**決定（D-051）**：独自ドメインを買わない（費用0円）ため、利用者にメールを送れない（Resend は確認したドメインが必要。Supabase Auth の標準の送信はプロジェクトのメンバーにしか届かない）。ログインはパスキー、知らせはアプリの中の通知（ADR-12）にする。以下は D-050 の時点の記録

（D-050 の時点）

選ぶ基準：無料枠、日本の携帯キャリアのメールへの届きやすさ、送信ドメインの認証（SPF・DKIM・DMARC）への対応。Workers から API で呼び出せること。

**決定（D-050）**：**Resend の無料プラン**（月3,000通、1日100通。Supabase Auth の SMTP にも使う）。Cloudflare のメール送信は、無料プランでは自分のアカウントで確認したアドレスにしか送れず、利用者に送るには Workers の有料プランが要るため選ばない。日本の携帯キャリアのメールへの届きやすさは、検証環境で確かめる

### ADR-09：監視（D-055 で決定）

**実装（D-060）**：API の `GET /health`（DB まで届くかを確かめる）を、`.github/workflows/health.yml` が15分ごとに呼ぶ。手順は [14_operations.md](./14_operations.md) §1。

**決定（D-055）**：新しいサービスには登録しない。死活監視は GitHub Actions の定期実行で API の `/health` を呼び、失敗したら GitHub の通知で知る（定期実行は数分〜十数分遅れることがある）。エラーは Cloudflare の Workers のログで見る。以下は決める前の方針

外部の死活監視とエラーの収集に、無料枠のあるサービスを使う。**Supabase の一時停止**と、**無料枠の使用量**（ADR-13 の移行条件）も確認できるようにする。

### ADR-10：独自ドメインは持たず、Cloudflare の無料のアドレスを使う（D-051 で変更）

画面は `○○.pages.dev`、API は `○○.workers.dev`。**（D-061）画面も Workers の静的アセット（ADR-02）で配るため、画面も `toy-web.<アカウント>.workers.dev`**。写真は API から配る（`GET /images/:key`。置き場の Workers KV には公開の URL がないため。D-067）。パスキーはアドレスに結びつくため、**後で独自ドメインに移ると、パスキーの登録し直しが必要**になる。

（v0.1 の案）`app.<domain>`、`api.<domain>`、`img.<domain>`。Workers の独自ドメインには、Cloudflare のネームサーバーが必要 [S-06]。

### ADR-11：認証の方式は、工程10（API 設計）で決める（v0.1 から変更）

| 項目 | 内容 |
|---|---|
| 要件 | メールアドレスの確認（FR-001）、招待コード（FR-006）、子供モードの確認（FR-013）、管理画面の2段階認証（NFR-SE-05）。**Web と将来のスマホアプリの両方で使えること** |
| 候補 | (a) Supabase の認証機能を使い、API で確認する (b) API に自前で作る |
| 判断の観点 | (a) はメール確認やパスワード再設定を作らずに済む。ただし、Web でログイン情報をブラウザのどこに保存するか（悪意のあるスクリプトに盗まれにくい方法か）を確認する必要がある。スマホアプリでは、端末の安全な保存領域に保存する |
| **変更（D-051）** | ログインは**パスキー**（Supabase Auth のパスキー。ベータ）。パスワードとメールでの確認・再設定は使わない。なくしたときは復旧コード。詳細は [11_api-design.md](./11_api-design.md) §2.0 |
| **決定（D-043）** | **(a) Supabase Auth**。Workers の無料プランではパスワードを推奨の強さでハッシュ化できないため。認証の画面だけは Supabase に直接つなぐ（ADR-04 の例外）。Web ではトークンをブラウザに保存し、XSS 対策と Content-Security-Policy で守る。詳細は [11_api-design.md](./11_api-design.md) §2 |

### ADR-12：通知はアプリの中で見せ、Web Push は後から追加する（D-051 で変更）

メールは使わない（ADR-08）。通知はアプリの中の一覧と未読の数で見せる。期限の毎日のリマインドは、Web Push（無料で送れる）として後で追加する。

iPhone では、ホーム画面に追加した Web アプリでだけ Web Push を使える [S-17][S-18]。

### ADR-13：無料の構成から移行する条件を先に決めておく（新規）

| 条件（どれか1つ） | 最初の対応 |
|---|---|
| データベースが 400MB を超えた（上限 500MB の8割） | Supabase の有料プランに上げる |
| Workers のリクエスト、または Hyperdrive のクエリが、1日の上限の7割に達した日がある | Workers の有料プランに上げる |
| CPU 時間の制限によるエラーが出る | Workers の有料プランに上げる（CPU 時間の上限が上がる [S-20]） |
| Supabase の一時停止が起きた | 有料プランに上げる（有料プランは一時停止されない [S-19]） |
| 時点を指定した復元（PITR）が必要になった | Supabase の有料プランと、PITR のオプションを検討する |

**最初は同じサービスの有料プランに上げる**のが、変更が最も少ない方法です。専用のサーバーや別の言語の API への移行は、それでも足りないときに検討します。

### ADR-14：1つのリポジトリで、画面・API・共有コードを分けて管理する（新規）

```
apps/
  web/      Next.js（静的出力）
  api/      Cloudflare Workers の API
  (mobile/) 将来：React Native
packages/
  shared/   型、入力チェック、業務ルール、API の呼び出し
```

画面のコードと、それ以外（型、入力チェック、業務ルール）を分けておくことで、React Native に移るときに共有できる部分を増やします。

---

## 3. API の内部構成（モジュラーモノリス）

引継書 §8 の考え方を、TypeScript の API でも守ります。

| モジュール | 主な責務 | 関係する FR |
|---|---|---|
| Authentication | ログイン、招待コード、子供モードの確認 | FR-001〜FR-003, FR-006, FR-012, FR-013 |
| Accounts | 保護者の情報、退会、退会後の削除 | FR-004, FR-005 |
| ChildProfiles | 子供プロフィール、年齢の制限 | FR-010, FR-011 |
| Listings | 出品、保護者の承認、画像、禁止品の確認 | FR-020〜FR-026 |
| Search | 一覧、Level 1 の検索、ページ分け、お気に入り | FR-030〜FR-035 |
| Exchanges | 申請、承認、子供の同意、成立と確保、キャンセル、期限切れ、状態の履歴 | FR-040〜FR-051 |
| Messaging | 保護者どうしのメッセージ、削除 | FR-060〜FR-067 |
| Notifications | メールでの通知 | FR-090, FR-091 |
| Moderation | 通報、自動で非公開、禁止品の一覧、アカウント停止 | FR-070〜FR-074, FR-080〜FR-082, FR-084, FR-085 |
| Audit | 監査ログ | FR-110〜FR-113 |

**ルール**：他のモジュールのテーブルを直接書き換えない。他のモジュールの処理は、そのモジュールが公開する処理を通して呼ぶ。

**商品マスタ（Catalogs）**：MVP では作らず、カテゴリだけを持つことを提案します（工程7で確定）。

---

## 4. 環境

| 環境 | 内容 | 費用 |
|---|---|---|
| 開発 | 各自の PC。PostgreSQL は Docker で動かす | 0円 |
| 本番 | §1 の構成 | §5 |
| 検証 | Supabase の2つ目の無料プロジェクト（無料プランは2つまで有効にできる [S-19]）と、Workers の別の環境（`--env staging`。手順は [15_deploy.md](./15_deploy.md)。D-061 で、本番より先に作る） | 0円 |

---

## 5. 月額費用（Phase 1）

| 項目 | 費用 |
|---|---|
| Cloudflare Workers（静的アセット・API）、Hyperdrive、Workers KV（写真。D-067） | 無料枠の範囲で0円 [S-07][S-08][S-09][S-21] |
| Supabase | 無料プランで0円 [S-19] |
| GitHub Actions | バックアップとデプロイ。無料枠の範囲で使う |
| メール送信 | 使わない（D-051） |
| 監視 | 無料枠のあるサービスを選ぶ |
| ドメイン | 買わない。Cloudflare の無料のアドレスを使う（D-051） |

**0円**で始める（D-051：1円もかけない）。

---

## 6. 非機能要件への影響

| 項目 | 影響 |
|---|---|
| 稼働率 月99%（D-031） | 無料プランには稼働の保証（SLA）がない。試験運用ではこのリスクを受け入れ、ADR-13 の条件で有料プランに移る |
| RPO 24時間（D-031） | ADR-07 の毎日のバックアップで満たす |
| 費用（NFR-CO-02） | 月額 2,000円程度の目標に対し、ドメイン代を除いて0円の見込み |
| 画像の位置情報の削除（FR-023） | スマホ側での再変換に頼るため、実機での確認が必要（ADR-06） |

---

## 参照した公式情報（2026-12-19 に検索）

| ID | 内容 | URL |
|---|---|---|
| S-01 | Ruby on Rails のメンテナンス方針 | https://rubyonrails.org/maintenance |
| S-03 | Next.js を Cloudflare Workers で動かす | https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/ |
| S-05 | Next.js の静的出力（Static Exports） | https://nextjs.org/docs/app/guides/static-exports |
| S-06 | Pages から Workers への移行 | https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/ |
| S-07 | Cloudflare R2 の料金 | https://developers.cloudflare.com/r2/pricing/ |
| S-08 | Workers の静的アセットの料金と制限 | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| S-09 | Workers の制限 | https://developers.cloudflare.com/workers/platform/limits/ |
| S-14 | Lightsail のインスタンスのプラン | https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-bundles.html |
| S-17 | Web Push for Web Apps on iOS and iPadOS（WebKit） | https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/ |
| S-18 | Web アプリとブラウザでの Web Push（Apple Developer） | https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers |
| S-19 | Supabase の料金 | https://supabase.com/pricing |
| S-20 | Workers の料金 | https://developers.cloudflare.com/workers/platform/pricing/ |
| S-21 | Hyperdrive の FAQ | https://developers.cloudflare.com/hyperdrive/reference/faq/ |
| S-22 | Supabase のリージョン | https://supabase.com/docs/guides/platform/regions |
| S-23 | Neon と Supabase の無料プランの比較（Neon のガイド） | https://neon.com/guides/neon-vs-supabase-free-plan |
