import {
  ageBand,
  IMAGE_MAX_BYTES,
  isEligibleAge,
  LISTING_DESCRIPTION_MAX,
  LISTING_IMAGES_MAX,
  LISTING_NAME_MAX,
  LISTING_NAME_READING_MAX,
  CATCHPHRASE_KEYS,
  type CatchphraseKey,
  type ToyCondition,
} from "@toy/shared";
import { limitByHousehold } from "./rate-limit";
import type { Context } from "hono";
import { z } from "zod";
import { readJson, type AppEnv, type Ctx } from "./context";
import { ApiError, errors } from "./errors";
import { invalidatePendingWith } from "./exchange-db";
import { inspectImage } from "./image-format";
import { getImage, putImage } from "./image-store";
import { notify } from "./notify";
import { availableUntilFor } from "./appeal";
import { nameReadingFor, rejectBlockedWords } from "./words";

export { IMAGE_MAX_BYTES, LISTING_IMAGES_MAX };
/** 一覧の件数（11 §3.4、D-041） */
export const PAGE_DEFAULT = 20;
export const PAGE_MAX = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONDITIONS = ["like_new", "good", "used"] as const;

// ---------------------------------------------------------------
// 共通
// ---------------------------------------------------------------

/**
 * 他の家庭から見てよい出品の条件（FR-030, 035、D-048）。$1 は自分の家庭の ID。
 * - 公開中で、自分の家庭のものではない
 * - 同じ地域の家庭のもの（受け渡しは会って行うため）
 * - 出品した家庭が利用中で、「来なかった」報告による一時停止中でもない（申請に応じられないため）
 */
export const VISIBLE_TO_OTHERS = `
      l.status = 'published'
  and l.household_id <> $1
  and h.region_id = (select region_id from app.households where id = $1)
  and h.status = 'active'
  and h.exchange_restricted_at is null`;

/** 送った写真を出品に使える時間（23時間）。使われなかった写真は定期実行が24時間で消す */
export const IMAGE_USABLE_MS = 23 * 60 * 60 * 1000;

export const COVER_KEY = `(select i.object_key from app.listing_images i where i.listing_id = l.id order by i.position limit 1)`;

export function imageUrl(c: Ctx, key: string | null) {
  // 写真は API が配る（GET /images/:key。D-051）。独自ドメインを持たないため、API と同じ場所にする
  return key ? `${new URL(c.req.url).origin}/images/${key}` : null;
}

export function idParam(c: Ctx, name = "id"): string {
  const id = c.req.param(name) ?? "";
  // 形の正しくない ID は、存在しないものと同じに扱う
  if (!UUID.test(id)) throw errors.notFound();
  return id;
}

/** DB が返す日時の表記（例：2026-12-19 06:30:12.123456+00）。これ以外は DB に渡さない */
const PG_TIMESTAMPTZ = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2}){0,2}$/;

/** カーソル（11 §3.4）：最後の行の作成日時（DB の表記のまま）と ID */
type Cursor = { at: string; id: string };

export function encodeCursor(at: string, id: string) {
  return btoa(JSON.stringify([at, id])).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(raw: string | undefined): Cursor | undefined {
  if (raw === undefined) return undefined;
  try {
    const json = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    const [at, id] = JSON.parse(json) as unknown[];
    if (typeof at === "string" && typeof id === "string" && UUID.test(id) && PG_TIMESTAMPTZ.test(at)) {
      return { at, id };
    }
  } catch {
    // 下で 400 にする
  }
  throw errors.invalid({ cursor: "続きの位置が正しくありません" });
}

export function readQuery<T>(c: Ctx, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "query"] = issue.message;
    throw errors.invalid(fields);
  }
  return parsed.data;
}

export const limitSchema = z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT);

/** 1件多く読み、続きがあるかを知る */
export function page<T extends { cursor_at: string; id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.cursor_at, last.id) : null };
}

async function isSwitchEnabled(c: Ctx, key: "listing") {
  const r = await c.var.db.query<{ is_enabled: boolean }>("select is_enabled from app.service_switches where key = $1", [key]);
  return r.rows[0]?.is_enabled ?? true;
}

async function categoryExists(c: Ctx, id: string) {
  const r = await c.var.db.query("select 1 from app.categories where id = $1", [id]);
  return r.rowCount === 1;
}

// ---------------------------------------------------------------
// カテゴリと禁止品（BR-11）
// ---------------------------------------------------------------

export async function listCategories(c: Ctx) {
  const { rows } = await c.var.db.query<{ id: string; name: string }>(
    "select id, name from app.categories order by sort_order, name",
  );
  return c.json({ items: rows });
}

export async function listProhibitedItems(c: Ctx) {
  const { rows } = await c.var.db.query<{ id: string; name: string; description: string }>(
    "select id, name, description from app.prohibited_items where is_active order by name",
  );
  return c.json({ items: rows });
}

// ---------------------------------------------------------------
// 探す（FR-030〜032, 035）
// ---------------------------------------------------------------

type CardRow = {
  id: string;
  name: string;
  name_reading: string;
  category_id: string;
  condition: string;
  catchphrase: CatchphraseKey | null;
  available_until: string | null;
  cover_key: string | null;
  created_at: Date;
  cursor_at: string;
};

function card(c: Ctx, r: CardRow) {
  return {
    id: r.id,
    name: r.name,
    nameReading: r.name_reading,
    // ひとこと（D-059）。言葉は画面が shared の CATCHPHRASES から出す
    catchphrase: r.catchphrase,
    availableUntil: r.available_until,
    categoryId: r.category_id,
    condition: r.condition,
    coverImageUrl: imageUrl(c, r.cover_key),
    createdAt: r.created_at.toISOString(),
  };
}

const searchSchema = z.object({
  q: z.string().trim().max(LISTING_NAME_MAX).optional(),
  categoryId: z.uuid().optional(),
  condition: z.enum(CONDITIONS).optional(),
  cursor: z.string().max(200).optional(),
  limit: limitSchema,
});

/** LIKE の特別な文字（% _ \）を、ふつうの文字として扱う */
function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export async function searchListings(c: Ctx) {
  const input = readQuery(c, searchSchema);
  const cursor = decodeCursor(input.cursor);
  const params: unknown[] = [c.var.session.householdId];
  const where = [VISIBLE_TO_OTHERS];
  const add = (sql: (n: string) => string, ...values: unknown[]) => {
    const ns = values.map((v) => {
      params.push(v);
      return `$${params.length}`;
    });
    where.push(sql(ns.join(",")));
    return ns;
  };
  if (input.q) add((n) => `l.name ilike ${n} escape '\\'`, likePattern(input.q));
  if (input.categoryId) add((n) => `l.category_id = ${n}`, input.categoryId);
  if (input.condition) add((n) => `l.condition = ${n}`, input.condition);
  if (cursor) {
    params.push(cursor.at, cursor.id);
    where.push(`(l.created_at, l.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(input.limit + 1);
  const { rows } = await c.var.db.query<CardRow>(
    `select l.id, l.name, l.name_reading, l.catchphrase, to_char(l.available_until, 'YYYY-MM-DD') as available_until, l.category_id, l.condition, l.created_at, l.created_at::text as cursor_at, ${COVER_KEY} as cover_key
       from app.listings l join app.households h on h.id = l.household_id
      where ${where.join(" and ")}
      order by l.created_at desc, l.id desc
      limit $${params.length}`,
    params,
  );
  const p = page(rows, input.limit);
  return c.json({ items: p.items.map((r) => card(c, r)), nextCursor: p.nextCursor });
}

// ---------------------------------------------------------------
// 出品の詳細（FR-030）
// ---------------------------------------------------------------

export async function getListing(c: Ctx) {
  const id = idParam(c);
  const me = c.var.session.householdId;
  const { rows } = await c.var.db.query<{
    id: string;
    household_id: string;
    name: string;
    name_reading: string;
    catchphrase: CatchphraseKey | null;
    available_until: string | null;
    category_id: string;
    category_name: string;
    condition: string;
    description: string;
    status: string;
    created_at: Date;
    published_at: Date | null;
    child_id: string;
    nickname: string;
    avatar: string;
    birth_month: string | null;
  }>(
    `select l.id, l.household_id, l.name, l.name_reading, l.catchphrase, to_char(l.available_until, 'YYYY-MM-DD') as available_until, l.category_id, cat.name as category_name, l.condition, l.description,
            l.status, l.created_at, l.published_at,
            ch.id as child_id, ch.nickname, ch.avatar, to_char(ch.birth_month, 'YYYY-MM') as birth_month
       from app.listings l
       join app.households h on h.id = l.household_id
       join app.categories cat on cat.id = l.category_id
       join app.child_profiles ch on ch.id = l.child_profile_id
      where l.id = $2 and (l.household_id = $1 or (${VISIBLE_TO_OTHERS}))`,
    [me, id],
  );
  const l = rows[0];
  // 見る権限のないものも 404（11 §3.3）
  if (!l) throw errors.notFound();
  const images = await c.var.db.query<{ object_key: string; width: number; height: number }>(
    "select object_key, width, height from app.listing_images where listing_id = $1 order by position",
    [id],
  );
  const isMine = l.household_id === me;
  // 子供の画面では、その子の「すき」に入っているかも返す（FR-033）
  const { session } = c.var;
  const favorite =
    !session.isParentMode && session.childId
      ? (await c.var.db.query("select 1 from app.favorites where child_profile_id = $1 and listing_id = $2", [session.childId, id]))
          .rowCount === 1
      : undefined;
  return c.json({
    id: l.id,
    name: l.name,
    nameReading: l.name_reading,
    catchphrase: l.catchphrase,
    availableUntil: l.available_until,
    category: { id: l.category_id, name: l.category_name },
    condition: l.condition,
    description: l.description,
    status: l.status,
    isMine,
    images: images.rows.map((i) => ({ url: imageUrl(c, i.object_key), width: i.width, height: i.height })),
    // 他の家庭には、ニックネーム・アバター・年齢帯だけ（NFR-PR-07、D-048）
    child: {
      ...(isMine && { id: l.child_id }),
      nickname: l.nickname,
      avatar: l.avatar,
      ageBand: ageBand(l.birth_month, c.var.now),
    },
    createdAt: l.created_at.toISOString(),
    publishedAt: l.published_at?.toISOString() ?? null,
    ...(favorite !== undefined && { isFavorite: favorite }),
  });
}

// ---------------------------------------------------------------
// 写真を送る（11 §7、FR-020, 023）
// ---------------------------------------------------------------

export async function uploadImage(c: Ctx) {
  const declared = Number(c.req.header("Content-Length") ?? "0");
  if (declared > IMAGE_MAX_BYTES) throw errors.invalid({ image: "1MB までの写真にしてください" });
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length === 0) throw errors.invalid({ image: "写真を送ってください" });
  if (bytes.length > IMAGE_MAX_BYTES) throw errors.invalid({ image: "1MB までの写真にしてください" });

  const info = inspectImage(bytes);
  if ("error" in info) {
    throw errors.invalid({
      image: info.error === "metadata" ? "位置情報などが残っています。写真を選び直してください" : "JPEG か WebP の写真にしてください",
    });
  }
  if (info.width > 4096 || info.height > 4096) throw errors.invalid({ image: "写真が大きすぎます" });

  const { db, session } = c.var;
  // 1家庭で1時間に30枚まで（11 §8、D-062）。出品に使った写真も数えるよう、回数の記録で数える
  await limitByHousehold(c, "image", session.householdId);
  const key = crypto.randomUUID();
  // 先に DB に記録する。置き場（KV）への保存に失敗したら記録を消す。
  // 記録だけが残っても、1日後の削除（定期実行）で片付く
  const { rows } = await db.query<{ id: string }>(
    `insert into app.image_uploads (household_id, object_key, content_type, byte_size, width, height)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [session.householdId, key, info.contentType, bytes.length, info.width, info.height],
  );
  try {
    await putImage(c.env.IMAGES, key, bytes, info.contentType);
  } catch {
    await db.query("delete from app.image_uploads where id = $1", [rows[0].id]);
    throw errors.unavailable();
  }
  return c.json({ imageId: rows[0].id, url: imageUrl(c, key), width: info.width, height: info.height }, 201);
}

// ---------------------------------------------------------------
// 出品を申請する（FR-020〜022、L-01）
// ---------------------------------------------------------------

const createSchema = z.object({
  imageIds: z
    .array(z.uuid())
    .min(1, "写真を1枚以上えらんでください")
    .max(LISTING_IMAGES_MAX, `写真は${LISTING_IMAGES_MAX}枚までです`)
    .refine((ids) => new Set(ids).size === ids.length, "同じ写真が入っています"),
  name: z.string().trim().min(1, "なまえを いれてください").max(LISTING_NAME_MAX, `なまえは ${LISTING_NAME_MAX}もじまでです`),
  // 名前に漢字を使ったときのよみがな（D-058 ②）
  nameReading: z.string().trim().max(LISTING_NAME_READING_MAX, `よみがなは ${LISTING_NAME_READING_MAX}もじまでです`).optional(),
  categoryId: z.uuid(),
  condition: z.enum(CONDITIONS),
  description: z.string().trim().max(LISTING_DESCRIPTION_MAX, `せつめいは ${LISTING_DESCRIPTION_MAX}もじまでです`).default(""),
  // ひとこと（D-059 ①）。決まった言葉から選ぶ。「まで！」のときは期限の日（YYYY-MM-DD）
  catchphrase: z.enum(CATCHPHRASE_KEYS).nullable().default(null),
  availableUntil: z.string().max(10).nullish(),
  // 写真に顔・名札・制服・住所が写っていない、禁止品ではない、などの確認（FR-021, 022）
  checklistConfirmed: z.literal(true, "確認の項目をすべて確かめてください"),
});

export async function createListing(c: Ctx) {
  const input = await readJson(c, createSchema);
  const { db, session, now } = c.var;
  const childId = session.childId as string;

  // 出品の受け付けを止めているとき（FR-085）
  if (!(await isSwitchEnabled(c, "listing"))) throw errors.listingPaused();
  // 中学生になったら新しい出品はできない（D-040、D-065）
  const child = await db.query<{ birth_month: string | null }>(
    "select to_char(birth_month, 'YYYY-MM') as birth_month from app.child_profiles where id = $1",
    [childId],
  );
  const birthMonth = child.rows[0]?.birth_month;
  if (!birthMonth || !isEligibleAge(birthMonth, now)) throw errors.childNotEligible();
  if (!(await categoryExists(c, input.categoryId))) throw errors.invalid({ categoryId: "カテゴリを選び直してください" });
  // 使ってはいけない言葉と、よみがな（D-058）
  const nameReading = nameReadingFor(input.name, input.nameReading, "child");
  rejectBlockedWords({ name: input.name, nameReading, description: input.description }, "child");
  const availableUntil = availableUntilFor(input.catchphrase, input.condition, input.availableUntil, now, "child");

  await db.query("begin");
  let listingId: string;
  try {
    // 自分の家庭が送った、まだ使っていない写真だけを使える。行をロックし、同じ写真の2回の申請を防ぐ。
    // 使っていない写真は1日で消す（定期実行。先に写真の置き場から消してから記録を消す）。消すのと重なって
    // 写真の中身がない出品ができないよう、送ってから23時間までの写真だけを使う（1時間のゆとり）
    const uploads = await db.query<{ id: string; object_key: string; width: number; height: number }>(
      `select id, object_key, width, height from app.image_uploads
        where id = any($1::uuid[]) and household_id = $2 and created_at > $3 for update`,
      [input.imageIds, session.householdId, new Date(now.getTime() - IMAGE_USABLE_MS)],
    );
    if (uploads.rowCount !== input.imageIds.length) {
      throw errors.invalid({ imageIds: "しゃしんを もういちど えらんでね" });
    }
    const listing = await db.query<{ id: string }>(
      `insert into app.listings (household_id, child_profile_id, category_id, name, name_reading, condition, description,
                                  catchphrase, available_until, created_at, updated_at)
       values ($1, $2, $3, $4, $8, $5, $6, $9, $10, $7, $7) returning id`,
      [session.householdId, childId, input.categoryId, input.name, input.condition, input.description, now, nameReading, input.catchphrase, availableUntil],
    );
    listingId = listing.rows[0].id;
    const byId = new Map(uploads.rows.map((u) => [u.id, u]));
    for (const [position, imageId] of input.imageIds.entries()) {
      const u = byId.get(imageId)!;
      await db.query(
        `insert into app.listing_images (listing_id, object_key, position, width, height) values ($1, $2, $3, $4, $5)`,
        [listingId, u.object_key, position, u.width, u.height],
      );
    }
    await db.query("delete from app.image_uploads where id = any($1::uuid[])", [input.imageIds]);
    // 保護者に「出品の確認をお願いします」と知らせる（12 §7）
    await notify(db, [session.householdId], "listing_requested", { listingId });
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  // 保護者が承認するまで公開しない（BR-10）
  return c.json({ id: listingId, status: "pending_approval" }, 201);
}

// ---------------------------------------------------------------
// 自分の家庭の出品
// ---------------------------------------------------------------

const myListSchema = z.object({ cursor: z.string().max(200).optional(), limit: limitSchema });

const LISTING_STATUSES = ["pending_approval", "published", "reserved", "hidden", "exchanged", "rejected", "withdrawn"] as const;

/** 子供と状態で絞れる（家庭の出品が多くても、必要なものだけを1ページで受け取るため） */
const myListingsSchema = myListSchema.extend({
  childId: z.uuid().optional(),
  status: z
    .string()
    .max(200)
    .transform((v) => v.split(","))
    .pipe(z.array(z.enum(LISTING_STATUSES)).min(1))
    .optional(),
});

export async function listMyListings(c: Ctx) {
  const input = readQuery(c, myListingsSchema);
  const cursor = decodeCursor(input.cursor);
  const params: unknown[] = [c.var.session.householdId, input.limit + 1];
  let after = "";
  if (input.childId) {
    params.push(input.childId);
    after += ` and l.child_profile_id = $${params.length}`;
  }
  if (input.status) {
    params.push(input.status);
    after += ` and l.status = any($${params.length}::text[])`;
  }
  if (cursor) {
    params.push(cursor.at, cursor.id);
    after += ` and (l.created_at, l.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
  }
  const { rows } = await c.var.db.query<
    CardRow & { status: string; published_at: Date | null; child_id: string; nickname: string; favorite_count: number; request_count: number }
  >(
    `select l.id, l.name, l.name_reading, l.catchphrase, to_char(l.available_until, 'YYYY-MM-DD') as available_until, l.category_id, l.condition, l.status, l.published_at, l.created_at, l.created_at::text as cursor_at,
            ${COVER_KEY} as cover_key, ch.id as child_id, ch.nickname,
            -- 「すき」と「こうかんしたい」の数（D-059 ②）。自分の家庭の出品だけに返す
            (select count(*)::int from app.favorites f where f.listing_id = l.id) as favorite_count,
            (select count(*)::int from app.exchange_items i where i.listing_id = l.id and i.side = 'get') as request_count
       from app.listings l join app.child_profiles ch on ch.id = l.child_profile_id
      where l.household_id = $1${after}
      order by l.created_at desc, l.id desc
      limit $2`,
    params,
  );
  const p = page(rows, input.limit);
  return c.json({
    items: p.items.map((r) => ({
      ...card(c, r),
      status: r.status,
      publishedAt: r.published_at?.toISOString() ?? null,
      favoriteCount: r.favorite_count,
      requestCount: r.request_count,
      child: { id: r.child_id, nickname: r.nickname },
    })),
    nextCursor: p.nextCursor,
  });
}

// ---------------------------------------------------------------
// 保護者の操作（FR-024, 025、L-02, L-03、BR-13）
// ---------------------------------------------------------------

/**
 * 状態の条件つき更新。今の状態が from のどれかのときだけ to にする（10 §5、同時の操作は先の1つだけ）。
 * 変えられなかったときは、理由に合ったエラーを返す。
 */
async function transition(c: Ctx, id: string, from: string[], to: "published" | "rejected" | "withdrawn") {
  const { db, session, now } = c.var;
  const r = await db.query(
    `update app.listings
        set status = $4::text,
            published_at = case when $4::text = 'published' then $5::timestamptz else published_at end,
            ended_at = case when $4::text in ('rejected', 'withdrawn') then $5::timestamptz else ended_at end,
            updated_at = $5::timestamptz
      where id = $1 and household_id = $2 and status = any($3::text[])`,
    [id, session.householdId, from, to, now],
  );
  if (r.rowCount === 1) return;
  throw await whyNotChanged(c, id);
}

async function whyNotChanged(c: Ctx, id: string): Promise<ApiError> {
  const cur = await c.var.db.query<{ status: string }>(
    "select status from app.listings where id = $1 and household_id = $2",
    [id, c.var.session.householdId],
  );
  const status = cur.rows[0]?.status;
  if (!status) return errors.notFound();
  // 交換が成立して確保中のおもちゃは、編集・取り下げできない（BR-13）
  if (status === "reserved") return errors.listingReserved();
  return errors.listingStateConflict();
}

export async function approveListing(c: Ctx) {
  await transition(c, idParam(c), ["pending_approval"], "published");
  return c.body(null, 204);
}

export async function rejectListing(c: Ctx) {
  // 却下の理由の伝え方は未決定（Q-020）。いまは理由を受け取らない
  await transition(c, idParam(c), ["pending_approval"], "rejected");
  return c.body(null, 204);
}

export async function withdrawListing(c: Ctx) {
  const id = idParam(c);
  const { db, now } = c.var;
  await db.query("begin");
  try {
    await transition(c, id, ["pending_approval", "published"], "withdrawn");
    // このおもちゃを含む、成立前の交換の申請は、すぐに終わらせる（D-049）。
    // 出品の行は上の更新でロック済み（ロックの順番は「出品 → 交換」）
    await invalidatePendingWith(db, [id], "listing_withdrawn", now);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  return c.body(null, 204);
}

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(LISTING_NAME_MAX),
    // よみがなは名前と一緒に送る（名前に漢字があるかで決まるため。D-058 ②）
    nameReading: z.string().trim().max(LISTING_NAME_READING_MAX),
    categoryId: z.uuid(),
    condition: z.enum(CONDITIONS),
    description: z.string().trim().max(LISTING_DESCRIPTION_MAX),
    // ひとことを変える（D-059）。null で消す。状態と合うかは、直した後の状態で確かめる
    catchphrase: z.enum(CATCHPHRASE_KEYS).nullable(),
    availableUntil: z.string().max(10).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "直す項目を入れてください")
  .refine((v) => v.nameReading === undefined || v.name !== undefined, { message: "よみがなは名前と一緒に送ってください", path: ["nameReading"] });

/** 公開中の出品を直す（FR-025）。写真は直せない（申請し直す） */
export async function updateListing(c: Ctx) {
  const id = idParam(c);
  const input = await readJson(c, patchSchema);
  if (input.categoryId && !(await categoryExists(c, input.categoryId))) {
    throw errors.invalid({ categoryId: "カテゴリを選び直してください" });
  }
  // 使ってはいけない言葉と、よみがな（D-058）
  const nameReading = input.name !== undefined ? nameReadingFor(input.name, input.nameReading, "parent") : undefined;
  rejectBlockedWords({ name: input.name, nameReading, description: input.description }, "parent");
  const { db, session, now } = c.var;
  // ひとことか状態を変えるときは、直した後の組み合わせを確かめる（D-059）。
  // 同時に直されても組み合わせが崩れないよう、今の値が読んだときのままのときだけ更新する
  let phrase: {
    key: CatchphraseKey | null;
    until: string | null;
    was: { condition: string; catchphrase: string | null; availableUntil: string | null };
  } | null = null;
  if (input.catchphrase !== undefined || input.condition !== undefined || input.availableUntil !== undefined) {
    const cur = await db.query<{ condition: ToyCondition; catchphrase: CatchphraseKey | null; available_until: string | null }>(
      "select condition, catchphrase, to_char(available_until, 'YYYY-MM-DD') as available_until from app.listings where id = $1 and household_id = $2",
      [id, session.householdId],
    );
    const row = cur.rows[0];
    if (!row) throw errors.notFound();
    const key = input.catchphrase !== undefined ? input.catchphrase : row.catchphrase;
    const until = input.availableUntil !== undefined ? input.availableUntil : row.available_until;
    // 期限の日を変えていなければ、選んだときの範囲で確かめ直さない（日がたつと範囲から外れるため）
    const keepDate = key === "until" && row.catchphrase === "until" && until === row.available_until;
    const checked = availableUntilFor(key, input.condition ?? row.condition, until, now, "parent", { dateUnchanged: keepDate });
    phrase = { key, until: checked, was: { condition: row.condition, catchphrase: row.catchphrase, availableUntil: row.available_until } };
  }
  const r = await db.query(
    `update app.listings
        set name = coalesce($3, name), name_reading = coalesce($8, name_reading), category_id = coalesce($4, category_id),
            condition = coalesce($5, condition), description = coalesce($6, description), updated_at = $7,
            catchphrase = case when $9::boolean then $10::text else catchphrase end,
            available_until = case when $9::boolean then $11::date else available_until end
      where id = $1 and household_id = $2 and status = 'published'
        and (not $9::boolean or (condition = $12 and catchphrase is not distinct from $13
                                 and available_until is not distinct from $14::date))`,
    [
      id,
      session.householdId,
      input.name ?? null,
      input.categoryId ?? null,
      input.condition ?? null,
      input.description ?? null,
      now,
      nameReading ?? null,
      phrase !== null,
      phrase?.key ?? null,
      phrase?.until ?? null,
      phrase?.was.condition ?? null,
      phrase?.was.catchphrase ?? null,
      phrase?.was.availableUntil ?? null,
    ],
  );
  if (r.rowCount !== 1) throw await whyNotChanged(c, id);
  return c.body(null, 204);
}

// ---------------------------------------------------------------
// お気に入り（FR-033）
// ---------------------------------------------------------------

export async function listFavorites(c: Ctx) {
  const input = readQuery(c, myListSchema);
  const cursor = decodeCursor(input.cursor);
  const { session } = c.var;
  const params: unknown[] = [session.householdId, session.childId, input.limit + 1];
  let after = "";
  if (cursor) {
    params.push(cursor.at, cursor.id);
    after = "and (f.created_at, l.id) < ($4::timestamptz, $5::uuid)";
  }
  // いまは見られない出品（取り下げ、確保中など）は出さない。お気に入りの記録は残す
  const { rows } = await c.var.db.query<CardRow>(
    `select l.id, l.name, l.name_reading, l.catchphrase, to_char(l.available_until, 'YYYY-MM-DD') as available_until, l.category_id, l.condition, l.created_at, f.created_at::text as cursor_at, ${COVER_KEY} as cover_key
       from app.favorites f
       join app.listings l on l.id = f.listing_id
       join app.households h on h.id = l.household_id
      where f.child_profile_id = $2 and ${VISIBLE_TO_OTHERS} ${after}
      order by f.created_at desc, l.id desc
      limit $3`,
    params,
  );
  const p = page(rows, input.limit);
  return c.json({ items: p.items.map((r) => card(c, r)), nextCursor: p.nextCursor });
}

export async function addFavorite(c: Ctx) {
  const listingId = idParam(c, "listingId");
  const { db, session, now } = c.var;
  const r = await db.query(
    `insert into app.favorites (child_profile_id, listing_id, created_at)
     select $2::uuid, l.id, $4::timestamptz from app.listings l join app.households h on h.id = l.household_id
      where l.id = $3 and ${VISIBLE_TO_OTHERS}
     on conflict do nothing
     returning 1`,
    [session.householdId, session.childId, listingId, now],
  );
  if (r.rowCount === 0) {
    // すでにお気に入りなら成功と同じ。見られない出品なら 404
    const exists = await db.query("select 1 from app.favorites where child_profile_id = $1 and listing_id = $2", [
      session.childId,
      listingId,
    ]);
    if (exists.rowCount !== 1) throw errors.notFound();
  }
  return c.body(null, 204);
}

export async function removeFavorite(c: Ctx) {
  const listingId = idParam(c, "listingId");
  await c.var.db.query("delete from app.favorites where child_profile_id = $1 and listing_id = $2", [
    c.var.session.childId,
    listingId,
  ]);
  return c.body(null, 204);
}

/**
 * 写真を配る（D-051、D-067）。置き場（KV）には公開の URL がないため、API から返す。
 * キーは推測できない UUID。一度保存した写真は変わらないので、長く保存してもらう。
 * DB にはつながない（1回の処理を軽くする）。
 */
export async function serveImage(c: Context<AppEnv>) {
  const key = c.req.param("key") ?? "";
  if (!UUID.test(key)) throw errors.notFound();
  const image = await getImage(c.env.IMAGES, key);
  if (!image) throw errors.notFound();
  // 同じキーの中身は変わらないので、キーをそのまま ETag にする
  const etag = `"${key}"`;
  const headers = new Headers({
    "Content-Type": image.contentType,
    ETag: etag,
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  // 条件つきの要求で、変わっていないとき（途中で W/ が付くことがあるので、含むかどうかで比べる）
  if (c.req.header("If-None-Match")?.includes(etag)) {
    await image.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(image.body, { headers });
}
