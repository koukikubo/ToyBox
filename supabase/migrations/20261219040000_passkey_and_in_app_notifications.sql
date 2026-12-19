-- 完全無料の構成（D-051）
-- ・ログインはパスキー。メールは送らないため、メールアドレスはログインの ID としてだけ使い、確かめない
-- ・パスキーをなくしたときに使う復旧コード（1回使うと新しくなる）。サーバーの秘密の値を混ぜたハッシュで持つ
alter table app.guardians add column recovery_code_hash text;

-- ・通知はアプリの中で見せる。読んだ時刻を持つ
alter table app.notification_outbox add column read_at timestamptz;
create index notification_outbox_guardian_idx on app.notification_outbox (guardian_id, created_at desc, id desc);
