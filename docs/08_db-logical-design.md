# DB 論理設計

| 項目 | 内容 |
|---|---|
| 版 | v0.2 |
| 状態 | §6 の7項目を開発者が承認（D-038, D-039、2026-12-19） |
| 作成日 | 2026-12-19 |
| 工程 | 7. DB 論理設計 |
| 入力 | [04_functional-requirements.md](./04_functional-requirements.md)、[05_non-functional-requirements.md](./05_non-functional-requirements.md)、[06_mvp-scope.md](./06_mvp-scope.md)、[07_architecture.md](./07_architecture.md)（PostgreSQL。D-037） |
| 次の工程 | 8. 交換ワークフロー・状態遷移設計 → 9. DB 物理設計 |

## この文書の範囲

- **何を、どの単位で、どんな関係と決まりで持つか**を決めます
- データ型、インデックス、テーブルの分割方法などは、工程9（物理設計）で決めます
- 交換の状態の一覧と遷移の条件は、工程8で確定します。ここでは、状態を記録する入れ物だけを決めます
- 認証の情報（パスワードなど）は、認証の方式（ADR-11、工程10）が決まってから追加します

---

## 1. 引継書のテーブル候補との対応

| 引継書 §9.1 の候補 | この設計での扱い | 理由 |
|---|---|---|
| accounts | **households（家庭）** と **guardians（保護者）** に分ける | 交換の当事者は「家庭」。将来、1つの家庭に保護者を2人登録できるようにするため（§6 No.1） |
| child_profiles | child_profiles | |
| categories | categories | |
| brands, toy_catalogs, toy_aliases | **MVP では作らない** | 商品マスタは検索を強化する段階で導入する（07 §3） |
| listings, listing_images | listings, listing_images | |
| favorites | favorites | |
| wishlists | **作らない** | D-026 |
| exchange_requests, exchange_items | exchanges, exchange_items | 申請と成立後を、1つの「交換」として状態で管理する |
| exchange_approvals | **exchange_events にまとめる** | 承認・「いいよ」「いやだ」・キャンセルなどは、すべて「状態を変えた出来事」として1か所に記録する（§6 No.2） |
| exchange_events | exchange_events | |
| shipments | **作らない** | 手渡しのみ（D-023） |
| reports | reports | |
| audit_events | audit_events | |
| （なし） | **listing_reservations**（新規） | 二重成立をデータベースの制約で防ぐ（§6 No.3） |
| （なし） | messages、report_message_evidence（新規） | 保護者どうしのメッセージ（D-009）と、通報時の証拠（§6 No.4） |
| （なし） | regions、invitations、prohibited_items、notification_outbox、service_switches、admins（新規） | 試験地域、招待制、禁止品、メール通知、一時停止、運営者 |

---

## 2. ER 図

```mermaid
erDiagram
    regions ||--o{ households : "属する"
    households ||--|{ guardians : "保護者"
    households ||--o{ child_profiles : "子供"
    households ||--o{ invitations : "発行"
    guardians |o--o| invitations : "使用"
    child_profiles ||--o{ listings : "出品"
    categories ||--o{ listings : "分類"
    listings ||--o{ listing_images : "画像"
    child_profiles ||--o{ favorites : "すき"
    listings ||--o{ favorites : ""
    child_profiles ||--o{ exchanges : "申請する子供"
    child_profiles ||--o{ exchanges : "申請を受ける子供"
    exchanges ||--|{ exchange_items : "対象"
    listings ||--o{ exchange_items : ""
    exchanges ||--|{ exchange_events : "履歴"
    exchanges ||--o{ exchange_receipts : "受け取りの確認"
    exchanges ||--o{ listing_reservations : "確保"
    listings ||--o| listing_reservations : ""
    exchanges ||--o{ messages : "メッセージ"
    households ||--o{ reports : "通報する"
    reports ||--o{ report_message_evidence : "証拠"
    households ||--o{ notification_outbox : "通知"
```

---

## 3. エンティティの定義

「区分」は、その項目を誰に見せてよいかを表します（§4）。

### 3.1 利用者

#### regions（試験地域）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| name | 地域の名前（市区町村の単位） | 公開 |
| is_active | 受け付け中か | 運営 |

根拠：BR-06、NFR-EX-03、NFR-PR-08

#### households（家庭）

交換の当事者の単位です。

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| region_id | 住んでいる地域 | 当事者（相手には地域名だけを見せる） |
| display_name | 表示名（例：「たろうさんのおうち」） | 当事者 |
| status | 利用中／停止中／退会 | 運営 |
| suspended_at, withdrawn_at | 停止・退会の日時 | 運営 |
| invited_by_invitation_id | どの招待で入ったか（FR-006） | 運営 |
| created_at | | 運営 |

#### guardians（保護者）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| household_id | 所属する家庭 | — |
| email | ログインと通知に使う | **本人・運営のみ** |
| email_verified_at | メールアドレスを確認した日時（D-036） | 本人・運営 |
| created_at | | 運営 |

**MVP の決まり**：1つの家庭に保護者は1人（§6 No.1）。

#### child_profiles（子供プロフィール）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| household_id | | — |
| nickname | ニックネーム（本名は持たない。BR-05） | 公開（試験地域内） |
| birth_month | 生年月 | **本人の家庭・運営のみ**（他の家庭には年齢帯だけを見せる。NFR-PR-07） |
| avatar | アバター（顔写真は持たない） | 公開 |
| status | 利用中／削除済み | — |
| created_at | | 運営 |

#### invitations（招待コード）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| code | 招待コード（推測されにくいもの） | 発行者 |
| issued_by_household_id | 発行した家庭（運営者が発行した場合は空） | 運営 |
| issued_by_admin_id | 発行した運営者 | 運営 |
| used_at | 使われた日時 | 運営 |
| expires_at | 有効期限 | 発行者 |

**決まり**：1つの招待コードは1回だけ使える（案。発行数の上限は工程8で決める）。

### 3.2 出品

#### categories（カテゴリ）

id、name、sort_order。

#### listings（出品）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| household_id | 出品した家庭 | — |
| child_profile_id | 出品した子供 | 公開（ニックネームとして） |
| category_id | | 公開 |
| name | おもちゃの名前 | 公開 |
| condition | 状態（ほとんど新しい／きれい／使った跡がある） | 公開 |
| description | 説明（傷・汚れ・欠品） | 公開 |
| status | 承認待ち／公開中／確保中／非公開（確認中）／交換済み／却下／取り下げ（工程8で確定） | 状態による |
| published_at, hidden_at など | 状態が変わった日時 | 運営 |
| created_at, updated_at | | 運営 |

**価格の項目は持たない**（BR-14）。

#### listing_images（出品の画像）

| 項目 | 説明 |
|---|---|
| id | |
| listing_id | |
| object_key | Workers KV（D-067）に保存した画像のキー。**画像そのものは DB に入れない**（引継書 §9.2） |
| position | 表示順 |
| width, height | |

位置情報を取り除いた画像だけを保存します（FR-023、ADR-06）。

#### prohibited_items（禁止品）

id、name、description、is_active、updated_by_admin_id。根拠：D-016、FR-082

### 3.3 探す

#### favorites（お気に入り）

child_profile_id、listing_id、created_at。**同じ子供が同じ出品を2回登録できない**。

### 3.4 交換

#### exchanges（交換）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| requester_household_id, requester_child_id | 申請した家庭と子供 | 当事者 |
| partner_household_id, partner_child_id | 申請を受けた家庭と子供 | 当事者 |
| status | 状態（工程8で確定） | 当事者 |
| step_deadline_at | 今の段階の期限（BR-27） | 当事者 |
| established_at, ended_at | 成立・終了の日時 | 当事者 |
| ~~version~~ | 工程9で不要と判断（状態の条件つき更新で検出する。10 §5.2、D-041） | — |
| created_at | | — |

**決まり**：申請した家庭と、申請を受けた家庭は別の家庭（BR-21）。

#### exchange_items（交換の対象）

| 項目 | 説明 |
|---|---|
| exchange_id | |
| listing_id | |
| side | 「申請した子供が出す」か「申請した子供がもらう」か |

**決まり**：同じ交換に同じ出品を2回入れられない。どちらの側も1つ以上（BR-21）。

#### exchange_events（交換の出来事）

承認、却下、「いいよ」「いやだ」、成立、キャンセル、取りやめ、受け取りの確認、来なかった報告、期限切れ、無効化を、すべてここに記録します。

| 項目 | 説明 |
|---|---|
| id | |
| exchange_id | |
| action | 出来事の種類 |
| from_status, to_status | 前と後の状態 |
| actor_household_id | 操作した家庭（システムの場合は空） |
| actor_mode | 保護者モード／子供モード／システム |
| actor_child_id | 子供モードのときの子供 |
| idempotency_key | 同じ操作を2回受けたことを見分けるキー（FR-050） |
| occurred_at | |

**決まり**：追記だけで、書き換えない（FR-051）。同じ idempotency_key は1回だけ記録できる。

#### exchange_receipts（受け取りの確認）

exchange_id、household_id、confirmed_at。**同じ家庭が同じ交換を2回確認できない**。双方の確認がそろったら完了（BR-35）。

#### listing_reservations（出品の確保）

| 項目 | 説明 |
|---|---|
| listing_id | **一意**（1つの出品を確保できるのは、同時に1つの交換だけ） |
| exchange_id | 確保している交換 |
| reserved_at | |

交換の成立時に、対象の出品すべてについて1つの処理の中で行を作ります。1つでも作れなければ、成立させません（BR-25）。交換が終わったら行を消します。

**この表の目的**：アプリの処理に誤りがあっても、同時に2つの交換が成立したりしても、**データベースの一意制約が二重成立を必ず止める**ようにするためです（NFR-DI-01, NFR-DI-05）。

### 3.5 メッセージ

#### messages（保護者どうしのメッセージ）

| 項目 | 説明 | 区分 |
|---|---|---|
| id | | — |
| exchange_id | | 当事者 |
| sender_household_id | | 当事者 |
| body | 本文（文字のみ。D-029） | **当事者のみ**（運営は通報時の証拠だけを見る。Q-059） |
| sent_at | | 当事者 |

**決まり**：交換が終わったら、その交換のメッセージをすべて物理削除する（D-011）。例外は作らない（§6 No.4）。

### 3.6 安全・運営

#### reports（通報）

| 項目 | 説明 |
|---|---|
| id | |
| reporter_household_id | 通報した家庭 |
| target_type | 出品／家庭／交換／メッセージ |
| target_id | |
| category | 種類（子供の顔や個人情報、禁止品、写真と違う、メッセージでの禁止行為、その他）。重大な種類かどうかを含む（Q-175） |
| note | 補足 |
| status | 受付／確認中／対応済み |
| resolved_at, resolution | 対応した日時と内容 |
| created_at | |

**決まり**：同じ家庭が同じ対象を2回通報しても、1件として数える（BR-41）。

#### report_message_evidence（通報されたメッセージの証拠）

| 項目 | 説明 |
|---|---|
| report_id | |
| original_sender_household_id | |
| body | 通報の時点で写し取った本文 |
| sent_at | |

**決まり**：通報の対応が終わってから30日後に物理削除する（NFR-PR-01）。

#### admins（運営者）

id、email、二段階認証の設定、created_at。保護者とは別の認証（NFR-SE-05）。

#### service_switches（受け付けの一時停止）

新規登録・出品・交換申請を、それぞれ止めるかどうか（FR-085, NFR-AV-07）。変更した運営者と日時を持つ。

#### notification_outbox（メール通知の送信待ち）

| 項目 | 説明 |
|---|---|
| id | |
| guardian_id | 送り先 |
| template | 通知の種類 |
| payload | 本文に差し込む値（メッセージの本文は入れない） |
| status | 送信待ち／送信済み／失敗 |
| attempts, next_attempt_at | 再試行 |
| created_at, sent_at | |

**目的**：交換の状態の変更と同じ処理の中で「送る予定」を記録し、定期実行（ADR-05）で送ります。状態は変わったのに通知が漏れる、という食い違いを防ぐためです。送信済みのものは一定期間で削除します。

#### audit_events（監査ログ）

| 項目 | 説明 |
|---|---|
| id | |
| actor_type | 保護者／運営者／システム |
| actor_id | |
| action | 操作の種類 |
| target_type, target_id | |
| metadata | 補足（**メッセージの本文、パスワード、メールアドレスは入れない**。FR-111） |
| occurred_at | |

**決まり**：追記だけで、書き換えない（FR-112）。保存は1年（D-031）。

---

## 4. 個人情報の区分

| 区分 | 誰に見せるか | 主な項目 |
|---|---|---|
| 公開 | 試験地域内の利用者 | 子供のニックネームとアバター、出品の内容、地域名 |
| 当事者 | その交換の双方の家庭 | 家庭の表示名、交換の内容と状態、メッセージ |
| 本人 | その家庭の保護者 | 子供の生年月、メールアドレス |
| 運営 | 運営者（閲覧したら監査ログに記録。NFR-PR-06） | 停止・退会の情報、通報、招待の経路 |

**保存しないもの**：子供の本名、顔写真、学校名、住所、電話番号（BR-05、NFR-PR §6.1）。

---

## 5. 退会したときのデータ（FR-005, NFR-PR-02）

交換の履歴は相手の家庭にも関係するため、行を消すと整合性が崩れます。そこで、**行は残して、個人を特定できる項目を消す**（匿名化）方針を提案します。

| データ | 退会から30日後 |
|---|---|
| guardians | email を消す（または行を削除） |
| households | display_name を「退会した家庭」に置き換える |
| child_profiles | nickname を「退会したユーザー」に、birth_month を消す |
| listings | 公開中・承認待ちのものは取り下げ、画像を置き場（Workers KV）から削除する |
| favorites | 削除 |
| exchanges, exchange_events | 残す（匿名化された家庭を指したまま） |
| audit_events | 1年で削除（D-031） |

---

## 6. 確認していただいたこと（承認済み）

| No | 項目 | 提案 | 理由 |
|---|---|---|---|
| 1 | 「家庭」を独立させるか（Q-005） | households を作り、MVP では1つの家庭に保護者1人にする | 将来、両親の2人で使えるようにするときに、作り直しが要らない |
| 2 | 承認の記録 | 引継書の exchange_approvals を作らず、exchange_events にまとめる | 承認も「いいよ」もキャンセルも、同じ形で記録でき、履歴を1か所で追える |
| 3 | 二重成立の防止 | listing_reservations を作り、出品ごとに一意にする | アプリに誤りがあっても、データベースが必ず止める |
| 4 | 通報されたメッセージ | 通報の時点で本文を report_message_evidence に写し取る。messages は例外なく交換の終了時に削除する | D-011（物理削除）を例外なしで守れる。証拠は通報の側で、決めた期間だけ持つ |
| 5 | 商品マスタ | MVP では作らず、カテゴリだけにする | 07 §3 のとおり |
| 6 | 交換が終わった出品 | 「交換済み」にして終わり。もらったおもちゃをまた交換に出すときは、新しく出品してもらう | 出品の持ち主を書き換えると、履歴の整合性が複雑になる |
| 7 | 退会時のデータ | 行は残し、個人を特定できる項目を消す（§5） | 相手の家庭の交換履歴を壊さないため |
