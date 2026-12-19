import type pg from "pg";
import { notify } from "./notify";

/** 成立前の状態 */
export const PENDING_STATUSES = ["pending_own_parent", "pending_partner_child", "pending_partner_parent"];

/**
 * 相手の家庭から見えるようになった交換か（BR-23、D-022）。
 * 申請した側の保護者が承認するまで（相手の子供の返事待ちに進むまで）、相手には見せない。
 * $1 は見る家庭の ID。交換の別名は e。
 */
export const EXCHANGE_VISIBLE = `(
  e.requester_household_id = $1
  or (e.partner_household_id = $1
      and exists (select 1 from app.exchange_events ev
                   where ev.exchange_id = e.id and ev.to_status = 'pending_partner_child'))
)`;

type InvalidatedRow = { id: string; from_status: string; requester_household_id: string; partner_household_id: string };

/**
 * 指定した出品を含む、成立前の交換を「無効」にし、出来事と通知を残す（E-15、09 §5.3、D-049）。
 * 出品の行をロックした後に呼ぶ（ロックの順番は「出品 → 交換」。10 §5.3）。
 */
export async function invalidatePendingWith(
  db: pg.ClientBase,
  listingIds: string[],
  reason: "listing_withdrawn" | "listing_hidden",
  now: Date,
) {
  const { rows } = await db.query<InvalidatedRow>(
    `with target as (
       select e.id, e.status, e.requester_household_id, e.partner_household_id
         from app.exchanges e
        where e.status = any($4::text[])
          and exists (select 1 from app.exchange_items i where i.exchange_id = e.id and i.listing_id = any($1::uuid[]))
        order by e.id
        for update
     ), changed as (
       update app.exchanges e
          set status = 'invalidated', end_reason = $2, ended_at = $3, step_deadline_at = null, updated_at = $3
         from target t
        where e.id = t.id and e.status = t.status
       returning e.id, t.status as from_status, t.requester_household_id, t.partner_household_id
     ), events as (
       insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, occurred_at)
       select id, 'invalidated', from_status, 'invalidated', 'system', $3 from changed
     )
     select * from changed`,
    [listingIds, reason, now, PENDING_STATUSES],
  );
  for (const r of rows) await notifyInvalidated(db, r, reason);
  return rows.map((r) => r.id);
}

/** 無効になった交換を、見えている家庭に知らせる（相手に届く前なら、申請した家庭だけ） */
export async function notifyInvalidated(db: pg.ClientBase, r: InvalidatedRow, reason: string) {
  const reached = r.from_status !== "pending_own_parent";
  await notify(db, reached ? [r.requester_household_id, r.partner_household_id] : [r.requester_household_id], "exchange_ended", {
    exchangeId: r.id,
    reason,
  });
}

/**
 * 成立後の交換が終わったときの後始末（E-10, 11, 13, 14）。
 * - 完了なら、おもちゃを「交換済み」にする。それ以外は「公開中」に戻す（非公開のものは非公開のまま）
 * - 確保を解除する
 * - メッセージを削除する（D-011、R-06）
 * 交換の出品の行を、先にロックしておくこと（lockListingsOf）。
 */
export async function releaseExchange(db: pg.ClientBase, exchangeId: string, completed: boolean, now: Date) {
  if (completed) {
    await db.query(
      `update app.listings set status = 'exchanged', ended_at = $2, updated_at = $2
        where id in (select listing_id from app.exchange_items where exchange_id = $1) and status = 'reserved'`,
      [exchangeId, now],
    );
  } else {
    await db.query(
      `update app.listings set status = 'published', updated_at = $2
        where id in (select listing_id from app.listing_reservations where exchange_id = $1) and status = 'reserved'`,
      [exchangeId, now],
    );
  }
  await db.query("delete from app.listing_reservations where exchange_id = $1", [exchangeId]);
  await db.query("delete from app.messages where exchange_id = $1", [exchangeId]);
}

/** 交換の出品を ID の順にロックする（成立と同じ順番。10 §5.3） */
export async function lockListingsOf(db: pg.ClientBase, exchangeId: string, mode: "update" | "share" = "update") {
  const { rows } = await db.query<{ id: string; status: string }>(
    `select id, status from app.listings
      where id in (select listing_id from app.exchange_items where exchange_id = $1)
      order by id for ${mode === "update" ? "update" : "share"}`,
    [exchangeId],
  );
  return rows;
}
