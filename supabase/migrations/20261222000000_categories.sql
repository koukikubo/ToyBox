-- おもちゃの種類（カテゴリ）の初めの一覧。画面の絵（apps/web/lib/icons.ts の CATEGORY_ICON）と同じ名前にする。
-- すでにあれば何もしない（同じマイグレーションを何度当てても同じ結果）
insert into app.categories (name, sort_order) values
  ('のりもの', 10),
  ('ぬいぐるみ', 20),
  ('ブロック', 30),
  ('ゲーム・パズル', 40),
  ('おままごと', 50),
  ('そのほか', 90)
on conflict (name) do nothing;
