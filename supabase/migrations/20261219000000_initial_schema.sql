-- 最初のスキーマ（docs/10_db-physical-design.md、docs/sql/10_schema-draft.sql から作成）
-- PostgreSQL 17（Supabase の新規プロジェクトの既定）を前提にする。
-- 適用済みのこのファイルは書き換えない。変更は新しいファイルを足す（10 §7）。
create schema app;
comment on schema app is 'アプリのテーブル。Supabase の Data API には公開しない（§2）';

-- ---------------------------------------------------------------
-- 運営者・地域
-- ---------------------------------------------------------------

create table app.admins (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  created_at  timestamptz not null default now()
  -- 認証（2段階認証を含む）の項目は ADR-11（工程10）で追加する
);
create unique index admins_email_key on app.admins (lower(email));

create table app.regions (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (char_length(name) between 1 and 50),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------
-- 家庭・保護者・子供・招待
-- ---------------------------------------------------------------

create table app.households (
  id                        uuid primary key default gen_random_uuid(),
  region_id                 uuid not null references app.regions (id),
  display_name              text not null check (char_length(display_name) between 1 and 20),
  status                    text not null default 'active'
                            check (status in ('active', 'suspended', 'withdrawn')),
  suspended_at              timestamptz,
  withdrawn_at              timestamptz,
  -- 「相手が来なかった」の報告が続いたときの、新しい申請と承認の一時停止（D-040 の5）
  exchange_restricted_at    timestamptz,
  invited_by_invitation_id  uuid, -- 外部キーは invitations を作った後に付ける
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  check ((status = 'suspended') = (suspended_at is not null)),
  check ((status = 'withdrawn') = (withdrawn_at is not null))
);

create table app.guardians (
  id                 uuid primary key default gen_random_uuid(),
  -- MVP では1つの家庭に保護者は1人（D-038）。2人にするときは、この unique を外す
  household_id       uuid not null unique references app.households (id),
  email              text, -- 退会から30日後に消す（08 §5）
  email_verified_at  timestamptz,
  -- Supabase Auth の利用者 ID（D-043）
  auth_user_id       uuid unique,
  -- 保護者モードの PIN（11 §2.4）。サーバーの秘密の値を混ぜたハッシュ
  pin_hash           text,
  pin_failed_count   smallint not null default 0 check (pin_failed_count between 0 and 5),
  -- 有効な保護者モードの鍵（1つだけ）。子供モードに切り替えたら空にする
  parent_mode_session_id  uuid,
  parent_mode_expires_at  timestamptz,
  -- 同意した利用規約の版と日時（FR-002）
  terms_version      text,
  terms_agreed_at    timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check ((parent_mode_session_id is null) = (parent_mode_expires_at is null))
);
create unique index guardians_email_key on app.guardians (lower(email)) where email is not null;

create table app.child_profiles (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references app.households (id),
  nickname      text not null check (char_length(nickname) between 1 and 10),
  -- 生年月。月の1日として持つ。退会から30日後に消す
  birth_month   date check (extract(day from birth_month) = 1),
  avatar        text not null check (char_length(avatar) between 1 and 30),
  status        text not null default 'active' check (status in ('active', 'deleted')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- 「子供とその家庭」の組で参照させ、別の家庭の子供を指せないようにする
  unique (id, household_id)
);
create index child_profiles_household_idx on app.child_profiles (household_id);

create table app.invitations (
  id                      uuid primary key default gen_random_uuid(),
  code                    text not null unique check (char_length(code) between 8 and 32),
  issued_by_household_id  uuid references app.households (id),
  issued_by_admin_id      uuid references app.admins (id),
  expires_at              timestamptz not null,
  used_at                 timestamptz,
  created_at              timestamptz not null default now(),
  check (num_nonnulls(issued_by_household_id, issued_by_admin_id) = 1),
  check (expires_at > created_at)
);
create index invitations_issuer_idx on app.invitations (issued_by_household_id)
  where issued_by_household_id is not null;

alter table app.households
  add constraint households_invited_by_fkey
  foreign key (invited_by_invitation_id) references app.invitations (id);
-- 1つの招待コードで入れる家庭は1つだけ（R-01）
create unique index households_invitation_key on app.households (invited_by_invitation_id)
  where invited_by_invitation_id is not null;

-- ---------------------------------------------------------------
-- 出品
-- ---------------------------------------------------------------

create table app.categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (char_length(name) between 1 and 20),
  sort_order  smallint not null default 0
);

create table app.listings (
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null,
  child_profile_id  uuid not null,
  category_id       uuid not null references app.categories (id),
  name              text not null check (char_length(name) between 1 and 40),
  condition         text not null check (condition in ('like_new', 'good', 'used')),
  description       text not null default '' check (char_length(description) <= 300),
  status            text not null default 'pending_approval'
                    check (status in ('pending_approval', 'published', 'reserved', 'hidden',
                                      'exchanged', 'rejected', 'withdrawn', 'removed')),
  published_at      timestamptz,
  hidden_at         timestamptz,
  ended_at          timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (child_profile_id, household_id) references app.child_profiles (id, household_id),
  unique (id, household_id)
);
create index listings_child_idx on app.listings (child_profile_id);
-- 探す画面：公開中の新しい順
create index listings_published_idx on app.listings (created_at desc) where status = 'published';
-- 保護者の承認待ちの一覧
create index listings_pending_idx on app.listings (household_id) where status = 'pending_approval';

create table app.listing_images (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid not null references app.listings (id) on delete cascade,
  object_key  text not null unique, -- R2 のキー。画像そのものは DB に入れない
  position    smallint not null check (position between 0 and 2), -- 1つの出品に3枚まで（§10）
  width       integer not null check (width between 1 and 4096),
  height      integer not null check (height between 1 and 4096),
  created_at  timestamptz not null default now(),
  unique (listing_id, position)
);

create table app.prohibited_items (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null unique check (char_length(name) between 1 and 50),
  description          text not null default '' check (char_length(description) <= 500),
  is_active            boolean not null default true,
  updated_by_admin_id  uuid references app.admins (id),
  updated_at           timestamptz not null default now()
);

create table app.favorites (
  child_profile_id  uuid not null references app.child_profiles (id) on delete cascade,
  listing_id        uuid not null references app.listings (id) on delete cascade,
  created_at        timestamptz not null default now(),
  primary key (child_profile_id, listing_id)
);
create index favorites_listing_idx on app.favorites (listing_id);

-- ---------------------------------------------------------------
-- 交換
-- ---------------------------------------------------------------

create table app.exchanges (
  id                      uuid primary key default gen_random_uuid(),
  requester_household_id  uuid not null,
  requester_child_id      uuid not null,
  partner_household_id    uuid not null,
  partner_child_id        uuid not null,
  status                  text not null default 'pending_own_parent'
                          check (status in ('pending_own_parent', 'pending_partner_child',
                                            'pending_partner_parent', 'established', 'completed',
                                            'rejected_by_own_parent', 'declined_by_partner_child',
                                            'rejected_by_partner_parent', 'cancelled', 'called_off',
                                            'expired', 'invalidated')),
  end_reason              text
                          check (end_reason in ('both_confirmed', 'auto_completed', 'rejected',
                                                'declined', 'cancelled_by_requester',
                                                'cancelled_by_partner', 'no_show', 'suspended',
                                                'prohibited_item', 'called_off_not_as_pictured',
                                                'called_off_other', 'expired',
                                                'other_exchange_established', 'listing_hidden')),
  -- 次の期限（各段階の期限、受け渡しの期限、自動完了の時刻）。終わったら空にする
  step_deadline_at        timestamptz,
  established_at          timestamptz,
  ended_at                timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  foreign key (requester_child_id, requester_household_id) references app.child_profiles (id, household_id),
  foreign key (partner_child_id, partner_household_id) references app.child_profiles (id, household_id),
  check (requester_household_id <> partner_household_id), -- BR-21
  -- 進行中なら期限があり、終わっていれば終了日時と理由がある
  check (
    (status in ('pending_own_parent', 'pending_partner_child', 'pending_partner_parent', 'established')
       and ended_at is null and end_reason is null and step_deadline_at is not null)
    or
    (status not in ('pending_own_parent', 'pending_partner_child', 'pending_partner_parent', 'established')
       and ended_at is not null and end_reason is not null and step_deadline_at is null)
  ),
  check ((established_at is not null) or status not in ('established', 'completed', 'called_off'))
);
-- 定期実行で期限を過ぎたものを探す（T-04）
create index exchanges_deadline_idx on app.exchanges (step_deadline_at) where step_deadline_at is not null;
create index exchanges_requester_idx on app.exchanges (requester_household_id, created_at desc);
create index exchanges_partner_idx on app.exchanges (partner_household_id, created_at desc);
-- 子供1人の進行中の申請を数える（D-040 の6）
create index exchanges_requester_child_active_idx on app.exchanges (requester_child_id)
  where ended_at is null;

create table app.exchange_items (
  exchange_id  uuid not null references app.exchanges (id),
  listing_id   uuid not null references app.listings (id),
  side         text not null check (side in ('give', 'get')), -- 申請した子供が「出す」か「もらう」か
  primary key (exchange_id, listing_id)
);
-- 1つの出品に届いている申請を数える／成立時に同じ出品を含む申請を探す
create index exchange_items_listing_idx on app.exchange_items (listing_id);

create table app.exchange_events (
  id                  uuid primary key default gen_random_uuid(),
  exchange_id         uuid not null references app.exchanges (id),
  action              text not null
                      check (action in ('requested', 'own_parent_approve', 'own_parent_reject',
                                        'partner_child_accept', 'partner_child_decline',
                                        'partner_parent_approve', 'partner_parent_reject',
                                        'cancel', 'call_off', 'confirm_receipt', 'report_no_show',
                                        'auto_completed', 'expired', 'invalidated',
                                        'admin_cancel')),
  from_status         text,
  to_status           text not null,
  actor_type          text not null check (actor_type in ('guardian', 'child', 'system', 'admin')),
  actor_household_id  uuid references app.households (id),
  actor_child_id      uuid references app.child_profiles (id),
  actor_admin_id      uuid references app.admins (id),
  idempotency_key     text check (char_length(idempotency_key) between 16 and 64),
  occurred_at         timestamptz not null default now(),
  check (
    (actor_type = 'guardian' and actor_household_id is not null and actor_child_id is null and actor_admin_id is null)
    or (actor_type = 'child' and actor_household_id is not null and actor_child_id is not null and actor_admin_id is null)
    or (actor_type = 'system' and actor_household_id is null and actor_child_id is null and actor_admin_id is null)
    or (actor_type = 'admin' and actor_household_id is null and actor_child_id is null and actor_admin_id is not null)
  )
);
create index exchange_events_exchange_idx on app.exchange_events (exchange_id, occurred_at);
-- 同じ操作を2回受けても1回分にする（T-03）。キーは家庭ごとに一意
create unique index exchange_events_idempotency_key on app.exchange_events (actor_household_id, idempotency_key)
  where idempotency_key is not null;
-- 「来なかった」の報告を90日分数える（D-040 の5）
create index exchange_events_no_show_idx on app.exchange_events (occurred_at)
  where action = 'report_no_show';

create table app.exchange_receipts (
  exchange_id   uuid not null references app.exchanges (id),
  household_id  uuid not null references app.households (id),
  confirmed_at  timestamptz not null default now(),
  primary key (exchange_id, household_id) -- 1家庭1回（E-09）
);

-- 二重成立を DB の一意制約で止める（D-039、T-02）
create table app.listing_reservations (
  listing_id   uuid primary key,
  exchange_id  uuid not null,
  reserved_at  timestamptz not null default now(),
  -- その交換の対象に入っている出品しか確保できない
  foreign key (exchange_id, listing_id) references app.exchange_items (exchange_id, listing_id)
);
create index listing_reservations_exchange_idx on app.listing_reservations (exchange_id);

-- ---------------------------------------------------------------
-- メッセージ
-- ---------------------------------------------------------------

create table app.messages (
  id                   uuid primary key default gen_random_uuid(),
  exchange_id          uuid not null references app.exchanges (id),
  sender_household_id  uuid not null references app.households (id),
  body                 text not null check (char_length(body) between 1 and 500),
  sent_at              timestamptz not null default now()
);
create index messages_exchange_idx on app.messages (exchange_id, sent_at);

-- ---------------------------------------------------------------
-- 通報・運営
-- ---------------------------------------------------------------

create table app.reports (
  id                     uuid primary key default gen_random_uuid(),
  reporter_household_id  uuid not null references app.households (id),
  target_type            text not null check (target_type in ('listing', 'household', 'exchange', 'message')),
  target_listing_id      uuid references app.listings (id),
  target_household_id    uuid references app.households (id),
  -- 交換への通報と、メッセージへの通報（メッセージは消えるため、交換を指して証拠を写し取る）
  target_exchange_id     uuid references app.exchanges (id),
  category               text not null
                         check (category in ('child_personal_info', 'prohibited_item', 'not_as_pictured',
                                             'message_violation', 'other')),
  note                   text not null default '' check (char_length(note) <= 500),
  status                 text not null default 'open' check (status in ('open', 'in_review', 'resolved')),
  resolution             text check (char_length(resolution) <= 1000),
  resolved_at            timestamptz,
  resolved_by_admin_id   uuid references app.admins (id),
  created_at             timestamptz not null default now(),
  check (num_nonnulls(target_listing_id, target_household_id, target_exchange_id) = 1),
  check (target_type <> 'listing' or target_listing_id is not null),
  check (target_type <> 'household' or target_household_id is not null),
  check (target_type not in ('exchange', 'message') or target_exchange_id is not null),
  check ((status = 'resolved') = (resolved_at is not null))
);
-- 同じ家庭が同じ対象を対応中に2回通報しても1件（BR-41）
create unique index reports_once_listing on app.reports (reporter_household_id, target_listing_id)
  where target_listing_id is not null and status <> 'resolved';
create unique index reports_once_household on app.reports (reporter_household_id, target_household_id)
  where target_household_id is not null and status <> 'resolved';
create unique index reports_once_exchange on app.reports (reporter_household_id, target_type, target_exchange_id)
  where target_exchange_id is not null and status <> 'resolved';
create index reports_open_idx on app.reports (created_at) where status <> 'resolved';

create table app.report_message_evidence (
  report_id                     uuid not null references app.reports (id) on delete cascade,
  original_message_id           uuid not null, -- 元のメッセージは消えるので外部キーにしない
  original_sender_household_id  uuid not null references app.households (id),
  body                          text not null,
  sent_at                       timestamptz not null,
  primary key (report_id, original_message_id)
);

create table app.service_switches (
  key                  text primary key check (key in ('signup', 'listing', 'exchange_request')),
  is_enabled           boolean not null default true,
  updated_by_admin_id  uuid references app.admins (id),
  updated_at           timestamptz not null default now()
);
insert into app.service_switches (key) values ('signup'), ('listing'), ('exchange_request');

create table app.notification_outbox (
  id               uuid primary key default gen_random_uuid(),
  guardian_id      uuid not null references app.guardians (id),
  template         text not null check (char_length(template) between 1 and 50),
  payload          jsonb not null default '{}'::jsonb, -- メッセージの本文は入れない
  status           text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts         smallint not null default 0 check (attempts between 0 and 10),
  next_attempt_at  timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  check ((status = 'sent') = (sent_at is not null))
);
create index notification_outbox_due_idx on app.notification_outbox (next_attempt_at) where status = 'pending';

create table app.audit_events (
  id           uuid primary key default gen_random_uuid(),
  actor_type   text not null check (actor_type in ('guardian', 'admin', 'system')),
  actor_id     uuid, -- 退会後も残すため外部キーにしない
  action       text not null check (char_length(action) between 1 and 100),
  target_type  text,
  target_id    uuid,
  metadata     jsonb not null default '{}'::jsonb, -- 本文・パスワード・メールアドレスは入れない（FR-111）
  occurred_at  timestamptz not null default now()
);
create index audit_events_occurred_idx on app.audit_events (occurred_at);
create index audit_events_target_idx on app.audit_events (target_type, target_id);

-- ---------------------------------------------------------------
-- 追記だけの表を守る（FR-051, FR-112）
-- ---------------------------------------------------------------

create function app.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception '% は追記だけの表です（%）', tg_table_name, tg_op;
end;
$$;

create trigger exchange_events_append_only
  before update or delete on app.exchange_events
  for each row execute function app.forbid_change();

create trigger audit_events_no_update
  before update on app.audit_events
  for each row execute function app.forbid_change();

-- 監査ログの削除は、1年を過ぎたものだけ（D-031）
create function app.audit_events_delete_guard() returns trigger
language plpgsql as $$
begin
  if old.occurred_at >= now() - interval '1 year' then
    raise exception '1年を過ぎていない監査ログは削除できません';
  end if;
  return old;
end;
$$;

create trigger audit_events_delete_after_one_year
  before delete on app.audit_events
  for each row execute function app.audit_events_delete_guard();

-- ---------------------------------------------------------------
-- 外からの読み書きを止める（§2）
-- ---------------------------------------------------------------

-- API が接続に使うロール。パスワードとログインの許可は、リポジトリに入れず、
-- 管理画面の SQL で別に設定する（NFR-SE-09）：alter role toy_api with login password '...';
do $$
begin
  -- ロールはクラスター全体で共有されるため、すでにあれば作らない
  if not exists (select from pg_roles where rolname = 'toy_api') then
    create role toy_api nologin;
  end if;
end;
$$;
-- 1つのクエリは5秒まで（SEC-07）。重いクエリで DB を止めさせない
alter role toy_api set statement_timeout = '5s';
grant usage on schema app to toy_api;
grant select, insert, update, delete on all tables in schema app to toy_api;

-- Supabase の Data API から見えないよう、全テーブルで RLS を有効にする。
-- ポリシーは API のロールにだけ作る。anon・authenticated などには何も許さない。
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t.tablename);
    execute format('create policy api_only on app.%I to toy_api using (true) with check (true)', t.tablename);
  end loop;
end;
$$;
