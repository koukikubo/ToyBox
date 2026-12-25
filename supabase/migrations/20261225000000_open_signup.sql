-- だれでも登録できるようにする（D-068）。招待コードは要らなくなった。
-- これまでの登録の途中の行と、招待コードの表（app.invitations）は残す（これまでの記録のため）
alter table app.signups alter column invitation_id drop not null;
