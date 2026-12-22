import {
  CATCHPHRASE_CHILD_MESSAGE,
  CATCHPHRASE_PARENT_MESSAGE,
  checkCatchphrase,
  jstDate,
  type CatchphraseKey,
  type ToyCondition,
} from "@toy/shared";
import type pg from "pg";
import { errors } from "./errors";
import { invalidatePendingWith } from "./exchange-db";
import { notify } from "./notify";

/**
 * ひとことと期限の日を確かめ、残す期限の日を返す（D-059 ①）。確かめ方は shared の checkCatchphrase。ここでは 400 に変えるだけ。
 * dateUnchanged：保護者が状態だけを直すときなど、期限の日を変えていなければ、選べる範囲は確かめ直さない
 */
export function availableUntilFor(
  key: CatchphraseKey | null,
  condition: ToyCondition,
  until: string | null | undefined,
  now: Date,
  audience: "child" | "parent",
  opts: { dateUnchanged?: boolean } = {},
): string | null {
  const r = checkCatchphrase(key, condition, until, now);
  if (!("problem" in r)) return r.availableUntil;
  if (opts.dateUnchanged && r.problem === "date_out_of_range" && until) return until;
  const message = (audience === "child" ? CATCHPHRASE_CHILD_MESSAGE : CATCHPHRASE_PARENT_MESSAGE)[r.problem];
  throw errors.invalid(r.problem === "condition_mismatch" ? { catchphrase: message } : { availableUntil: message });
}

/**
 * 「○/○まで！」の日がすぎた出品を取り下げる（定期実行。D-059 ①）。
 * 公開中と承認待ちだけ。交換で確保中のものは、交換が終わって公開中に戻ったあとの次の実行で取り下げる。
 * 成立前の申請は、取り下げと同じく終わらせる（D-049）
 */
export async function endExpiredDeadlines(db: pg.ClientBase, now: Date, limit: number): Promise<number> {
  const today = jstDate(now);
  const { rows } = await db.query<{ id: string }>(
    `select id from app.listings
      where available_until < $1::date and status in ('published', 'pending_approval')
      order by available_until limit $2`,
    [today, limit],
  );
  let ended = 0;
  for (const { id } of rows) {
    await db.query("begin");
    try {
      // 出品の行を先にロックする（ロックの順は「出品 → 交換」）
      const r = await db.query<{ household_id: string }>(
        `update app.listings set status = 'withdrawn', ended_at = $2, updated_at = $2
          where id = $1 and available_until < $3::date and status in ('published', 'pending_approval')
          returning household_id`,
        [id, now, today],
      );
      if (r.rows[0]) {
        await invalidatePendingWith(db, [id], "listing_withdrawn", now);
        await notify(db, [r.rows[0].household_id], "listing_deadline_ended", { listingId: id }, now);
        ended++;
      }
      await db.query("commit");
    } catch (e) {
      await db.query("rollback");
      throw e;
    }
  }
  return ended;
}
