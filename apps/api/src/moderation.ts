import type pg from "pg";
import {
  AUTO_REMOVE_WINDOW_DAYS,
  LISTING_HIDDEN_DAYS,
  moderationOutcome,
  NO_SHOW_RESTRICTION_DAYS,
  SEVERE_REPORT_CATEGORIES,
} from "@toy/shared";
import { invalidatePendingWith, releaseExchange } from "./exchange-db";
import { notify } from "./notify";

/**
 * 通報による出品の一時停止・削除・取り下げ（09 §5、D-056）。運営の手を待たずに進める。
 * - 通報が基準に達したら一時停止（見えなくする）。その時点で交換（成立後も）・お気に入りとの紐付きを外す
 * - その家庭の出品への禁止事項の通報が、90日で別の家庭から3件になったら削除する
 * - 一時停止から14日たったら取り下げ、「内容を直して、もう一度出品してください」と知らせる
 */

/**
 * 出品と、その出品を使っている成立後の交換の出品を、ID の順にロックする（「出品 → 交換」の順。10 §5.3）。
 * 交換を止めるときに相手のおもちゃも戻すため、先にまとめてロックしておく。
 */
export async function lockForModeration(db: pg.ClientBase, listingId: string) {
  await db.query(
    `select l.id from app.listings l
      where l.id = $1
         or l.id in (select i2.listing_id from app.exchange_items i
                       join app.exchanges e on e.id = i.exchange_id and e.status = 'established'
                       join app.exchange_items i2 on i2.exchange_id = e.id
                      where i.listing_id = $1)
      order by l.id for update`,
    [listingId],
  );
}

/** 出品と交換・お気に入りとの紐付きを外す。出品の状態を変えた後に呼ぶ */
async function detach(db: pg.ClientBase, listingId: string, now: Date) {
  // 成立前の交換は無効にする
  await invalidatePendingWith(db, [listingId], "listing_hidden", now);
  // 成立後の交換も終わりにし、確保を外す（相手のおもちゃは公開中に戻る）
  const { rows } = await db.query<{ id: string; requester_household_id: string; partner_household_id: string }>(
    `select e.id, e.requester_household_id, e.partner_household_id from app.exchanges e
      where e.status = 'established'
        and exists (select 1 from app.exchange_items i where i.exchange_id = e.id and i.listing_id = $1)
      order by e.id for update`,
    [listingId],
  );
  for (const e of rows) {
    const u = await db.query(
      `update app.exchanges set status = 'cancelled', end_reason = 'listing_hidden', ended_at = $2, step_deadline_at = null, updated_at = $2
        where id = $1 and status = 'established'`,
      [e.id, now],
    );
    if (u.rowCount !== 1) continue;
    await releaseExchange(db, e.id, false, now);
    await db.query(
      `insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, occurred_at)
       values ($1, 'invalidated', 'established', 'cancelled', 'system', $2)`,
      [e.id, now],
    );
    await notify(db, [e.requester_household_id, e.partner_household_id], "exchange_ended", {
      exchangeId: e.id,
      reason: "listing_hidden",
    }, now);
  }
  await db.query("delete from app.favorites where listing_id = $1", [listingId]);
}

/** 対応中の通報を、自動の対応として閉じる */
async function closeReports(db: pg.ClientBase, listingId: string, resolution: string, now: Date) {
  await db.query(
    `update app.reports set status = 'resolved', resolution = $2, resolved_at = $3
      where target_listing_id = $1 and status <> 'resolved'`,
    [listingId, resolution, now],
  );
}

/**
 * 通報が基準に達した出品を、一時停止か削除にする（D-056）。lockForModeration の後に呼ぶ。
 * 返り値は新しい状態（変えなかったら null）。
 */
export async function moderateListing(db: pg.ClientBase, listingId: string, now: Date): Promise<"hidden" | "removed" | null> {
  const { rows } = await db.query<{ status: string; household_id: string; severe_households: number }>(
    `select l.status, l.household_id,
            (select count(distinct r.reporter_household_id) from app.reports r
               join app.listings x on x.id = r.target_listing_id
              where x.household_id = l.household_id and r.category = any($3::text[])
                and r.created_at > $2::timestamptz - make_interval(days => $4::int))::int as severe_households
       from app.listings l where l.id = $1`,
    [listingId, now, SEVERE_REPORT_CATEGORIES, AUTO_REMOVE_WINDOW_DAYS],
  );
  const l = rows[0];
  if (!l || !["published", "reserved", "hidden"].includes(l.status)) return null;
  const to = moderationOutcome(l.severe_households);
  if (to === l.status) return null;
  await db.query(
    `update app.listings
        set status = $2, updated_at = $3,
            hidden_at = case when $2 = 'hidden' then $3 else hidden_at end,
            ended_at = case when $2 = 'removed' then $3 else ended_at end
      where id = $1`,
    [listingId, to, now],
  );
  await detach(db, listingId, now);
  if (to === "removed") {
    await closeReports(db, listingId, "禁止事項の通報が続いたため、自動で削除（D-056）", now);
    await notify(db, [l.household_id], "listing_removed", { listingId }, now);
  } else {
    await notify(db, [l.household_id], "listing_hidden", { listingId, days: String(LISTING_HIDDEN_DAYS) }, now);
  }
  return to;
}

/** 一時停止から14日たった出品を取り下げ、出し直してもらう（定期実行。D-056） */
export async function endExpiredHidden(db: pg.ClientBase, now: Date, limit: number) {
  const { rows } = await db.query<{ id: string; household_id: string }>(
    `update app.listings l set status = 'withdrawn', ended_at = $1, updated_at = $1
      where l.id in (select id from app.listings
                      where status = 'hidden' and hidden_at <= $1::timestamptz - make_interval(days => $2::int)
                      order by hidden_at limit $3 for update skip locked)
      returning l.id, l.household_id`,
    [now, LISTING_HIDDEN_DAYS, limit],
  );
  for (const l of rows) {
    await closeReports(db, l.id, `一時停止から${LISTING_HIDDEN_DAYS}日たったため、自動で取り下げ（D-056）`, now);
    await notify(db, [l.household_id], "listing_hidden_ended", { listingId: l.id }, now);
  }
  return rows.length;
}

/** 「来なかった」による申し込みの一時停止を、14日たったら解く（定期実行。D-057） */
export async function liftExpiredRestrictions(db: pg.ClientBase, now: Date, limit: number) {
  const { rows } = await db.query<{ id: string }>(
    `update app.households h set exchange_restricted_at = null, updated_at = $1
      where h.id in (select id from app.households
                      where exchange_restricted_at <= $1::timestamptz - make_interval(days => $2::int)
                      order by exchange_restricted_at limit $3 for update skip locked)
      returning h.id`,
    [now, NO_SHOW_RESTRICTION_DAYS, limit],
  );
  if (rows.length > 0) await notify(db, rows.map((r) => r.id), "exchange_restriction_lifted", {}, now);
  return rows.length;
}
