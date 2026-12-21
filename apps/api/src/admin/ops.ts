import type pg from "pg";
import { INVITATION_VALID_DAYS, mayRemoveListing, statusAfterRestore } from "@toy/shared";
import { invalidatePendingWith, lockListingsOf, releaseExchange } from "../exchange-db";
import { notify } from "../notify";
import { randomCode } from "../recovery";

/**
 * 運営の操作（11 §6、FR-080〜086、D-055）。どれも1つのトランザクションの中で行い、監査ログを残す（NFR-PR-06）。
 * ロックの順番は、利用者の操作と同じ「出品 → 交換」（10 §5.3）。家庭の行は最後に更新する。
 */

/** 運営の操作が、いまの状態ではできない（画面に理由を出す） */
export class AdminRefusal extends Error {}

export type AdminCtx = { db: pg.ClientBase; adminId: string; now: Date };

export async function inTransaction<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T> {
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

/** 監査ログ（FR-086、FR-111）。metadata に本文・メールアドレスなどの個人情報は入れない */
export async function audit(
  a: AdminCtx,
  action: string,
  target: { type: string; id: string } | null,
  metadata: Record<string, string | number | boolean> = {},
) {
  await a.db.query(
    `insert into app.audit_events (actor_type, actor_id, action, target_type, target_id, metadata, occurred_at)
     values ('admin', $1, $2, $3, $4, $5::jsonb, $6)`,
    [a.adminId, action, target?.type ?? null, target?.id ?? null, JSON.stringify(metadata), a.now],
  );
}

// ---------------------------------------------------------------
// 交換を運営が終わりにする（停止・禁止品。FR-081、09 §5.3）
// ---------------------------------------------------------------

type ActiveExchange = { id: string; status: string; requester_household_id: string; partner_household_id: string };

/**
 * 進行中の交換を「キャンセル」にし、確保を外し、出来事と通知を残す。
 * 出品の行を先にロックしておくこと。exclude の家庭（停止された家庭）には知らせない。
 */
async function endByAdmin(a: AdminCtx, ex: ActiveExchange, reason: "suspended" | "prohibited_item", exclude?: string) {
  const u = await a.db.query(
    `update app.exchanges set status = 'cancelled', end_reason = $3, ended_at = $4, step_deadline_at = null, updated_at = $4
      where id = $1 and status = $2`,
    [ex.id, ex.status, reason, a.now],
  );
  if (u.rowCount !== 1) throw new AdminRefusal("交換の状態が変わりました。開き直してください");
  if (ex.status === "established") await releaseExchange(a.db, ex.id, false, a.now);
  await a.db.query(
    `insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, actor_admin_id, occurred_at)
     values ($1, 'admin_cancel', $2, 'cancelled', 'admin', $3, $4)`,
    [ex.id, ex.status, a.adminId, a.now],
  );
  // 相手の家庭に届く前（申請した側の保護者の確認待ち）なら、申請した家庭だけが知っている
  const seen = ex.status === "pending_own_parent" ? [ex.requester_household_id] : [ex.requester_household_id, ex.partner_household_id];
  await notify(
    a.db,
    seen.filter((h) => h !== exclude),
    "exchange_ended",
    { exchangeId: ex.id, reason },
    a.now,
  );
}

/** 運営によるキャンセル（禁止品など。09 §5.3） */
export async function cancelExchange(a: AdminCtx, exchangeId: string) {
  return inTransaction(a.db, async () => {
    await lockListingsOf(a.db, exchangeId);
    const { rows } = await a.db.query<ActiveExchange>(
      `select id, status, requester_household_id, partner_household_id from app.exchanges
        where id = $1 and ended_at is null for update`,
      [exchangeId],
    );
    if (!rows[0]) throw new AdminRefusal("この交換は、もう終わっています");
    await endByAdmin(a, rows[0], "prohibited_item");
    await audit(a, "admin.exchange_cancel", { type: "exchange", id: exchangeId }, { from: rows[0].status });
  });
}

// ---------------------------------------------------------------
// 家庭の停止・解除（FR-081、D-040 の5）
// ---------------------------------------------------------------

/** 停止する。進行中の交換をすべてキャンセルし、相手に知らせる（FR-081） */
export async function suspendHousehold(a: AdminCtx, householdId: string) {
  return inTransaction(a.db, async () => {
    const involved = `e.ended_at is null and (e.requester_household_id = $1 or e.partner_household_id = $1)`;
    // 出品 → 交換 → 家庭の順にロックする。この家庭の出品もすべてロックし、同時に来た交換の申請
    // （申請は出品をロックしてから保存する）と順番にする。申請は、この後で家庭の状態を見て断る
    await a.db.query(
      `select l.id from app.listings l
        where l.household_id = $1
           or l.id in (select i.listing_id from app.exchange_items i join app.exchanges e on e.id = i.exchange_id where ${involved})
        order by l.id for update`,
      [householdId],
    );
    const { rows } = await a.db.query<ActiveExchange>(
      `select e.id, e.status, e.requester_household_id, e.partner_household_id from app.exchanges e
        where ${involved} order by e.id for update`,
      [householdId],
    );
    for (const ex of rows) await endByAdmin(a, ex, "suspended", householdId);
    const u = await a.db.query(
      `update app.households set status = 'suspended', suspended_at = $2, updated_at = $2 where id = $1 and status = 'active'`,
      [householdId, a.now],
    );
    if (u.rowCount !== 1) throw new AdminRefusal("利用中の家庭ではありません");
    await audit(a, "admin.household_suspend", { type: "household", id: householdId }, { cancelledExchanges: rows.length });
    return rows.length;
  });
}

export async function unsuspendHousehold(a: AdminCtx, householdId: string) {
  return inTransaction(a.db, async () => {
    const u = await a.db.query(
      `update app.households set status = 'active', suspended_at = null, updated_at = $2 where id = $1 and status = 'suspended'`,
      [householdId, a.now],
    );
    if (u.rowCount !== 1) throw new AdminRefusal("停止中の家庭ではありません");
    await audit(a, "admin.household_unsuspend", { type: "household", id: householdId });
  });
}

/** 「来なかった」が続いたことによる、申請と承認の一時停止を解く（D-040 の5） */
export async function liftRestriction(a: AdminCtx, householdId: string) {
  return inTransaction(a.db, async () => {
    const u = await a.db.query(
      `update app.households set exchange_restricted_at = null, updated_at = $2 where id = $1 and exchange_restricted_at is not null`,
      [householdId, a.now],
    );
    if (u.rowCount !== 1) throw new AdminRefusal("一時停止されていません");
    await audit(a, "admin.household_lift_restriction", { type: "household", id: householdId });
  });
}

// ---------------------------------------------------------------
// 通報の対応（FR-080、L-08）
// ---------------------------------------------------------------

const RESOLUTION_MAX = 1000;

function checkNote(note: string) {
  if (note.length > RESOLUTION_MAX) throw new AdminRefusal(`対応の記録は${RESOLUTION_MAX}文字までです`);
}

async function lockListing(a: AdminCtx, listingId: string) {
  // 先にロックだけを取り、確保と完了は次の文で読む（ロックを待つ間に交換が終わっても、新しい状態を見る）
  const locked = await a.db.query("select 1 from app.listings where id = $1 for update", [listingId]);
  if (locked.rowCount !== 1) throw new AdminRefusal("出品が見つかりません");
  const { rows } = await a.db.query<{ status: string; reserved: boolean; completed: boolean }>(
    `select l.status,
            exists (select 1 from app.listing_reservations r where r.listing_id = l.id) as reserved,
            exists (select 1 from app.exchange_items i join app.exchanges e on e.id = i.exchange_id
                     where i.listing_id = l.id and e.status = 'completed') as completed
       from app.listings l where l.id = $1`,
    [listingId],
  );
  if (!rows[0]) throw new AdminRefusal("出品が見つかりません");
  return rows[0];
}

/** その出品への、対応中の通報をまとめて「対応済み」にする */
async function resolveListingReports(a: AdminCtx, listingId: string, note: string) {
  const r = await a.db.query(
    `update app.reports set status = 'resolved', resolution = $2, resolved_at = $3, resolved_by_admin_id = $4
      where target_listing_id = $1 and status <> 'resolved'`,
    [listingId, note, a.now, a.adminId],
  );
  return r.rowCount ?? 0;
}

/** 問題なし：非公開の出品を元に戻す（L-08） */
export async function restoreListing(a: AdminCtx, listingId: string, note: string) {
  checkNote(note);
  return inTransaction(a.db, async () => {
    const l = await lockListing(a, listingId);
    if (l.status !== "hidden") throw new AdminRefusal("非公開の出品ではありません");
    const to = statusAfterRestore({ reserved: l.reserved, exchangeCompleted: l.completed });
    await a.db.query(
      `update app.listings set status = $2, hidden_at = null, updated_at = $3,
              ended_at = case when $2 = 'exchanged' then $3 else ended_at end
        where id = $1`,
      [listingId, to, a.now],
    );
    const n = await resolveListingReports(a, listingId, note);
    await audit(a, "admin.listing_restore", { type: "listing", id: listingId }, { to, resolvedReports: n });
    return to;
  });
}

/** 削除する（L-08）。成立前の交換は無効にする。成立した交換で確保中なら、先に交換を止めてもらう */
export async function removeListing(a: AdminCtx, listingId: string, note: string) {
  checkNote(note);
  return inTransaction(a.db, async () => {
    const l = await lockListing(a, listingId);
    if (!mayRemoveListing(l)) {
      throw new AdminRefusal(
        l.reserved ? "成立した交換で使われています。先に交換を止めてください" : "この状態の出品は削除できません",
      );
    }
    await a.db.query(
      `update app.listings set status = 'removed', ended_at = $2, updated_at = $2 where id = $1`,
      [listingId, a.now],
    );
    const invalidated = await invalidatePendingWith(a.db, [listingId], "listing_hidden", a.now);
    const n = await resolveListingReports(a, listingId, note);
    await audit(a, "admin.listing_remove", { type: "listing", id: listingId }, {
      from: l.status,
      invalidatedExchanges: invalidated.length,
      resolvedReports: n,
    });
  });
}

/** 通報を1件だけ「対応済み」にする（家庭への通報、交換・メッセージへの通報、出品に何もしないとき） */
export async function resolveReport(a: AdminCtx, reportId: string, note: string) {
  checkNote(note);
  if (note.trim() === "") throw new AdminRefusal("対応の内容を書いてください");
  return inTransaction(a.db, async () => {
    const u = await a.db.query(
      `update app.reports set status = 'resolved', resolution = $2, resolved_at = $3, resolved_by_admin_id = $4
        where id = $1 and status <> 'resolved'`,
      [reportId, note, a.now, a.adminId],
    );
    if (u.rowCount !== 1) throw new AdminRefusal("この通報は、もう対応済みです");
    await audit(a, "admin.report_resolve", { type: "report", id: reportId });
  });
}

// ---------------------------------------------------------------
// 禁止品・受け付けの一時停止・招待コード（FR-082, 085, 006）
// ---------------------------------------------------------------

export type ProhibitedInput = { name: string; description: string; isActive: boolean };

export function checkProhibited(input: ProhibitedInput) {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 50) throw new AdminRefusal("名前は1〜50文字にしてください");
  if (input.description.length > 500) throw new AdminRefusal("説明は500文字までです");
  return { ...input, name };
}

function isUniqueViolation(e: unknown) {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}

export async function saveProhibitedItem(a: AdminCtx, id: string | null, raw: ProhibitedInput) {
  const input = checkProhibited(raw);
  try {
    return await inTransaction(a.db, async () => {
      const r = id
        ? await a.db.query<{ id: string }>(
            `update app.prohibited_items set name = $2, description = $3, is_active = $4, updated_by_admin_id = $5, updated_at = $6
              where id = $1 returning id`,
            [id, input.name, input.description, input.isActive, a.adminId, a.now],
          )
        : await a.db.query<{ id: string }>(
            `insert into app.prohibited_items (name, description, is_active, updated_by_admin_id, updated_at)
             values ($1, $2, $3, $4, $5) returning id`,
            [input.name, input.description, input.isActive, a.adminId, a.now],
          );
      if (!r.rows[0]) throw new AdminRefusal("禁止品が見つかりません");
      await audit(a, id ? "admin.prohibited_item_update" : "admin.prohibited_item_create", {
        type: "prohibited_item",
        id: r.rows[0].id,
      }, { isActive: input.isActive });
      return r.rows[0].id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AdminRefusal("同じ名前の禁止品があります");
    throw e;
  }
}

export const SWITCH_KEYS = ["signup", "listing", "exchange_request"] as const;
export type SwitchKey = (typeof SWITCH_KEYS)[number];

export async function setSwitch(a: AdminCtx, key: SwitchKey, enabled: boolean) {
  return inTransaction(a.db, async () => {
    await a.db.query(
      "update app.service_switches set is_enabled = $2, updated_by_admin_id = $3, updated_at = $4 where key = $1",
      [key, enabled, a.adminId, a.now],
    );
    await audit(a, "admin.service_switch", null, { key, enabled });
  });
}

/** 運営の招待コード（上限なし。R-01）。長さと期限は家庭の招待コードと同じ */
export const ADMIN_INVITATION_CODE_LENGTH = 12;

export async function issueInvitation(a: AdminCtx) {
  return inTransaction(a.db, async () => {
    const { rows } = await a.db.query<{ id: string; code: string }>(
      `insert into app.invitations (code, issued_by_admin_id, expires_at, created_at)
       values ($1, $2, $3::timestamptz + make_interval(days => $4), $3) returning id, code`,
      [randomCode(ADMIN_INVITATION_CODE_LENGTH), a.adminId, a.now, INVITATION_VALID_DAYS],
    );
    // コードそのものは監査ログに入れない（使われる前に漏れないように）
    await audit(a, "admin.invitation_issue", { type: "invitation", id: rows[0].id });
    return rows[0].code;
  });
}
