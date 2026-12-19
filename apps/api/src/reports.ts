import { REPORTS_PER_DAY, SEVERE_REPORT_CATEGORIES, shouldHideListing } from "@toy/shared";
import { z } from "zod";
import { readJson, type Ctx } from "./context";
import { errors } from "./errors";
import { EXCHANGE_VISIBLE, invalidatePendingWith } from "./exchange-db";
import { VISIBLE_TO_OTHERS } from "./listings";

/**
 * 通報（11 §5.5、FR-070〜073、09 §5、D-039, D-040, D-049）
 * - 出品：見えている他の家庭の出品か、自分の交換に入っている相手の出品
 * - 家庭・交換：自分の交換（相手から見えるようになったもの）。家庭は交換の相手を指す
 * - メッセージ：成立中の自分の交換。その交換のメッセージをすべて証拠として写し取る（D-049）
 */
const reportSchema = z.object({
  target: z.discriminatedUnion("type", [
    z.object({ type: z.literal("listing"), listingId: z.uuid() }),
    z.object({ type: z.literal("household"), exchangeId: z.uuid() }),
    z.object({ type: z.literal("exchange"), exchangeId: z.uuid() }),
    z.object({ type: z.literal("message"), exchangeId: z.uuid() }),
  ]),
  category: z.enum(["child_personal_info", "prohibited_item", "not_as_pictured", "message_violation", "other"]),
  note: z.string().trim().max(500, "500文字までです").default(""),
});

export async function createReport(c: Ctx) {
  const input = await readJson(c, reportSchema);
  const { db, now, session } = c.var;
  const me = session.householdId;

  const recent = await db.query<{ n: number }>(
    "select count(*)::int as n from app.reports where reporter_household_id = $1 and created_at > $2",
    [me, new Date(now.getTime() - 24 * 60 * 60 * 1000)],
  );
  if (recent.rows[0].n >= REPORTS_PER_DAY) throw errors.rateLimited();

  await db.query("begin");
  let reportId: string;
  try {
    reportId = await (input.target.type === "listing"
      ? reportListing(c, input.target.listingId, input.category, input.note)
      : reportExchange(c, input.target.type, input.target.exchangeId, input.category, input.note));
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    // 同じ家庭が、同じ対象を対応中に2回通報した（BR-41）
    if ((e as { code?: string }).code === "23505" && String((e as { constraint?: string }).constraint).startsWith("reports_once")) {
      throw errors.alreadyReported();
    }
    throw e;
  }
  return c.json({ id: reportId }, 201);
}

async function reportListing(c: Ctx, listingId: string, category: string, note: string) {
  const { db, now, session } = c.var;
  // 出品の行を先にロックし、同時の通報でも数え間違えないようにする（ロックの順番は「出品 → 交換」）
  const target = await db.query<{ id: string }>(
    `select l.id from app.listings l join app.households h on h.id = l.household_id
      where l.id = $2 and l.household_id <> $1
        and ((${VISIBLE_TO_OTHERS})
             or exists (select 1 from app.exchange_items i join app.exchanges e on e.id = i.exchange_id
                         where i.listing_id = l.id and ${EXCHANGE_VISIBLE}))
      for update of l`,
    [session.householdId, listingId],
  );
  if (target.rowCount !== 1) throw errors.notFound();

  const r = await db.query<{ id: string }>(
    `insert into app.reports (reporter_household_id, target_type, target_listing_id, category, note, created_at)
     values ($1, 'listing', $2, $3, $4, $5) returning id`,
    [session.householdId, listingId, category, note, now],
  );

  // 自動で非公開にする基準（09 §5.1）。対応中の通報を数える
  const counts = await db.query<{ severe: number; households: number }>(
    `select count(*) filter (where category = any($2::text[]))::int as severe,
            count(distinct reporter_household_id)::int as households
       from app.reports where target_listing_id = $1 and status <> 'resolved'`,
    [listingId, SEVERE_REPORT_CATEGORIES],
  );
  if (shouldHideListing(counts.rows[0].severe, counts.rows[0].households)) {
    const hidden = await db.query(
      `update app.listings set status = 'hidden', hidden_at = $2, updated_at = $2
        where id = $1 and status in ('published', 'reserved')`,
      [listingId, now],
    );
    // 成立前の交換は無効にする。成立後の交換はそのまま続け、運営が判断する（09 §5.3）
    if (hidden.rowCount === 1) await invalidatePendingWith(db, [listingId], "listing_hidden", now);
  }
  return r.rows[0].id;
}

async function reportExchange(c: Ctx, type: "household" | "exchange" | "message", exchangeId: string, category: string, note: string) {
  const { db, now, session } = c.var;
  const me = session.householdId;
  const ex = await db.query<{ status: string; requester_household_id: string; partner_household_id: string }>(
    `select e.status, e.requester_household_id, e.partner_household_id from app.exchanges e
      where e.id = $2 and ${EXCHANGE_VISIBLE}
      for share`,
    [me, exchangeId],
  );
  const row = ex.rows[0];
  if (!row) throw errors.notFound();
  const other = row.requester_household_id === me ? row.partner_household_id : row.requester_household_id;
  // メッセージは成立中だけある（終わると消える）
  if (type === "message" && row.status !== "established") throw errors.messagesUnavailable();

  const r = await db.query<{ id: string }>(
    `insert into app.reports
       (reporter_household_id, target_type, target_household_id, target_exchange_id, category, note, created_at)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [me, type, type === "household" ? other : null, type === "household" ? null : exchangeId, category, note, now],
  );
  const reportId = r.rows[0].id;
  if (type === "message") {
    // その時点の本文を写し取る。元のメッセージは交換が終わると消える（D-039）
    await db.query(
      `insert into app.report_message_evidence (report_id, original_message_id, original_sender_household_id, body, sent_at)
       select $1, id, sender_household_id, body, sent_at from app.messages where exchange_id = $2`,
      [reportId, exchangeId],
    );
  }
  return reportId;
}
