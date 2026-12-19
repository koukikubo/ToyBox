-- 子供モードへ切り替えた時刻（D-054）。
-- パスキーでログインした直後でも、その後に子供モードへ切り替えていたら、PIN なしでは保護者モードに戻さない
alter table app.guardians add column parent_mode_left_at timestamptz;
