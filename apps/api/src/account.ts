import {
  ACTIVE_STATUSES,
  AVATARS,
  INVITATION_VALID_DAYS,
  INVITATIONS_PER_HOUSEHOLD,
  isAvatarKey,
  isEligibleAge,
  NICKNAME_MAX,
} from "@toy/shared";
import type pg from "pg";
import { z } from "zod";
import { readJson, type Ctx } from "./context";
import { errors } from "./errors";
import { EXCHANGE_VISIBLE, invalidatePendingWith } from "./exchange-db";
import { idParam } from "./listings";
import { randomCode } from "./recovery";

/**
 * 子供のプロフィール・招待コード・退会（11 §5.1, §5.2、FR-004, 006, 010, 011、D-053）
 */

async function inTransaction<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    const r = await fn();
    await db.query("commit");
    return r;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

// ---------------------------------------------------------------
// 子供
// ---------------------------------------------------------------

const nickname = z
  .string()
  .trim()
  .min(1, "ニックネームを入れてください")
  .max(NICKNAME_MAX, `ニックネームは${NICKNAME_MAX}文字までです`);
const birthMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "生まれた年と月を選んでください");
const avatar = z.string().refine(isAvatarKey, "アバターを選んでください");

const childSchema = z.object({ nickname, birthMonth, avatar });
const childPatchSchema = z
  .object({ nickname: nickname.optional(), birthMonth: birthMonth.optional(), avatar: avatar.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "変える項目を入れてください");

function assertEligible(month: string, now: Date) {
  // 2歳未満・中学生は作れない（FR-011、BR-02、D-065）
  if (!isEligibleAge(month, now)) throw errors.invalid({ birthMonth: "2歳から小学6年生までの子供だけ登録できます" });
}

export async function createChild(c: Ctx) {
  const input = await readJson(c, childSchema);
  const { db, session, now } = c.var;
  assertEligible(input.birthMonth, now);
  const { rows } = await db.query<{ id: string }>(
    `insert into app.child_profiles (household_id, nickname, birth_month, avatar, created_at, updated_at)
     values ($1, $2, ($3 || '-01')::date, $4, $5, $5) returning id`,
    [session.householdId, input.nickname, input.birthMonth, input.avatar, now],
  );
  return c.json({ id: rows[0].id, nickname: input.nickname, avatar: input.avatar, birthMonth: input.birthMonth }, 201);
}

export async function updateChild(c: Ctx) {
  const id = idParam(c);
  const input = await readJson(c, childPatchSchema);
  const { db, session, now } = c.var;
  if (input.birthMonth) assertEligible(input.birthMonth, now);
  const { rows } = await db.query<{ id: string; nickname: string; avatar: string; birth_month: string | null }>(
    `update app.child_profiles
        set nickname = coalesce($3, nickname),
            birth_month = coalesce(($4 || '-01')::date, birth_month),
            avatar = coalesce($5, avatar),
            updated_at = $6
      where id = $1 and household_id = $2 and status = 'active'
      returning id, nickname, avatar, to_char(birth_month, 'YYYY-MM') as birth_month`,
    [id, session.householdId, input.nickname ?? null, input.birthMonth ?? null, input.avatar ?? null, now],
  );
  if (!rows[0]) throw errors.notFound();
  const r = rows[0];
  return c.json({ id: r.id, nickname: r.nickname, avatar: r.avatar, birthMonth: r.birth_month });
}

/**
 * 子供を消す（FR-010）。進行中の交換があれば消せない（422）。
 * その子の公開中・承認待ちの出品は取り下げ、まだ相手に見えていない申請も無効にする。
 */
export async function deleteChild(c: Ctx) {
  const id = idParam(c);
  const { db, session, now } = c.var;
  await inTransaction(db, async () => {
    // ロックの順番：子供 → 出品 → 交換（申請の処理と同じ。10 §5.3）。
    // 子供の行は「for no key update」にする。ほかの家庭の申請は、交換を作るときに相手の子供の行を
    // 外部キーの確かめ（for key share）でロックする。for update だとこれとぶつかり、出品のロックと待ち合って
    // デッドロックになる（for no key update は for key share とぶつからない）
    const child = await db.query("select 1 from app.child_profiles where id = $1 and household_id = $2 and status = 'active' for no key update", [
      id,
      session.householdId,
    ]);
    if (!child.rowCount) throw errors.notFound();
    const listings = await lockOpenListings(db, "l.child_profile_id = $1", [id]);
    const active = await db.query(
      `select 1 from app.exchanges e
        where (e.requester_child_id = $2 or e.partner_child_id = $2) and e.status = any($3::text[]) and ${EXCHANGE_VISIBLE}
        limit 1`,
      [session.householdId, id, ACTIVE_STATUSES],
    );
    if (active.rowCount) throw errors.activeExchangesExist();
    await withdrawListings(db, listings, now);
    await db.query("delete from app.favorites where child_profile_id = $1", [id]);
    await db.query("update app.child_profiles set status = 'deleted', updated_at = $2 where id = $1", [id, now]);
  });
  return c.body(null, 204);
}

/** 公開中・承認待ちの出品の行をロックし、ID を返す（l は出品の別名） */
async function lockOpenListings(db: pg.ClientBase, where: string, params: unknown[]) {
  const { rows } = await db.query<{ id: string }>(
    `select l.id from app.listings l where ${where} and l.status in ('pending_approval', 'published') order by l.id for update`,
    params,
  );
  return rows.map((r) => r.id);
}

async function withdrawListings(db: pg.ClientBase, ids: string[], now: Date) {
  if (ids.length === 0) return;
  await db.query("update app.listings set status = 'withdrawn', ended_at = $2, updated_at = $2 where id = any($1::uuid[])", [
    ids,
    now,
  ]);
  await invalidatePendingWith(db, ids, "listing_withdrawn", now);
}

// ---------------------------------------------------------------
// 招待コード（R-01：同時に3つまで、14日、1回限り。D-053）
// ---------------------------------------------------------------

/** 招待コードの長さ（30文字から12文字。約59ビット） */
const INVITATION_CODE_LENGTH = 12;

type InvitationRow = { code: string; expires_at: Date; used_at: Date | null; created_at: Date };

function invitationView(r: InvitationRow, now: Date) {
  const status = r.used_at ? "used" : r.expires_at <= now ? "expired" : "active";
  return { code: r.code, status, expiresAt: r.expires_at, usedAt: r.used_at, createdAt: r.created_at };
}

export async function listInvitations(c: Ctx) {
  const { db, session, now } = c.var;
  const { rows } = await db.query<InvitationRow>(
    `select code, expires_at, used_at, created_at from app.invitations
      where issued_by_household_id = $1 order by created_at desc limit 20`,
    [session.householdId],
  );
  return c.json({
    items: rows.map((r) => invitationView(r, now)),
    limit: INVITATIONS_PER_HOUSEHOLD,
    validDays: INVITATION_VALID_DAYS,
  });
}

export async function createInvitation(c: Ctx) {
  const { db, session, now } = c.var;
  const row = await inTransaction(db, async () => {
    // 同時に発行しても上限を超えないよう、数える前に家庭の行をロックする（10 §5.2）
    await db.query("select 1 from app.households where id = $1 for update", [session.householdId]);
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from app.invitations
        where issued_by_household_id = $1 and used_at is null and expires_at > $2`,
      [session.householdId, now],
    );
    if (rows[0].n >= INVITATIONS_PER_HOUSEHOLD) throw errors.invitationLimit();
    const r = await db.query<InvitationRow>(
      `insert into app.invitations (code, issued_by_household_id, expires_at, created_at)
       values ($1, $2, $3::timestamptz + make_interval(days => $4::int), $3)
       returning code, expires_at, used_at, created_at`,
      [randomCode(INVITATION_CODE_LENGTH), session.householdId, now, INVITATION_VALID_DAYS],
    );
    return r.rows[0];
  });
  return c.json(invitationView(row, now), 201);
}

// ---------------------------------------------------------------
// 退会（FR-004、08 §5）
// ---------------------------------------------------------------

/**
 * 退会する。進行中の交換があれば 422。
 * 出品を取り下げ、まだ使われていない招待コードを消し、家庭を「退会」にする。
 * 個人の情報は30日後に匿名化する（定期実行）。Supabase Auth の利用者もそのときに消す。
 */
export async function withdraw(c: Ctx) {
  const { db, session, now } = c.var;
  await inTransaction(db, async () => {
    // ロックの順番：家庭 → 子供 → 出品 → 交換。新しい申請（子供の行をロックする）と同時に動いても、どちらかが先に終わる。
    // 家庭と子供の行は「for no key update」にする。ほかの家庭の申請は、交換を作るときに相手の家庭と子供の行を
    // 外部キーの確かめ（for key share）でロックする。for update だとこれとぶつかり、出品のロックと待ち合って
    // デッドロックになる（for no key update は for key share とぶつからない。自分の家庭の申請の for update とはぶつかる）
    await db.query("select 1 from app.households where id = $1 for no key update", [session.householdId]);
    await db.query("select 1 from app.child_profiles where household_id = $1 order by id for no key update", [session.householdId]);
    const listings = await lockOpenListings(db, "l.household_id = $1", [session.householdId]);
    const active = await db.query(
      `select 1 from app.exchanges e
        where (e.requester_household_id = $1 or e.partner_household_id = $1) and e.status = any($2::text[]) and ${EXCHANGE_VISIBLE}
        limit 1`,
      [session.householdId, ACTIVE_STATUSES],
    );
    if (active.rowCount) throw errors.activeExchangesExist();
    await withdrawListings(db, listings, now);
    await db.query("delete from app.invitations where issued_by_household_id = $1 and used_at is null", [session.householdId]);
    await db.query(
      "update app.households set status = 'withdrawn', withdrawn_at = $2, suspended_at = null, updated_at = $2 where id = $1",
      [session.householdId, now],
    );
    await db.query(
      "update app.guardians set parent_mode_session_id = null, parent_mode_expires_at = null, updated_at = $2 where id = $1",
      [session.guardianId, now],
    );
  });
  return c.body(null, 204);
}

/** 画面でアバターを選ぶための一覧 */
export async function listAvatars(c: Ctx) {
  return c.json({ items: Object.entries(AVATARS).map(([key, emoji]) => ({ key, emoji })) });
}
