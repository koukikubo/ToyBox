# API 設計

| 項目 | 内容 |
|---|---|
| 版 | v0.1（ドラフト） |
| 状態 | §11 の確認待ち |
| 作成日 | 2026-12-19 |
| 工程 | 10. API 設計 |
| 入力 | [04_functional-requirements.md](./04_functional-requirements.md)、[05_non-functional-requirements.md](./05_non-functional-requirements.md)、[07_architecture.md](./07_architecture.md)（ADR-03, 04, 11, 14）、[09_exchange-workflow.md](./09_exchange-workflow.md)、[10_db-physical-design.md](./10_db-physical-design.md) |
| 次の工程 | 11. UI/UX 設計 |

## この文書の範囲

- 認証の方式（ADR-11）、API の共通の決まり、認可、エンドポイントの一覧、管理画面と画像の扱い、画面と API の側のセキュリティを決めます
- 各エンドポイントの項目の詳細（JSON の形）は、実装の工程（13）で、共有パッケージの入力チェックの定義（zod）として書きます。この文書では、何を受け取り、誰が呼べるかまでを決めます
- DB の側のセキュリティは [10 §9](./10_db-physical-design.md) で決めました

---

## 1. 前提にした事実（公式の情報）

| No | 事実 | 設計への影響 | 出典 |
|---|---|---|---|
| A-01 | Workers の無料プランは、1回の要求で使える CPU 時間が **10ms**。DB や外部の応答を待つ時間は含まない | パスワードのハッシュ化のような重い計算は、Workers ではできない（§2.1） | [S-01] |
| A-02 | OWASP は、パスワードの保存に Argon2id、または PBKDF2-HMAC-SHA256 なら **60万回**の繰り返しを推奨している | 10ms の中では、この強さに届かない | [S-02] |
| A-03 | Supabase Auth は、新しいプロジェクトでは非対称鍵で署名したトークンを発行し、公開鍵（JWKS）で検証できる。Workers の中で、WebCrypto で検証できる | API は、Supabase に問い合わせずにログインを確かめられる | [S-03][S-04] |
| A-04 | Supabase Auth の標準のメール送信は、**1時間に2通まで**で、本番向けではない。自前の SMTP を設定すると上限を変えられる | メール送信サービス（ADR-08）を、認証のメールにも使う | [S-05][S-06] |
| A-05 | Supabase Auth は、新規登録を止める設定と、サーバーから招待のメールを送る機能（`inviteUserByEmail`、秘密鍵が必要）を持つ。**登録を止めたままで招待が使えるかは、公式の文書で明記を確認できなかった** | 工程13の最初に確かめる。だめなら「作成前のフック」（A-06）で止める | [S-07][S-08] |
| A-06 | Supabase Auth の「利用者の作成前のフック」で、条件に合わない登録を拒否できる | A-05 の代わりの手段 | [S-09] |
| A-07 | Hono は、Cloudflare の公式の手順で紹介されている、Workers で動く軽いフレームワーク | API のフレームワークに使う（§3.1） | [S-10][S-11] |
| A-08 | Workers の回数の制限（Rate Limiting）の機能は、拠点ごとのおおよその制限で、厳密ではない。無料プランで使えるかは、公式の文書で明記を確認できなかった | 厳密に数える必要があるもの（PIN の失敗など）は DB で数える（§8） | [S-12] |
| A-09 | Cloudflare Access（Zero Trust）は、無料プランで50人まで使える。Access を通った要求には署名つきのトークンが付き、Workers で確かめられる | 管理画面の認証に使う（§6） | [S-13][S-14] |

---

## 2. 認証（ADR-11）

### 2.1 方式の比較

| 案 | 長所 | 短所 |
|---|---|---|
| **A. Supabase Auth（メールアドレスとパスワード）【推奨】** | パスワードのハッシュ化を Supabase の側で行う（A-01, A-02 の問題がない）。メールアドレスの確認、パスワードの再設定、スマホアプリ（React Native）向けの部品がそろっている。無料プランで使える | 認証の画面だけは、アプリから Supabase に直接つなぐ（ADR-04 の例外）。Supabase から別のサービスに移るときは、利用者の移行が必要 |
| B. 自前（パスワード） | 外部に依存しない | Workers の無料プランでは、推奨の強さでパスワードをハッシュ化できない（A-01, A-02）。再設定などを自分で作る必要があり、作り込みの誤りが事故につながる |
| C. 自前（毎回メールでコードを送る） | パスワードを持たない | ログインのたびにメールが必要。メールが届かないとログインできない。コードの総当たり対策を自分で作る必要がある |

**A を推奨します。** 子供のデータを扱うサービスで、認証を自作するのは、ひとりの開発ではリスクが大きいためです。

### 2.2 招待制の登録（FR-001, FR-006, D-036）

Supabase Auth の新規登録は**止め**、招待コードを確かめた API だけが利用者を作れるようにします。

```mermaid
sequenceDiagram
    actor P as 保護者
    participant W as 画面
    participant API as API（Workers）
    participant DB as DB
    participant SA as Supabase Auth
    P->>W: 招待コード、メールアドレス、地域、同意
    W->>API: POST /v1/signup
    API->>DB: 招待コードを確かめ、使用済みにする（1つの処理で）
    API->>SA: 招待のメールを送る（秘密鍵を使う）
    SA-->>P: メール（パスワードを決めるリンク）
    P->>W: リンクを開き、パスワードを決める
    W->>SA: パスワードを設定（メールアドレスの確認も兼ねる）
    W->>API: POST /v1/households（表示名、PIN）
    API->>DB: 家庭と保護者を作る
```

- 招待コードが正しくないとき、使用済みのとき、期限切れのときは、**同じエラー**を返します（どのコードが有効かを探られないため）
- A-05 が使えなかった場合は、登録を開けたうえで、作成前のフック（A-06）で「API が事前に登録したメールアドレス以外」を拒否します

### 2.3 ログインの確かめ方

- 画面とスマホアプリは、Supabase Auth から受け取ったアクセストークンを、`Authorization: Bearer` で API に送ります
- API は、公開鍵（JWKS）で署名と期限を確かめ、トークンの利用者 ID から保護者と家庭を引きます（A-03）
- Cookie は使いません。画面（`<domain>`）と API（`api.<domain>`）が別のホストで、スマホアプリでも同じ仕組みを使えるためです。Cookie を使わないので、CSRF（別のサイトから操作させる攻撃）の対象になりません

### 2.4 保護者モードと子供モード（FR-012, FR-013, NFR-SE-03, Q-173）

子供は保護者のスマホを使います（D-014）。ログインのトークンは保護者のものなので、**トークンだけでは、今操作しているのが保護者か子供かを区別できません**。そこで、保護者の操作には、もう1つの鍵を求めます。

| 項目 | 案 |
|---|---|
| 保護者モードの鍵 | PIN を確かめた API が発行する、短い期限の鍵。保護者の操作（承認、メッセージ、設定など）には、この鍵を必須にする |
| PIN | **4桁の数字**。登録の最後に保護者が決める。DB には、サーバーの秘密の値を混ぜたハッシュで保存する |
| 鍵の期限 | **最後の操作から30分**。過ぎたら PIN を入れ直す |
| 子供モードへの切り替え | API に知らせ、その鍵を**サーバー側で無効にする**（画面が鍵を消し忘れても使えない） |
| PIN の失敗 | **5回続けて間違えたら**、PIN では戻れなくし、パスワードでのログインを求める（DB で数える。A-08） |
| ログインの直後 | パスワードで入った直後は、保護者モードとする |
| 子供の操作 | 子供モードの操作（出品の申請、交換の申請、「いいよ」「いやだ」など）は、どの子供かを指定して呼ぶ。保護者モードの鍵があるときは拒否する（保護者が子供の代わりに操作しない。D-025） |

**この方式の限界**：4桁の PIN は、DB とサーバーの秘密の値が両方漏れれば、すぐに割り出せます。PIN の役割は「スマホを渡された子供が、保護者の操作をできないようにすること」で、外部の攻撃者への守りはパスワードとログインのトークンが担います。

### 2.5 DB への追加（10 の更新）

この章の決定に合わせて、`guardians` に次の項目を追加します（承認後に 10 と SQL の草案を更新します）。

| 項目 | 内容 |
|---|---|
| auth_user_id | Supabase Auth の利用者 ID（一意） |
| pin_hash, pin_failed_count | PIN のハッシュと、続けて間違えた回数 |
| parent_mode_session_id, parent_mode_expires_at | 有効な保護者モードの鍵（1つだけ）と期限 |
| terms_version, terms_agreed_at | 同意した利用規約の版と日時（FR-002） |

---

## 3. API の共通の決まり

### 3.1 作り

| 項目 | 方針 |
|---|---|
| フレームワーク | **Hono**（A-07）。ルーティング、CORS、入力チェックの部品がある。型を共有して、画面とスマホアプリから型つきで呼べる |
| 入力チェック | **zod** の定義を `packages/shared` に置き、画面・スマホアプリ・API で同じ定義を使う（ADR-14） |
| 業務ルール | `packages/shared` の純粋な関数（プロトタイプの `rules.ts`）を使い、DB の条件つき更新と制約で最後に守る（10 §5） |
| URL | `https://api.<domain>/v1/...`。スマホアプリは古い版が残るため、互換性のない変更は `/v2` にする |
| 形式 | JSON。日時は ISO 8601（UTC）。ID は UUID の文字列 |

### 3.2 要求

| 項目 | 方針 |
|---|---|
| ログイン | `Authorization: Bearer <アクセストークン>` |
| 保護者モード | `X-Parent-Mode: <保護者モードの鍵>` |
| 子供モード | `X-Child-Id: <子供の ID>`（その家庭の子供であることを API が確かめる） |
| 2回押し対策（T-03） | 状態を変える要求には `Idempotency-Key: <画面が作った乱数>` を付ける。同じキーの2回目は、1回目の結果を返す |
| CORS | 自分の画面のドメインだけを許可する |

### 3.3 応答とエラー

```json
{ "error": { "code": "exchange_state_conflict", "message": "この交換は、すでに別の状態になっています" } }
```

| HTTP | 使う場面 |
|---|---|
| 400 | 入力の誤り（項目ごとの理由を返す） |
| 401 | ログインしていない、トークンの期限切れ |
| 403 | 権限がない、保護者モードの鍵がない、停止中 |
| 404 | 見つからない。**見る権限のないものも 404 にする**（存在を知られないため） |
| 409 | 状態が先に進んでいた、確保できなかった（同時の操作） |
| 422 | 業務ルールに合わない（件数の上限、12歳、受け付けの停止など） |
| 429 | 回数の制限 |
| 500 | それ以外。DB のエラーの文言は返さない（10 SEC-08） |

### 3.4 一覧

- カーソル方式（最後に受け取った行の作成日時と ID を渡し、その続きを返す）。件数が増えても遅くならない（FR-032）
- 1回の件数は既定20件、最大50件（D-041）

### 3.5 新しい状態の受け取り

MVP では、画面を開いたとき、戻ってきたときに取り直します。リアルタイムの通知（WebSocket など）は使いません。保護者への知らせはメール（ADR-12）で行います。

---

## 4. 認可

### 4.1 操作する人

| 人 | 条件 |
|---|---|
| 保護者 | ログインのトークン＋保護者モードの鍵 |
| 子供 | ログインのトークン＋子供の ID（保護者モードの鍵なし） |
| 子供・保護者どちらでも | ログインのトークンだけ（一覧の表示など） |
| 運営者 | Cloudflare Access を通った要求（§6） |
| システム | 定期実行（Cron）。HTTP では呼べない |

### 4.2 すべての要求で確かめること

1. 家庭が「利用中」であること（停止中・退会は 403）
2. 対象が、自分の家庭のもの、または見てよい公開のものであること。**DB への問い合わせに、必ず自分の家庭の ID を条件として入れる**（10 SEC-06）
3. 交換は当事者の家庭だけが見られる。相手の家庭は、申請した側の保護者が承認するまで見られない（BR-23）
4. 他の家庭には、子供のニックネーム・アバター・年齢帯だけを返す。生年月は返さない（NFR-PR-07）

---

## 5. エンドポイントの一覧

「人」の列：**保**＝保護者、**子**＝子供、**両**＝どちらでも、**公**＝ログイン不要。

### 5.1 登録・アカウント

| メソッドとパス | 人 | 内容 | 要件 |
|---|---|---|---|
| GET /v1/regions | 公 | 試験地域の一覧 | BR-06 |
| POST /v1/signup | 公 | 招待コード、メールアドレス、地域、同意を受け取り、招待のメールを送る | FR-001, 002, 006 |
| POST /v1/households | 両（登録直後） | 家庭と保護者を作る（表示名、PIN） | FR-001 |
| GET /v1/me | 両 | 自分の家庭、子供、今のモード、停止の状態 | |
| POST /v1/parent-mode | 両 | PIN を確かめ、保護者モードの鍵を返す | FR-013 |
| DELETE /v1/parent-mode | 保 | 子供モードに切り替える（鍵を無効にする） | FR-012 |
| PUT /v1/me/pin | 保 | PIN を変える | |
| DELETE /v1/me | 保 | 退会。進行中の交換があれば 422 | FR-004 |
| GET /v1/invitations, POST /v1/invitations | 保 | 招待コードの一覧と発行（1家庭3つまで、14日、1回限り） | FR-006, D-040 |

### 5.2 子供

| メソッドとパス | 人 | 内容 | 要件 |
|---|---|---|---|
| GET /v1/children | 両 | 自分の家庭の子供 | |
| POST /v1/children | 保 | 作る（2歳以上12歳未満だけ） | FR-010, 011 |
| PATCH /v1/children/{id}、DELETE /v1/children/{id} | 保 | 変える、消す（進行中の交換があれば消せない） | FR-010 |

### 5.3 出品と探す

| メソッドとパス | 人 | 内容 | 要件 |
|---|---|---|---|
| GET /v1/categories、GET /v1/prohibited-items | 両 | カテゴリと禁止品の一覧 | BR-11 |
| GET /v1/listings | 両 | 公開中の出品を探す（名前、カテゴリ、状態）。自分の家庭の出品は含めない | FR-030〜032, 035 |
| GET /v1/listings/{id} | 両 | 出品の詳細 | FR-030 |
| POST /v1/images | 子 | 写真を1枚送る（§7） | FR-020, 023 |
| POST /v1/listings | 子 | 出品を申請する（写真1〜3枚、名前、カテゴリ、状態、説明、確認項目） | FR-020〜022 |
| GET /v1/my/listings | 両 | 自分の家庭の出品（状態つき） | |
| POST /v1/listings/{id}/approve、/reject | 保 | 出品の申請を承認・却下する | FR-024 |
| PATCH /v1/listings/{id} | 保 | 公開中の出品を直す（確保中は 422） | FR-025, BR-13 |
| POST /v1/listings/{id}/withdraw | 保 | 取り下げる（確保中は 422） | FR-025 |
| GET /v1/favorites、PUT /v1/favorites/{listingId}、DELETE /v1/favorites/{listingId} | 子 | お気に入り | FR-033 |

### 5.4 交換

| メソッドとパス | 人 | 内容 | 要件 |
|---|---|---|---|
| POST /v1/exchanges | 子 | 交換を申請する（出すおもちゃ、もらうおもちゃ） | FR-040, D-040 |
| GET /v1/exchanges | 両 | 自分の家庭の交換（進行中／終わったもの）。子供には子供向けの項目だけ | |
| GET /v1/exchanges/{id} | 両 | 交換の詳細、期限、終わり方の理由 | |
| POST /v1/exchanges/{id}/actions | 保・子 | 状態を変える操作（下の表）。`Idempotency-Key` が必須 | FR-041〜050, 064〜066 |
| GET /v1/exchanges/{id}/messages、POST /v1/exchanges/{id}/messages | 保 | メッセージ（成立後だけ） | FR-060〜063 |

**`actions` で受け付ける操作**（09 §2.3 の遷移と対応）

| action | 人 | 遷移 |
|---|---|---|
| own_parent_approve / own_parent_reject | 保（申請した側） | E-02 / E-03 |
| partner_child_accept / partner_child_decline | 子（申請を受けた子供本人） | E-04 / E-05 |
| partner_parent_approve / partner_parent_reject | 保（申請を受けた側） | E-08 / E-06 |
| cancel | 保（成立前は申請した側だけ） | E-07 / E-11 |
| confirm_receipt | 保 | E-09 |
| report_no_show | 保（自分が受け取りを確認していないとき） | E-12 |
| call_off（理由：写真と違う／その他） | 保 | E-13 |

1つの入口にまとめるのは、状態遷移の表（09）と、共有の業務ルールの関数（`applyExchangeAction`）にそのまま対応させるためです。

### 5.5 通報

| メソッドとパス | 人 | 内容 | 要件 |
|---|---|---|---|
| POST /v1/reports | 保 | 出品・家庭・交換・メッセージを通報する。メッセージの場合は、その時点の本文を証拠として写し取る | FR-070〜073, D-039 |

### 5.6 定期実行（HTTP ではない）

| 処理 | 間隔（案） | 内容 |
|---|---|---|
| 期限 | 15分ごと | 期限切れと自動完了（10 §5.4） |
| 通知 | 5分ごと | 送信待ちのメールを送る |
| 削除 | 1日1回 | 10 §8.1 の期限を過ぎたデータを消す・匿名化する |

---

## 6. 管理画面（FR-080〜087, NFR-SE-05）

| 項目 | 方針 |
|---|---|
| 場所 | 別のホスト（`admin.<domain>`）。API も `admin.<domain>/admin/v1/...` に分ける |
| 認証 | **Cloudflare Access** で守る（A-09）。運営者は GitHub のアカウント（2段階認証が必須。D-041）でログインする。API は Access の署名つきトークンを確かめ、`admins` に登録された人だけを通す |
| 理由 | 管理画面のログインと2段階認証を自作しなくてよい。無料プランで使える |
| 記録 | 運営者の操作と、個人情報・通報されたメッセージの閲覧は、すべて監査ログに残す（NFR-PR-06） |

| メソッドとパス | 内容 | 要件 |
|---|---|---|
| GET /admin/v1/reports、GET /admin/v1/reports/{id} | 通報の一覧と詳細 | FR-080 |
| POST /admin/v1/reports/{id}/resolve | 対応する（公開に戻す、削除、家庭の停止、通報した家庭の停止など） | FR-080, 081 |
| GET /admin/v1/reports/{id}/evidence | 通報されたメッセージの証拠を見る。**見てよい条件は法令の確認後に決める（Q-059, Q-167）。決まるまでは無効にしておく** | FR-084 |
| POST /admin/v1/households/{id}/suspend、/unsuspend、/lift-restriction | 停止、解除、「来なかった」による一時停止の解除 | FR-081, D-040 |
| GET /admin/v1/exchanges/{id} | 交換の状態と履歴 | FR-083 |
| POST /admin/v1/exchanges/{id}/cancel | 運営によるキャンセル（禁止品など） | 09 §5.3 |
| GET・POST・PATCH /admin/v1/prohibited-items | 禁止品の一覧 | FR-082 |
| PUT /admin/v1/service-switches/{key} | 受け付けの一時停止 | FR-085 |
| POST /admin/v1/invitations | 招待コードの発行（上限なし） | FR-006 |
| GET /admin/v1/audit-events | 監査ログを探す | FR-086 |

---

## 7. 画像（FR-020, FR-023, ADR-06）

| 項目 | 方針 |
|---|---|
| 加工 | スマホ側で縮小し、形式を変えて保存し直す（位置情報などを消す）。長い辺 1280px 以下 |
| 送り方 | `POST /v1/images` で API に送る。API は、大きさ（**1枚 1MB まで**）と、ファイルの先頭の内容で JPEG・WebP であることを確かめ、R2 に保存する |
| 名前 | R2 のキーは推測できない乱数（UUID） |
| 見せ方 | `img.<domain>` から配信する。**ログインなしでも、URL を知っていれば見られる**（§11 No.7） |
| 未使用の画像 | 送ったが出品に使われなかった画像は、1日後に消す |

---

## 8. 画面と API の側のセキュリティ

| No | 攻撃・リスク | 対策 |
|---|---|---|
| API-SEC-01 | ログインの総当たり | Supabase Auth の回数の制限に任せる。登録（`/v1/signup`）は、IP アドレスごとに回数を制限する |
| API-SEC-02 | PIN の総当たり | 5回続けて間違えたら、パスワードでのログインを求める（DB で数える） |
| API-SEC-03 | 招待コードを探る | 長い乱数のコード（10 の草案で8文字以上）。理由を区別しないエラー。回数の制限 |
| API-SEC-04 | 他人のデータの操作（ID の書き換え） | §4.2。認可のテストを、エンドポイントごとに用意する |
| API-SEC-05 | XSS（画面にスクリプトを埋め込む） | React の標準の表示だけを使い、HTML として埋め込まない。Content-Security-Policy で、自分のドメイン以外のスクリプトを読み込ませない |
| API-SEC-06 | トークンを盗まれる | XSS 対策（API-SEC-05）。アクセストークンの期限は短く（Supabase の既定の1時間）、ログアウトで無効にする |
| API-SEC-07 | 大量の要求 | 回数の制限（下の表）。厳密に数えるものは DB で、それ以外は Workers の機能で（A-08。工程13で使えるか確かめる） |
| API-SEC-08 | 嫌がらせの申請・通報・メッセージ | 回数の制限と、件数の上限（D-040）。通報の悪用は運営が停止できる |
| API-SEC-09 | 情報の漏れ | 見る権限のないものは 404。エラーに内部の情報を出さない。応答に必要な項目だけを入れる |
| API-SEC-10 | 画像に悪意のあるファイルを混ぜる | 大きさと形式の確認（§7）。画像は別のホストから配信し、画面と同じホストで開かせない |

**回数の制限（案）**

| 操作 | 上限 |
|---|---|
| 登録（`/v1/signup`） | 1つの IP アドレスから1時間に5回 |
| 交換の申請 | 1家庭で1時間に20回 |
| メッセージ | 1家庭で1時間に60通 |
| 通報 | 1家庭で1日に10件 |
| 写真の送信 | 1家庭で1時間に30枚 |
| それ以外 | 1家庭で1分に120回 |

---

## 9. 秘密情報の追加（10 §9.4 の更新）

| 秘密情報 | 使う場所 | 置き場所 |
|---|---|---|
| Supabase の秘密鍵（secret key） | 招待のメールを送る（§2.2） | Workers の秘密の設定だけ |
| Supabase の公開用の鍵（publishable key） | 画面とスマホアプリからのログイン | 画面のコードに含める（公開されてよい鍵。データは `app` スキーマにあり、この鍵では読めない） |
| 保護者モードの鍵と PIN のハッシュに使う秘密の値 | API | Workers の秘密の設定だけ |

10 §9.4 で「使わない」としていた Supabase の鍵のうち、上の2つは使うことになります。承認後に 10 を更新します。

---

## 10. この設計で解決する未決定事項

| No | 内容 | この設計での扱い |
|---|---|---|
| Q-008 | 認証方式 | Supabase Auth（§2.1） |
| Q-173 | 子供モードから戻る方法 | 4桁の PIN（§2.4） |
| Q-077 | 通知の手段 | メール（ADR-12。変更なし） |
| Q-186 | その場で取りやめる理由 | 写真と違う／その他（10 の DB の値） |
| Q-020 | 出品の却下の理由の伝え方 | 家庭の中のことなので、理由は記録しない（§11 No.10） |
| Q-059, Q-167 | 運営が通報されたメッセージを見る条件 | **未決定のまま**。入口だけ作り、決まるまで無効にする |

---

## 11. 確認していただきたいこと

| No | 項目 | 提案 | 理由 |
|---|---|---|---|
| 1 | 認証の方式 | Supabase Auth（メールアドレスとパスワード） | Workers の無料プランでは、パスワードを安全にハッシュ化できない（A-01, A-02）。認証の自作は事故のリスクが大きい |
| 2 | 招待制の作り方 | Supabase の新規登録を止め、招待コードを確かめた API だけが招待のメールを送る。工程13の最初に動くか確かめる（A-05） | 招待コードなしで利用者を作れないようにする |
| 3 | 認証の画面だけ Supabase に直接つなぐ | ADR-04 の例外とし、公開用の鍵を画面に含める | 認証の画面を API で中継するのは過剰。データは `app` スキーマにあり、この鍵では読めない |
| 4 | 保護者モード | 4桁の PIN、最後の操作から30分、5回間違えたらパスワードでのログイン、子供モードに切り替えたら鍵を無効にする | 子供が保護者の操作をできないことを、サーバー側でも守る（NFR-SE-03） |
| 5 | フレームワークと URL | Hono と zod。URL は `/v1` から始める | 公式の手順がある。スマホアプリの古い版に対応できる |
| 6 | 管理画面の認証 | Cloudflare Access（無料）で守り、GitHub の2段階認証でログインする | 管理画面の認証を自作しなくてよい |
| 7 | 画像の見せ方 | 推測できない URL で、ログインなしでも見られる配信にする | ログインを確かめて配信すると、要求の回数が無料枠（1日10万）を圧迫する。写真には顔などが写らないよう確認項目がある（FR-021） |
| 8 | 「対象年齢で探す」（FR-031） | **MVP では外す**（名前・カテゴリ・状態で探す） | 出品に対象年齢の項目がない。小さい子供に対象年齢を選ばせるのは難しい。入れる場合は、保護者が承認するときに選ぶ方法がある |
| 9 | 回数の制限 | §8 の表の値 | 嫌がらせと、無料枠を使い切らせる攻撃を防ぐ |
| 10 | 出品の却下の理由（Q-020） | 理由は記録しない | 却下するのは同じ家庭の保護者で、子供には直接伝えられる |

---

## 出典

- [S-01] Cloudflare：Workers の Limits：https://developers.cloudflare.com/workers/platform/limits/
- [S-02] OWASP：Password Storage Cheat Sheet：https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- [S-03] Supabase：Introducing JWT Signing Keys：https://supabase.com/blog/jwt-signing-keys
- [S-04] Supabase：JavaScript API Reference（getClaims）：https://supabase.com/docs/reference/javascript/auth-getclaims
- [S-05] Supabase：Send emails with custom SMTP：https://supabase.com/docs/guides/auth/auth-smtp
- [S-06] Supabase：Auth rate limits：https://supabase.com/docs/guides/auth/rate-limits
- [S-07] Supabase：Send an email invite link（inviteUserByEmail）：https://supabase.com/docs/reference/javascript/v1/auth-admin-inviteuserbyemail
- [S-08] Supabase の招待の実装についての議論：https://github.com/orgs/supabase/discussions/6055
- [S-09] Supabase：Before User Created Hook：https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook
- [S-10] Hono：Cloudflare Workers：https://hono.dev/getting-started/cloudflare-workers
- [S-11] Cloudflare：Hono のフレームワークの手順：https://developers.cloudflare.com/workers/frameworks/framework-guides/hono/
- [S-12] Cloudflare：Workers の Rate Limiting：https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- [S-13] Cloudflare：Zero Trust の料金（無料プラン50人まで）：https://www.cloudflare.com/plans/sase-zero-trust.md
- [S-14] Cloudflare：Access の JWT の検証：https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
