-- 送ったが、まだ出品に使われていない写真（11 §7、D-048）
-- 写真は出品の申請より先に1枚ずつ送るため、出品の ID がまだない。
-- 出品の申請で listing_images に移し、この表からは消す。1日たっても残っているものは、定期実行で R2 から消す。
create table app.image_uploads (
  id            uuid primary key default gen_random_uuid(),
  -- 送った家庭。出品の申請では、自分の家庭の写真だけを使える
  household_id  uuid not null references app.households (id),
  object_key    text not null unique, -- R2 のキー（推測できない乱数）
  content_type  text not null check (content_type in ('image/jpeg', 'image/webp')),
  byte_size     integer not null check (byte_size between 1 and 1048576), -- 1枚 1MB まで
  width         integer not null check (width between 1 and 4096),
  height        integer not null check (height between 1 and 4096),
  created_at    timestamptz not null default now()
);
create index image_uploads_household_idx on app.image_uploads (household_id);
-- 1日たった未使用の写真を探す
create index image_uploads_created_idx on app.image_uploads (created_at);

alter table app.image_uploads enable row level security;
create policy api_only on app.image_uploads to toy_api using (true) with check (true);
-- 出品の申請で行をロックする（select ... for update）には update の権限が要る
grant select, insert, update, delete on app.image_uploads to toy_api;
