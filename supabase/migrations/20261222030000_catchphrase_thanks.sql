-- ひとこと・ありがとう（D-059）

-- ① ひとこと（キャッチコピー）。決まった言葉の鍵だけを残す（言葉は packages/shared/src/appeal.ts）。
-- 「○/○まで！」（until）のときだけ期限の日を持ち、その日がすぎたら定期実行で取り下げる
alter table app.listings
  add column catchphrase text
    check (catchphrase in ('like_new', 'all_parts', 'with_box', 'loved', 'for_little', 'for_big', 'together', 'until')),
  add column available_until date,
  add constraint listings_until_date check ((catchphrase = 'until') = (available_until is not null));
create index listings_available_until_idx on app.listings (available_until) where available_until is not null;

-- ③ ありがとう。交換が終わったあと、子供が相手の子供に1回だけ送れる。
-- 決まったことばとスタンプの鍵だけを残す。数は受け取った子供（の家庭）にだけ見せる
create table app.thanks (
  id                    uuid primary key default gen_random_uuid(),
  exchange_id           uuid not null references app.exchanges (id) on delete cascade,
  from_household_id     uuid not null,
  from_child_profile_id uuid not null references app.child_profiles (id) on delete cascade,
  to_child_profile_id   uuid not null references app.child_profiles (id) on delete cascade,
  stamp                 text not null check (stamp in ('heart', 'star', 'flower', 'smile', 'thumbs', 'gift')),
  phrase                text not null check (phrase in ('thank_you', 'take_care', 'happy', 'enjoy')),
  created_at            timestamptz not null default now(),
  unique (exchange_id, from_household_id)
);
create index thanks_to_child_idx on app.thanks (to_child_profile_id, created_at desc);

alter table app.thanks enable row level security;
create policy api_only on app.thanks to toy_api using (true) with check (true);
grant select, insert on app.thanks to toy_api;
