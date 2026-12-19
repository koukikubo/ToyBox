-- 登録の途中の状態（11 §2.7、D-047）
-- 招待コードを確かめてから、家庭と保護者を作るまでの間だけ使う。終わったら・期限が切れたら消す。
create table app.signups (
  id               uuid primary key default gen_random_uuid(),
  invitation_id    uuid not null references app.invitations (id),
  region_id        uuid not null references app.regions (id),
  email            text not null check (char_length(email) between 3 and 254),
  -- Supabase Auth の利用者 ID（招待のメールを送ったときに決まる）
  auth_user_id     uuid,
  terms_version    text not null check (char_length(terms_version) between 1 and 20),
  terms_agreed_at  timestamptz not null,
  expires_at       timestamptz not null,
  completed_at     timestamptz,
  created_at       timestamptz not null default now(),
  check (expires_at > created_at)
);
create unique index signups_auth_user_key on app.signups (auth_user_id) where auth_user_id is not null;
create index signups_invitation_idx on app.signups (invitation_id);
-- 1日1回の削除で探す
create index signups_expires_idx on app.signups (expires_at);

alter table app.signups enable row level security;
create policy api_only on app.signups to toy_api using (true) with check (true);
grant select, insert, update, delete on app.signups to toy_api;
