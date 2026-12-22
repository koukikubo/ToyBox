-- 回数の制限（11 §8、D-062）。1日たったら消す。
-- 登録・復旧：接続元ごとに数える。IP アドレスはそのまま残さず、秘密の値で混ぜたハッシュだけを残す（NFR-PR）
-- 写真の送信：家庭ごとに数える（送った写真の記録は出品に使うと消えるため、別に残す）
create table app.rate_events (
  id          bigint generated always as identity primary key,
  bucket      text not null check (bucket in ('signup', 'recovery', 'image')),
  key_hash    text not null check (char_length(key_hash) between 16 and 64),
  occurred_at timestamptz not null default now()
);
create index rate_events_key_idx on app.rate_events (bucket, key_hash, occurred_at);
create index rate_events_occurred_idx on app.rate_events (occurred_at);

alter table app.rate_events enable row level security;
create policy api_only on app.rate_events to toy_api using (true) with check (true);
grant select, insert, delete on app.rate_events to toy_api;
