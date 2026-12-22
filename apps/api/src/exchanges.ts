import { rejectBlockedWords } from "./words";
import {
  ACTIVE_STATUSES,
  AUTO_COMPLETE_DAYS,
  ageBand,
  isEligibleAge,
  MAX_ACTIVE_REQUESTS_PER_CHILD,
  MAX_ITEMS_PER_SIDE,
  MAX_PENDING_REQUESTS_PER_LISTING,
  MESSAGE_MAX_LENGTH,
  nextExchangeStatus,
  NO_SHOW_SUSPEND_COUNT,
  NO_SHOW_WINDOW_DAYS,
  STEP_DEADLINE_DAYS,
  type ExchangeAction,
  type ExchangeStatus,
  THANKS_PHRASES,
  THANKS_STAMPS,
  type ThanksPhrase,
  type ThanksStamp,
} from "@toy/shared";
import { establishInTransaction, isReservationConflict } from "@toy/db";
import type pg from "pg";
import { z } from "zod";
import { readJson, type Ctx } from "./context";
import { errors } from "./errors";
import { EXCHANGE_VISIBLE, lockListingsOf, notifyInvalidated, PENDING_STATUSES, releaseExchange } from "./exchange-db";
import { COVER_KEY, decodeCursor, encodeCursor, idParam, imageUrl, limitSchema, readQuery, VISIBLE_TO_OTHERS } from "./listings";
import { notify } from "./notify";

/** 回数の制限（11 §8。厳密に数えるため DB で数える） */
export const REQUESTS_PER_HOUR = 20;
export const MESSAGES_PER_HOUR = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);

// ---------------------------------------------------------------
// 共通
// ---------------------------------------------------------------

/** 2回押し対策（09 T-03）。状態を変える操作には、画面が作った乱数を付けてもらう */
function idempotencyKey(c: Ctx): string {
  const key = c.req.header("Idempotency-Key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
    throw errors.invalid({ "Idempotency-Key": "16〜64文字の英数字を付けてください" });
  }
  return key;
}

/** 同じキーで受けた操作があれば、その交換と操作を返す */
async function priorAction(db: pg.ClientBase, householdId: string, key: string) {
  const r = await db.query<{ exchange_id: string; action: string }>(
    "select exchange_id, action from app.exchange_events where actor_household_id = $1 and idempotency_key = $2",
    [householdId, key],
  );
  return r.rows[0];
}

function isIdempotencyConflict(e: unknown) {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { code?: string }).code === "23505" &&
    (e as { constraint?: string }).constraint === "exchange_events_idempotency_key"
  );
}

/** 見る人。保護者モードでなければ子供の画面（自分の交換だけ、一部の項目。D-049） */
type Viewer = { householdId: string; isParent: boolean; childId?: string };

function viewerOf(c: Ctx): Viewer {
  const s = c.var.session;
  if (!s.isParentMode && !s.childId) throw errors.childInvalid();
  return { householdId: s.householdId, isParent: s.isParentMode, childId: s.isParentMode ? undefined : s.childId };
}

type Row = {
  id: string;
  status: ExchangeStatus;
  end_reason: string | null;
  step_deadline_at: Date | null;
  established_at: Date | null;
  ended_at: Date | null;
  created_at: Date;
  cursor_at: string;
  requester_household_id: string;
  partner_household_id: string;
  requester_child_id: string;
  partner_child_id: string;
  rc_nickname: string;
  rc_avatar: string;
  rc_birth: string | null;
  pc_nickname: string;
  pc_avatar: string;
  pc_birth: string | null;
  rh_name: string;
  ph_name: string;
  receipts: string[] | null;
  thanks_from: string[] | null;
};

const SELECT_ROWS = `
  select e.id, e.status, e.end_reason, e.step_deadline_at, e.established_at, e.ended_at, e.created_at,
         e.created_at::text as cursor_at,
         e.requester_household_id, e.partner_household_id, e.requester_child_id, e.partner_child_id,
         rc.nickname as rc_nickname, rc.avatar as rc_avatar, to_char(rc.birth_month, 'YYYY-MM') as rc_birth,
         pc.nickname as pc_nickname, pc.avatar as pc_avatar, to_char(pc.birth_month, 'YYYY-MM') as pc_birth,
         rh.display_name as rh_name, ph.display_name as ph_name,
         (select array_agg(r.household_id) from app.exchange_receipts r where r.exchange_id = e.id) as receipts,
         (select array_agg(t.from_household_id) from app.thanks t where t.exchange_id = e.id) as thanks_from
    from app.exchanges e
    join app.child_profiles rc on rc.id = e.requester_child_id
    join app.child_profiles pc on pc.id = e.partner_child_id
    join app.households rh on rh.id = e.requester_household_id
    join app.households ph on ph.id = e.partner_household_id`;

/** 見る人に見えるかどうかの条件（$1 家庭、$2 子供の画面なら子供の ID） */
function visibleWhere(v: Viewer) {
  return v.childId
    ? `${EXCHANGE_VISIBLE} and (e.requester_child_id = $2 or e.partner_child_id = $2)`
    : `${EXCHANGE_VISIBLE} and $2::uuid is null`;
}

async function loadRow(c: Ctx, v: Viewer, id: string): Promise<Row> {
  const { rows } = await c.var.db.query<Row>(`${SELECT_ROWS} where ${visibleWhere(v)} and e.id = $3`, [
    v.householdId,
    v.childId ?? null,
    id,
  ]);
  // 見る権限のないものも 404（11 §3.3）
  if (!rows[0]) throw errors.notFound();
  return rows[0];
}

type ItemRow = { exchange_id: string; listing_id: string; side: "give" | "get"; name: string; name_reading: string; cover_key: string | null };

async function loadItems(c: Ctx, ids: string[]) {
  const { rows } = await c.var.db.query<ItemRow>(
    `select i.exchange_id, i.listing_id, i.side, l.name, l.name_reading, ${COVER_KEY} as cover_key
       from app.exchange_items i join app.listings l on l.id = i.listing_id
      where i.exchange_id = any($1::uuid[])
      order by l.name, l.id`,
    [ids],
  );
  const byExchange = new Map<string, ItemRow[]>();
  for (const r of rows) byExchange.set(r.exchange_id, [...(byExchange.get(r.exchange_id) ?? []), r]);
  return byExchange;
}

const PARENT_ACTIONS: ExchangeAction[] = [
  "own_parent_approve",
  "own_parent_reject",
  "partner_parent_approve",
  "partner_parent_reject",
  "cancel",
  "call_off",
  "confirm_receipt",
  "report_no_show",
];
const CHILD_ACTIONS: ExchangeAction[] = ["partner_child_accept", "partner_child_decline"];
const ALL_ACTIONS = [...PARENT_ACTIONS, ...CHILD_ACTIONS];

/** 立場として、その操作をしてよい人か（状態は見ない。09 §2.3、canPerform と同じ決まり） */
function mayPerform(r: Row, action: ExchangeAction, v: Viewer): boolean {
  const requester = r.requester_household_id === v.householdId;
  switch (action) {
    case "own_parent_approve":
    case "own_parent_reject":
      return requester && v.isParent;
    case "partner_child_accept":
    case "partner_child_decline":
      // 申請を受けた子供本人が、子供モードで選ぶ（D-020, D-025）
      return !requester && !v.isParent && v.childId === r.partner_child_id;
    case "partner_parent_approve":
    case "partner_parent_reject":
      return !requester && v.isParent;
    case "cancel":
      // 成立前に取り消せるのは申請した側だけ（E-07）。成立後はどちらからでも（E-11）
      return v.isParent && (r.status === "established" || requester);
    case "call_off":
    case "confirm_receipt":
    case "report_no_show":
      return v.isParent;
  }
}

function confirmedByMe(r: Row, v: Viewer) {
  return (r.receipts ?? []).includes(v.householdId);
}

/** 見る人が、いまできる操作 */
function availableActions(r: Row, v: Viewer): ExchangeAction[] {
  return ALL_ACTIONS.filter((a) => {
    if (!nextExchangeStatus(r.status, a) || !mayPerform(r, a, v)) return false;
    if ((a === "confirm_receipt" || a === "report_no_show") && confirmedByMe(r, v)) return false;
    return true;
  });
}

function view(c: Ctx, r: Row, items: ItemRow[], v: Viewer) {
  const role = r.requester_household_id === v.householdId ? "requester" : "partner";
  const child = (id: string, nickname: string, avatar: string, birth: string | null, mine: boolean) => ({
    ...(mine && { id }),
    nickname,
    avatar,
    // 他の家庭の子供は年齢帯だけ（NFR-PR-07、D-048）
    ageBand: ageBand(birth, c.var.now),
  });
  const toItem = (i: ItemRow) => ({ listingId: i.listing_id, name: i.name, nameReading: i.name_reading, coverImageUrl: imageUrl(c, i.cover_key) });
  const base = {
    id: r.id,
    role,
    status: r.status,
    requesterChild: child(r.requester_child_id, r.rc_nickname, r.rc_avatar, r.rc_birth, role === "requester"),
    partnerChild: child(r.partner_child_id, r.pc_nickname, r.pc_avatar, r.pc_birth, role === "partner"),
    // 申請した子供から見て「出す」「もらう」
    give: items.filter((i) => i.side === "give").map(toItem),
    get: items.filter((i) => i.side === "get").map(toItem),
    actions: availableActions(r, v),
    // 終わった交換で、自分の側がもう「ありがとう」を送ったか（D-059 ③）。相手から届いたかは、ここでは見せない
    thanksSent: (r.thanks_from ?? []).includes(v.householdId),
  };
  // 子供の画面には、相手の家庭の名前・期限・終わり方の理由・受け取りの確認を出さない（D-049）
  if (!v.isParent) return base;
  const receipts = r.receipts ?? [];
  const other = role === "requester" ? r.partner_household_id : r.requester_household_id;
  return {
    ...base,
    otherHousehold: { displayName: role === "requester" ? r.ph_name : r.rh_name },
    endReason: r.end_reason,
    stepDeadlineAt: r.step_deadline_at?.toISOString() ?? null,
    establishedAt: r.established_at?.toISOString() ?? null,
    endedAt: r.ended_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    receipt: { mine: receipts.includes(v.householdId), other: receipts.includes(other) },
  };
}

async function detail(c: Ctx, v: Viewer, id: string) {
  const r = await loadRow(c, v, id);
  const items = await loadItems(c, [id]);
  return view(c, r, items.get(id) ?? [], v);
}

async function insertEvent(
  db: pg.ClientBase,
  e: { exchangeId: string; action: string; from: string | null; to: string; v: Viewer; key: string | null; now: Date },
) {
  const asChild = CHILD_ACTIONS.includes(e.action as ExchangeAction) || e.action === "requested";
  await db.query(
    `insert into app.exchange_events
       (exchange_id, action, from_status, to_status, actor_type, actor_household_id, actor_child_id, idempotency_key, occurred_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      e.exchangeId,
      e.action,
      e.from,
      e.to,
      asChild ? "child" : "guardian",
      e.v.householdId,
      asChild ? (e.v.childId ?? null) : null,
      e.key,
      e.now,
    ],
  );
}

async function isRestricted(db: pg.ClientBase, householdId: string) {
  const r = await db.query("select 1 from app.households where id = $1 and exchange_restricted_at is not null", [householdId]);
  return r.rowCount === 1;
}

/** トランザクションの中で処理する。ApiError は取り消して投げ直す */
async function inTransaction<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    const result = await fn();
    await db.query("commit");
    return result;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

// ---------------------------------------------------------------
// 申請（E-01、FR-040、D-040, D-049）
// ---------------------------------------------------------------

const requestSchema = z.object({
  giveListingIds: z
    .array(z.uuid())
    .min(1, "出すおもちゃを えらんでください")
    .max(MAX_ITEMS_PER_SIDE, `出すおもちゃは ${MAX_ITEMS_PER_SIDE}こ までです`),
  getListingIds: z
    .array(z.uuid())
    .min(1, "もらうおもちゃを えらんでください")
    .max(MAX_ITEMS_PER_SIDE, `もらうおもちゃは ${MAX_ITEMS_PER_SIDE}こ までです`),
}).refine((v) => new Set([...v.giveListingIds, ...v.getListingIds]).size === v.giveListingIds.length + v.getListingIds.length, {
  message: "同じおもちゃが2回入っています",
  path: ["getListingIds"],
});

export async function requestExchange(c: Ctx) {
  const key = idempotencyKey(c);
  const input = await readJson(c, requestSchema);
  const { db, now, session } = c.var;
  const v: Viewer = { householdId: session.householdId, isParent: false, childId: session.childId };
  const childId = session.childId as string;

  const prior = await priorAction(db, v.householdId, key);
  if (prior) return repeatResult(c, v, prior, "requested");

  const sw = await db.query<{ is_enabled: boolean }>("select is_enabled from app.service_switches where key = 'exchange_request'");
  if (sw.rows[0] && !sw.rows[0].is_enabled) throw errors.exchangePaused();
  if (await isRestricted(db, v.householdId)) throw errors.exchangeRestricted();
  const child = await db.query<{ birth_month: string | null }>(
    "select to_char(birth_month, 'YYYY-MM') as birth_month from app.child_profiles where id = $1",
    [childId],
  );
  const birth = child.rows[0]?.birth_month;
  if (!birth || !isEligibleAge(birth, now)) throw errors.childNotEligible();
  const recent = await db.query<{ n: number }>(
    `select count(*)::int as n from app.exchange_events
      where actor_household_id = $1 and action = 'requested' and occurred_at > $2`,
    [v.householdId, new Date(now.getTime() - 60 * 60 * 1000)],
  );
  if (recent.rows[0].n >= REQUESTS_PER_HOUR) throw errors.rateLimited();

  let created: string | { exchange_id: string; action: string };
  try {
    created = await inTransaction(db, () => createRequest(c, v, childId, input, key));
  } catch (e) {
    // 同じキーの要求が同時に来たときは、先に通った方の結果を返す
    if (isIdempotencyConflict(e)) {
      const p = await priorAction(db, v.householdId, key);
      if (p) return repeatResult(c, v, p, "requested");
    }
    throw e;
  }
  if (typeof created !== "string") return repeatResult(c, v, created, "requested");
  return c.json(await detail(c, v, created), 201);
}

async function createRequest(
  c: Ctx,
  v: Viewer,
  childId: string,
  input: z.infer<typeof requestSchema>,
  key: string,
): Promise<string | { exchange_id: string; action: string }> {
  const { db, now } = c.var;
  // 同じ子供の申請を順番に処理し、件数の上限（3件）を超えないようにする
  await db.query("select 1 from app.child_profiles where id = $1 for update", [childId]);
  // 同じキーの要求が同時に来て、先の要求がロックを持っていた場合は、その結果を返す（T-03）
  const prior = await priorAction(db, v.householdId, key);
  if (prior) return prior;
  // 出品を ID の順にロックする（成立と同じ順番。10 §5.3）
  const ids = [...input.giveListingIds, ...input.getListingIds];
  await db.query("select 1 from app.listings where id = any($1::uuid[]) order by id for share", [ids]);
  // 運営の停止と同時に来たとき：停止は家庭の出品をすべてロックするので、ここで順番になる。
  // ロックの後に、自分の家庭がまだ利用中か確かめる（相手の家庭は VISIBLE_TO_OTHERS で確かめる。D-055）
  const me = await db.query("select 1 from app.households where id = $1 and status = 'active'", [v.householdId]);
  if (me.rowCount !== 1) throw errors.householdInactive();

  const give = await db.query("select 1 from app.listings where id = any($1::uuid[]) and child_profile_id = $2 and status = 'published'", [
    input.giveListingIds,
    childId,
  ]);
  if (give.rowCount !== input.giveListingIds.length) throw errors.invalid({ giveListingIds: "出せない おもちゃが はいっています" });
  const get = await db.query<{ child_profile_id: string; household_id: string }>(
    `select l.child_profile_id, l.household_id from app.listings l join app.households h on h.id = l.household_id
      where l.id = any($2::uuid[]) and ${VISIBLE_TO_OTHERS}`,
    [v.householdId, input.getListingIds],
  );
  if (get.rowCount !== input.getListingIds.length) throw errors.invalid({ getListingIds: "もらえない おもちゃが はいっています" });
  const partners = new Set(get.rows.map((r) => r.child_profile_id));
  if (partners.size !== 1) throw errors.invalid({ getListingIds: "1回の申請で えらべるのは、ひとりの おともだちの おもちゃだけです" });
  const partnerChildId = get.rows[0].child_profile_id;
  const partnerHouseholdId = get.rows[0].household_id;

  const active = await db.query<{ n: number }>(
    "select count(*)::int as n from app.exchanges where requester_child_id = $1 and ended_at is null",
    [childId],
  );
  if (active.rows[0].n >= MAX_ACTIVE_REQUESTS_PER_CHILD) throw errors.exchangeLimit();

  const crowded = await db.query(
    `select 1 from app.exchange_items i join app.exchanges e on e.id = i.exchange_id
      where i.listing_id = any($1::uuid[]) and i.side = 'get' and e.status = any($2::text[])
      group by i.listing_id having count(*) >= $3`,
    [input.getListingIds, PENDING_STATUSES, MAX_PENDING_REQUESTS_PER_LISTING],
  );
  if ((crowded.rowCount ?? 0) > 0) throw errors.listingCrowded();

  // 同じ子供が、同じ「もらうおもちゃ」の組で進めている申請
  const duplicate = await db.query(
    `select 1 from app.exchanges e
      where e.requester_child_id = $1 and e.ended_at is null
        and (select array_agg(listing_id order by listing_id) from app.exchange_items where exchange_id = e.id and side = 'get')
            = (select array_agg(x order by x) from unnest($2::uuid[]) as x)`,
    [childId, input.getListingIds],
  );
  if ((duplicate.rowCount ?? 0) > 0) throw errors.duplicateRequest();

  const ex = await db.query<{ id: string }>(
    `insert into app.exchanges
       (requester_household_id, requester_child_id, partner_household_id, partner_child_id, status, step_deadline_at, created_at, updated_at)
     values ($1, $2, $3, $4, 'pending_own_parent', $5, $6, $6) returning id`,
    [v.householdId, childId, partnerHouseholdId, partnerChildId, addDays(now, STEP_DEADLINE_DAYS), now],
  );
  const id = ex.rows[0].id;
  for (const [side, list] of [
    ["give", input.giveListingIds],
    ["get", input.getListingIds],
  ] as const) {
    await db.query(
      "insert into app.exchange_items (exchange_id, listing_id, side) select $1, x, $2 from unnest($3::uuid[]) as x",
      [id, side, list],
    );
  }
  await insertEvent(db, { exchangeId: id, action: "requested", from: null, to: "pending_own_parent", v, key, now });
  await notify(db, [v.householdId], "exchange_requested", { exchangeId: id });
  return id;
}

/** 同じキーの2回目：1回目と同じ操作なら今の交換を返し、違う操作なら断る（T-03） */
async function repeatResult(c: Ctx, v: Viewer, prior: { exchange_id: string; action: string }, action: string, exchangeId?: string) {
  if (prior.action !== action || (exchangeId && prior.exchange_id !== exchangeId)) throw errors.idempotencyKeyReused();
  return c.json(await detail(c, v, prior.exchange_id), action === "requested" ? 201 : 200);
}

// ---------------------------------------------------------------
// 一覧と詳細
// ---------------------------------------------------------------

const listSchema = z.object({
  state: z.enum(["active", "ended"]).default("active"),
  cursor: z.string().max(200).optional(),
  limit: limitSchema,
});

export async function listExchanges(c: Ctx) {
  const v = viewerOf(c);
  const input = readQuery(c, listSchema);
  const cursor = decodeCursor(input.cursor);
  const params: unknown[] = [v.householdId, v.childId ?? null, ACTIVE_STATUSES, input.limit + 1];
  let after = "";
  if (cursor) {
    params.push(cursor.at, cursor.id);
    after = "and (e.created_at, e.id) < ($5::timestamptz, $6::uuid)";
  }
  const state = input.state === "active" ? "e.status = any($3::text[])" : "not (e.status = any($3::text[]))";
  const { rows } = await c.var.db.query<Row>(
    `${SELECT_ROWS} where ${visibleWhere(v)} and ${state} ${after}
      order by e.created_at desc, e.id desc limit $4`,
    params,
  );
  const page = rows.slice(0, input.limit);
  const items = await loadItems(c, page.map((r) => r.id));
  const last = page[page.length - 1];
  return c.json({
    items: page.map((r) => view(c, r, items.get(r.id) ?? [], v)),
    nextCursor: rows.length > input.limit && last ? encodeCursor(last.cursor_at, last.id) : null,
  });
}

export async function getExchange(c: Ctx) {
  return c.json(await detail(c, viewerOf(c), idParam(c)));
}

// ---------------------------------------------------------------
// 状態を変える操作（E-02〜E-13、11 §5.4）
// ---------------------------------------------------------------

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum([
      "own_parent_approve",
      "own_parent_reject",
      "partner_child_accept",
      "partner_child_decline",
      "partner_parent_approve",
      "partner_parent_reject",
      "cancel",
      "confirm_receipt",
      "report_no_show",
    ]),
  }),
  // その場で取りやめ：理由を選ぶ（写真と違う／その他。Q-186）
  z.object({ action: z.literal("call_off"), reason: z.enum(["not_as_pictured", "other"]) }),
]);

export async function performAction(c: Ctx) {
  const key = idempotencyKey(c);
  const id = idParam(c);
  const input = await readJson(c, actionSchema);
  const action = input.action;
  const { db, session } = c.var;

  // 画面の切り替え（保護者・子供）が合っていない
  if (PARENT_ACTIONS.includes(action) && !session.isParentMode) throw errors.parentModeRequired();
  if (CHILD_ACTIONS.includes(action) && session.isParentMode) throw errors.childModeRequired();
  const v = viewerOf(c);

  const row = await loadRow(c, v, id);
  const prior = await priorAction(db, v.householdId, key);
  if (prior) return repeatResult(c, v, prior, action, id);

  if (!mayPerform(row, action, v)) throw errors.actionNotAllowed();
  if (!nextExchangeStatus(row.status, action)) throw errors.exchangeStateConflict();
  if (action === "confirm_receipt" && confirmedByMe(row, v)) throw errors.receiptAlreadyConfirmed();
  // 受け取りを確認したのに「来なかった」は矛盾する（09 §2.3 E-12）
  if (action === "report_no_show" && confirmedByMe(row, v)) throw errors.noShowAfterReceipt();
  // 「来なかった」が続いた家庭は、新しい承認ができない（D-040 の5）
  if ((action === "own_parent_approve" || action === "partner_parent_approve") && (await isRestricted(db, v.householdId))) {
    throw errors.exchangeRestricted();
  }

  try {
    await inTransaction(db, () => apply(c, row, input, v, key));
  } catch (e) {
    if (isIdempotencyConflict(e)) {
      const p = await priorAction(db, v.householdId, key);
      if (p) return repeatResult(c, v, p, action, id);
    }
    if (isReservationConflict(e)) throw errors.exchangeNotReservable();
    throw e;
  }
  return c.json(await detail(c, v, id));
}

type ActionInput = z.infer<typeof actionSchema>;

async function apply(c: Ctx, row: Row, input: ActionInput, v: Viewer, key: string) {
  const { db, now } = c.var;
  const action = input.action;
  const requester = row.requester_household_id === v.householdId;
  const other = requester ? row.partner_household_id : row.requester_household_id;

  if (action === "partner_parent_approve") {
    const r = await establishInTransaction(db, { exchangeId: row.id, householdId: v.householdId, now, idempotencyKey: key });
    if (!r.ok) {
      throw r.reason === "state_conflict" ? errors.exchangeStateConflict() : errors.exchangeNotReservable();
    }
    await notify(db, [row.requester_household_id, row.partner_household_id], "exchange_established", { exchangeId: row.id });
    if (r.invalidatedExchangeIds.length > 0) {
      const inv = await db.query<{ id: string; from_status: string; requester_household_id: string; partner_household_id: string }>(
        `select e.id, ev.from_status, e.requester_household_id, e.partner_household_id
           from app.exchanges e join app.exchange_events ev on ev.exchange_id = e.id and ev.action = 'invalidated'
          where e.id = any($1::uuid[])`,
        [r.invalidatedExchangeIds],
      );
      for (const x of inv.rows) await notifyInvalidated(db, x, "other_exchange_established");
    }
    return;
  }

  if (row.status === "established") {
    // 成立後：出品 → 交換の順にロックする（10 §5.3）
    await lockListingsOf(db, row.id);
    if (action === "confirm_receipt") return confirmReceipt(c, row, v, key);
    const to = action === "call_off" ? "called_off" : "cancelled";
    const reason =
      action === "call_off"
        ? input.action === "call_off" && input.reason === "not_as_pictured"
          ? "called_off_not_as_pictured"
          : "called_off_other"
        : action === "report_no_show"
          ? "no_show"
          : requester
            ? "cancelled_by_requester"
            : "cancelled_by_partner";
    const u = await db.query(
      `update app.exchanges set status = $2, end_reason = $3, ended_at = $4, step_deadline_at = null, updated_at = $4
        where id = $1 and status = 'established'`,
      [row.id, to, reason, now],
    );
    if (u.rowCount !== 1) throw errors.exchangeStateConflict();
    if (action === "report_no_show") {
      // 自分が受け取りを確認していないこと（同時の確認に備えて、ここでも確かめる）
      const mine = await db.query("select 1 from app.exchange_receipts where exchange_id = $1 and household_id = $2", [
        row.id,
        v.householdId,
      ]);
      if (mine.rowCount === 1) throw errors.noShowAfterReceipt();
    }
    await releaseExchange(db, row.id, false, now);
    await insertEvent(db, { exchangeId: row.id, action, from: "established", to, v, key, now });
    if (action === "report_no_show") {
      await notify(db, [other], "exchange_no_show_reported", { exchangeId: row.id });
      await restrictIfRepeatedNoShow(db, other, now);
    } else {
      await notify(db, [other], "exchange_ended", { exchangeId: row.id, reason });
    }
    return;
  }

  // 成立前の操作
  const to = nextExchangeStatus(row.status, action) as ExchangeStatus;
  const ended = !ACTIVE_STATUSES.includes(to);
  if (action === "own_parent_approve") {
    // 対象のおもちゃがすべて公開中であること（E-02）。取り下げ・確保と同時に来ても順番に処理する
    const listings = await lockListingsOf(db, row.id, "share");
    if (listings.some((l) => l.status !== "published")) throw errors.exchangeNotReservable();
  }
  const reason = ended
    ? action === "partner_child_decline"
      ? "declined"
      : action === "cancel"
        ? "cancelled_by_requester"
        : "rejected"
    : null;
  const u = await db.query(
    `update app.exchanges
        set status = $3, end_reason = $4,
            ended_at = case when $5::boolean then $6::timestamptz else null end,
            step_deadline_at = case when $5::boolean then null else $7::timestamptz end,
            updated_at = $6
      where id = $1 and status = $2`,
    [row.id, row.status, to, reason, ended, now, addDays(now, STEP_DEADLINE_DAYS)],
  );
  if (u.rowCount !== 1) throw errors.exchangeStateConflict();
  await insertEvent(db, { exchangeId: row.id, action, from: row.status, to, v, key, now });

  switch (action) {
    case "own_parent_approve":
      // 相手の家庭に「子供に見せてほしい」と知らせる
      await notify(db, [row.partner_household_id], "exchange_received", { exchangeId: row.id });
      break;
    case "partner_child_accept":
      await notify(db, [row.partner_household_id], "exchange_partner_child_accepted", { exchangeId: row.id });
      break;
    case "partner_child_decline":
    case "partner_parent_reject":
      await notify(db, [row.requester_household_id], "exchange_ended", { exchangeId: row.id, reason: reason as string });
      break;
    case "cancel":
      // 相手に届いていれば、相手に知らせる
      if (row.status !== "pending_own_parent") {
        await notify(db, [row.partner_household_id], "exchange_ended", { exchangeId: row.id, reason: reason as string });
      }
      break;
  }
}

/** 受け取りの確認（E-09, E-10）。双方そろったら完了、片方なら7日後に自動で完了（09 §2.4） */
async function confirmReceipt(c: Ctx, row: Row, v: Viewer, key: string) {
  const { db, now } = c.var;
  const locked = await db.query<{ status: string }>("select status from app.exchanges where id = $1 for update", [row.id]);
  if (locked.rows[0]?.status !== "established") throw errors.exchangeStateConflict();
  const ins = await db.query(
    "insert into app.exchange_receipts (exchange_id, household_id, confirmed_at) values ($1, $2, $3) on conflict do nothing",
    [row.id, v.householdId, now],
  );
  if (ins.rowCount !== 1) throw errors.receiptAlreadyConfirmed();
  const count = await db.query<{ n: number }>("select count(*)::int as n from app.exchange_receipts where exchange_id = $1", [row.id]);
  if (count.rows[0].n >= 2) {
    await db.query(
      `update app.exchanges set status = 'completed', end_reason = 'both_confirmed', ended_at = $2,
              step_deadline_at = null, updated_at = $2 where id = $1`,
      [row.id, now],
    );
    await releaseExchange(db, row.id, true, now);
    await insertEvent(db, { exchangeId: row.id, action: "confirm_receipt", from: "established", to: "completed", v, key, now });
    await notify(db, [row.requester_household_id, row.partner_household_id], "exchange_completed", { exchangeId: row.id });
  } else {
    await db.query("update app.exchanges set step_deadline_at = $2, updated_at = $3 where id = $1", [
      row.id,
      addDays(now, AUTO_COMPLETE_DAYS),
      now,
    ]);
    await insertEvent(db, { exchangeId: row.id, action: "confirm_receipt", from: "established", to: "established", v, key, now });
  }
}

/**
 * 90日以内に、別々の家庭から2回「来なかった」と報告された家庭は、新しい申請と承認を一時停止する（09 §3、D-040 の5）。
 * 運営が確認して解除する。
 */
async function restrictIfRepeatedNoShow(db: pg.ClientBase, reported: string, now: Date) {
  const r = await db.query<{ n: number }>(
    `select count(distinct ev.actor_household_id)::int as n
       from app.exchange_events ev join app.exchanges e on e.id = ev.exchange_id
      where ev.action = 'report_no_show' and ev.occurred_at > $2
        and $1 = case when ev.actor_household_id = e.requester_household_id
                      then e.partner_household_id else e.requester_household_id end`,
    [reported, addDays(now, -NO_SHOW_WINDOW_DAYS)],
  );
  if (r.rows[0].n >= NO_SHOW_SUSPEND_COUNT) {
    await db.query(
      "update app.households set exchange_restricted_at = $2, updated_at = $2 where id = $1 and exchange_restricted_at is null",
      [reported, now],
    );
  }
}

// ---------------------------------------------------------------
// メッセージ（FR-060〜063、R-06）
// ---------------------------------------------------------------

/** 一度に返すメッセージの数（新しいものから） */
export const MESSAGES_PAGE = 200;

export async function listMessages(c: Ctx) {
  const v = viewerOf(c);
  const row = await loadRow(c, v, idParam(c));
  // 成立から終わるまで使える。終わったらメッセージは消えている
  if (row.status !== "established") throw errors.messagesUnavailable();
  const { rows } = await c.var.db.query<{ id: string; body: string; sender_household_id: string; sent_at: Date }>(
    `select * from (
       select id, body, sender_household_id, sent_at from app.messages where exchange_id = $1
        order by sent_at desc, id desc limit $2
     ) m order by sent_at, id`,
    [row.id, MESSAGES_PAGE],
  );
  return c.json({
    items: rows.map((m) => ({ id: m.id, body: m.body, mine: m.sender_household_id === v.householdId, sentAt: m.sent_at.toISOString() })),
  });
}

const messageSchema = z.object({
  body: z.string().trim().min(1, "メッセージを入れてください").max(MESSAGE_MAX_LENGTH, `${MESSAGE_MAX_LENGTH}文字までです`),
});

export async function sendMessage(c: Ctx) {
  const v = viewerOf(c);
  const id = idParam(c);
  const input = await readJson(c, messageSchema);
  // 使ってはいけない言葉と連絡先（SNS の ID・電話番号など）は送れない（D-058 ①）
  rejectBlockedWords({ body: input.body }, "parent", { contact: true });
  const { db, now } = c.var;
  const row = await loadRow(c, v, id);
  const recent = await db.query<{ n: number }>(
    "select count(*)::int as n from app.messages where sender_household_id = $1 and sent_at > $2",
    [v.householdId, new Date(now.getTime() - 60 * 60 * 1000)],
  );
  if (recent.rows[0].n >= MESSAGES_PER_HOUR) throw errors.rateLimited();
  const other = row.requester_household_id === v.householdId ? row.partner_household_id : row.requester_household_id;

  const msg = await inTransaction(db, async () => {
    // 交換が終わる処理と同時に来ても、終わった交換にメッセージが残らないよう、交換の行を共有ロックする
    const ex = await db.query("select 1 from app.exchanges where id = $1 and status = 'established' for share", [id]);
    if (ex.rowCount !== 1) throw errors.messagesUnavailable();
    const m = await db.query<{ id: string; sent_at: Date }>(
      "insert into app.messages (exchange_id, sender_household_id, body, sent_at) values ($1, $2, $3, $4) returning id, sent_at",
      [id, v.householdId, input.body, now],
    );
    // 新しいメッセージの通知は、1時間に1通までにまとめる（12 §7）
    const sentRecently = await db.query(
      `select 1 from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
        where g.household_id = $1 and o.template = 'new_message' and o.payload->>'exchangeId' = $2 and o.created_at > $3
        limit 1`,
      [other, id, new Date(now.getTime() - 60 * 60 * 1000)],
    );
    if (sentRecently.rowCount === 0) await notify(db, [other], "new_message", { exchangeId: id });
    return m.rows[0];
  });
  return c.json({ id: msg.id, body: input.body, mine: true, sentAt: msg.sent_at.toISOString() }, 201);
}

// ---------------------------------------------------------------
// ありがとう（D-059 ③）
// ---------------------------------------------------------------

const thanksSchema = z.object({
  stamp: z.enum(Object.keys(THANKS_STAMPS) as [ThanksStamp, ...ThanksStamp[]]),
  phrase: z.enum(Object.keys(THANKS_PHRASES) as [ThanksPhrase, ...ThanksPhrase[]]),
});

/**
 * 交換が終わったら、子供が相手の子供に「ありがとう」を送る。決まったことばとスタンプから選ぶだけ。
 * 1つの交換で、それぞれの側から1回だけ
 */
export async function sendThanks(c: Ctx) {
  const v = viewerOf(c);
  const id = idParam(c);
  const input = await readJson(c, thanksSchema);
  // 子供の画面からだけ。自分がかかわった交換でなければ 404（visibleWhere が子供で絞る）
  const r = await loadRow(c, v, id);
  if (r.status !== "completed") throw errors.thanksUnavailable();
  const mine = r.requester_household_id === v.householdId;
  try {
    await c.var.db.query(
      `insert into app.thanks (exchange_id, from_household_id, from_child_profile_id, to_child_profile_id, stamp, phrase, created_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, v.householdId, mine ? r.requester_child_id : r.partner_child_id, mine ? r.partner_child_id : r.requester_child_id, input.stamp, input.phrase, c.var.now],
    );
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw errors.thanksAlreadySent();
    throw e;
  }
  return c.body(null, 201);
}

/** 自分（子供）に届いた「ありがとう」。数は自分にだけ見せる（ほかの家庭には返さない） */
export async function listThanks(c: Ctx) {
  const { db, session } = c.var;
  const { rows } = await db.query<{ stamp: ThanksStamp; phrase: ThanksPhrase; nickname: string; avatar: string; created_at: Date; total: number }>(
    `select t.stamp, t.phrase, ch.nickname, ch.avatar, t.created_at, count(*) over ()::int as total
       from app.thanks t join app.child_profiles ch on ch.id = t.from_child_profile_id
      where t.to_child_profile_id = $1
      order by t.created_at desc
      limit 50`,
    [session.childId],
  );
  return c.json({
    total: rows[0]?.total ?? 0,
    items: rows.map((t) => ({ stamp: t.stamp, phrase: t.phrase, from: { nickname: t.nickname, avatar: t.avatar }, createdAt: t.created_at.toISOString() })),
  });
}
