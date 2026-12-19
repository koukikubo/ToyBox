import type { ClientBase } from "pg";
import { HANDOVER_DEADLINE_DAYS } from "@toy/shared";

/** 成立前の状態（他の交換が成立したら「無効」にする対象） */
const PENDING_STATUSES = ["pending_own_parent", "pending_partner_child", "pending_partner_parent"];

export type EstablishResult =
  | { ok: true; invalidatedExchangeIds: string[] }
  | {
      ok: false;
      /**
       * state_conflict：交換がすでに別の状態か、操作する家庭が違う
       * not_reservable：対象のおもちゃが公開中でない（先に別の交換で確保された、など）
       * reservation_conflict：確保の一意制約に当たった（同時の操作。ロックがあれば通常は起きない）
       */
      reason: "state_conflict" | "not_reservable" | "reservation_conflict";
    };

export type EstablishInput = {
  exchangeId: string;
  /** 承認する保護者の家庭（申請を受けた側） */
  householdId: string;
  now: Date;
  idempotencyKey?: string;
};

/**
 * 相手の保護者の承認で交換を成立させる（遷移 E-08、10 §5.3、NFR-DI-01・04）。
 *
 * 1つのトランザクションで、おもちゃの確保・他の申請の無効化・出来事の記録を
 * すべて行うか、何もしないかのどちらかにする。
 *
 * ロックの順番は「出品（ID の順）→ 交換」。交換の行を先にロックすると、
 * 同じおもちゃを含む2つの成立が同時に来たとき、互いの交換の行と出品を待ち合って
 * デッドロックになる（工程13の同時実行テストで確認。10 §5.3 を更新）。
 *
 * client は、ほかの処理と共有していない1本の接続を渡す。
 */
export async function establishExchange(client: ClientBase, input: EstablishInput): Promise<EstablishResult> {
  await client.query("begin");
  try {
    const result = await establishInTransaction(client, input);
    await client.query(result.ok ? "commit" : "rollback");
    return result;
  } catch (e) {
    await client.query("rollback");
    // 確保の一意制約（listing_reservations の主キー）に当たったら、同時の操作に負けたとして扱う
    if (isReservationConflict(e)) return { ok: false, reason: "reservation_conflict" };
    throw e;
  }
}

/**
 * 成立の処理だけを行う（begin・commit は呼ぶ側）。通知の予約など、同じトランザクションで
 * 行いたい処理がある API から使う。ok: false のときは、呼ぶ側で必ず rollback する。
 * 確保の一意制約に当たったときは例外になる（isReservationConflict で見分ける）。
 */
export async function establishInTransaction(client: ClientBase, input: EstablishInput): Promise<EstablishResult> {
  const { exchangeId, householdId, now, idempotencyKey } = input;
  // 先に状態を見る（ロックはしない）。2回目の承認などを「状態の衝突」として正しく返すため。
  // ここを通っても、下の条件つき更新で最後にもう一度確かめる
  const current = await client.query<{ status: string; partner_household_id: string }>(
    "select status, partner_household_id from app.exchanges where id = $1",
    [exchangeId],
  );
  const ex = current.rows[0];
  if (!ex || ex.status !== "pending_partner_parent" || ex.partner_household_id !== householdId) {
    return { ok: false, reason: "state_conflict" };
  }

  // 対象のおもちゃ（申請の後は変わらないので、ロックせずに読む）
  const items = await client.query<{ listing_id: string }>(
    "select listing_id from app.exchange_items where exchange_id = $1",
    [exchangeId],
  );
  if (items.rowCount === 0) return { ok: false, reason: "state_conflict" };
  const listingIds = items.rows.map((r) => r.listing_id);

  // 1. 出品を ID の順にロックし、すべて公開中か確かめる
  const locked = await client.query<{ id: string; status: string }>(
    "select id, status from app.listings where id = any($1::uuid[]) order by id for update",
    [listingIds],
  );
  if (locked.rowCount !== listingIds.length || locked.rows.some((r) => r.status !== "published")) {
    return { ok: false, reason: "not_reservable" };
  }

  // 2. 交換を条件つきで「成立」にする（0行なら、状態が先に進んでいたか、家庭が違う）
  const updated = await client.query(
    `update app.exchanges
        set status = 'established',
            established_at = $3,
            step_deadline_at = $3::timestamptz + make_interval(days => $4::int),
            updated_at = $3
      where id = $1
        and partner_household_id = $2
        and status = 'pending_partner_parent'`,
    [exchangeId, householdId, now, HANDOVER_DEADLINE_DAYS],
  );
  if (updated.rowCount !== 1) return { ok: false, reason: "state_conflict" };

  // 3. 確保する（一意制約で、二重の確保を DB でも止める）
  await client.query(
    `insert into app.listing_reservations (listing_id, exchange_id, reserved_at)
     select listing_id, exchange_id, $2 from app.exchange_items where exchange_id = $1`,
    [exchangeId, now],
  );

  // 4. 出品を「確保中」にする
  await client.query("update app.listings set status = 'reserved', updated_at = $2 where id = any($1::uuid[])", [
    listingIds,
    now,
  ]);

  // 5. 同じおもちゃを含む、成立前の他の交換を「無効」にし、出来事を残す（遷移 E-15）
  const invalidated = await client.query<{ id: string }>(
    `with target as (
       select e.id, e.status
         from app.exchanges e
        where e.id <> $1
          and e.status = any($4::text[])
          and exists (select 1 from app.exchange_items i
                       where i.exchange_id = e.id and i.listing_id = any($2::uuid[]))
        for update
     ), changed as (
       update app.exchanges e
          set status = 'invalidated', end_reason = 'other_exchange_established',
              ended_at = $3, step_deadline_at = null, updated_at = $3
         from target t
        where e.id = t.id
          and e.status = t.status
       returning e.id, t.status as from_status
     )
     insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, occurred_at)
     select id, 'invalidated', from_status, 'invalidated', 'system', $3 from changed
     returning exchange_id as id`,
    [exchangeId, listingIds, now, PENDING_STATUSES],
  );

  // 6. 承認の出来事を残す
  await client.query(
    `insert into app.exchange_events
       (exchange_id, action, from_status, to_status, actor_type, actor_household_id, idempotency_key, occurred_at)
     values ($1, 'partner_parent_approve', 'pending_partner_parent', 'established', 'guardian', $2, $3, $4)`,
    [exchangeId, householdId, idempotencyKey ?? null, now],
  );

  return { ok: true, invalidatedExchangeIds: invalidated.rows.map((r) => r.id) };
}

/** 確保の一意制約（listing_reservations の主キー）に当たった例外か */
export function isReservationConflict(e: unknown): boolean {
  return isUniqueViolation(e, "listing_reservations_pkey");
}

function isUniqueViolation(e: unknown, constraint: string): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { code?: string }).code === "23505" &&
    (e as { constraint?: string }).constraint === constraint
  );
}
