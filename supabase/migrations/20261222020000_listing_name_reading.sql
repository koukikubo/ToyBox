-- おもちゃの名前のよみがな（D-058 ②）。名前に漢字を使ったときだけ入れる（漢字がなければ空）。
-- 見る子供の学年でまだ習っていない漢字があれば、名前の上に出す
alter table app.listings
  add column name_reading text not null default '' check (char_length(name_reading) <= 80);
