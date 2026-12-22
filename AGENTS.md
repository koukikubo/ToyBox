# ToyBox で作業する AI へ（Claude Code・Codex 共通）

全リポジトリ共通のルールは `koukikubo/ai-knowledge` の `global/AGENTS.md`。このファイルには ToyBox だけの決まりを書く。

## このサービス

- 仮称「Toy or Toy」。2歳〜12歳未満の子供と保護者が、遊ばなくなったおもちゃを**手渡しで交換**する Web アプリ（PWA）。お金のやりとりはない
- **子供の安全とデータの整合性が最優先**。大人（保護者以外）が子供に近づく仕組みは持たない（D-001）。交換は双方の保護者の承認が必要
- **費用は0円**（D-051）。独自ドメインなし、メールなし（ログインはパスキー、通知はアプリの中）。有料の機能・サービスを前提にしない

## どこに何があるか

| 場所 | 中身 |
|---|---|
| `docs/00_decision-log.md` | 決めたこと（D-xxx）。**迷ったらまずここ**。設計と食い違うときは新しい D-xxx が正しい |
| `docs/07_architecture.md` | 構成と技術の選定（ADR） |
| `docs/09_exchange-workflow.md` | 交換の状態と遷移 |
| `docs/11_api-design.md` | API（認証 §2、エンドポイント §5、定期実行 §5.6） |
| `docs/12_ui-ux-design.md` | 画面の一覧と移り方 |
| `docs/13_test-design.md` | テストの層と観点 |
| `docs/14_operations.md` | 監視・バックアップ・復元の手順 |
| `docs/15_deploy.md` | 公開の手順（試験用） |
| `apps/web/` | 画面（Next.js の静的出力） |
| `apps/api/` | API（Hono、Cloudflare Workers、Hyperdrive 経由の PostgreSQL） |
| `packages/shared/` | 業務ルール（画面と API で共有する純粋な関数） |
| `packages/db/` | DB の処理の共有部分と、テストの道具 |
| `supabase/migrations/` | DB の定義 |

## 確かめ方

```bash
npm run typecheck && npm test && npm run build
```

DB と API のテスト（`npm run test:db`）には PostgreSQL 17 が必要（CI は `.github/workflows/ci.yml`）。手元では `localhost:54329`（パスワード `postgres`）を使う。

## 進め方（D-052）

- 作業は段階ごとにブランチを切り、**PR で出す**。main へ直接 push しない。マージは人が決める
- PR の説明には、関係する D-xxx・設計の節・確かめたこと（テストの結果）・まだ確かめていないことを書く
- レビューは、人が PR に `@codex review` とコメントして Codex に頼む。Claude Code はその指摘を原本と照らし合わせて確かめ、直し方を出す（指摘をそのまま信じない）
- 分からないことは推測で決めず、人に確かめる。決まったら D-xxx として記録する
- コミットは日本語（Gitmoji なし）。秘密（鍵・パスワード）と個人情報はコミットしない。秘密は Workers の秘密の設定だけに置く

## Review guidelines（レビューで特に見てほしいこと）

Codex のコードレビューは、この節を読む（見出しの英語は Codex の公式の書き方に合わせている）。指摘は日本語で書く。

1. **認可**：子供モードで保護者の操作ができないか、他の家庭のデータが見えないか（見せないときは 404）
2. **同時実行**：ロックの順は「出品 → 交換」。同じ操作の2回目（Idempotency-Key）で壊れないか
3. **子供の情報**：ニックネーム・アバター・年齢帯以外を、他の家庭や子供の画面に出していないか
4. **無料枠**：Workers の1回の CPU 時間（10ms）、1日のリクエスト数、DB の容量を無駄に使っていないか
5. **業務ルールの置き場所**：画面と API で同じルールは `packages/shared` に置き、技術の処理と混ぜない
