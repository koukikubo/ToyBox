import { z } from "zod";
import { readJson, type Ctx } from "./context";
import { decodeCursor, limitSchema, page, readQuery } from "./listings";
import { isKnownTemplate, renderNotification } from "./notification-text";

/**
 * アプリの中の通知（D-051）。宛先の保護者だけが見られる。
 * 通知は30日で消す（定期実行）。
 */

const listSchema = z.object({ cursor: z.string().max(200).optional(), limit: limitSchema });

export async function listNotifications(c: Ctx) {
  const input = readQuery(c, listSchema);
  const cursor = decodeCursor(input.cursor);
  const { db, session } = c.var;
  const params: unknown[] = [session.guardianId, input.limit + 1];
  let after = "";
  if (cursor) {
    params.push(cursor.at, cursor.id);
    after = "and (created_at, id) < ($3::timestamptz, $4::uuid)";
  }
  const { rows } = await db.query<{
    id: string;
    template: string;
    payload: Record<string, string>;
    created_at: Date;
    read_at: Date | null;
    cursor_at: string;
  }>(
    `select id, template, payload, created_at, read_at, created_at::text as cursor_at
       from app.notification_outbox
      where guardian_id = $1 ${after}
      order by created_at desc, id desc
      limit $2`,
    params,
  );
  const p = page(rows, input.limit);
  return c.json({
    items: p.items.flatMap((r) =>
      // 知らない種類（古い版の通知など）は出さない
      isKnownTemplate(r.template)
        ? [{ id: r.id, ...renderNotification(r.template, r.payload), createdAt: r.created_at, read: r.read_at !== null }]
        : [],
    ),
    nextCursor: p.nextCursor,
    unreadCount: await unreadCount(c, session.guardianId),
  });
}

/** まだ読んでいない通知の数（ホームの印に使う） */
export async function unreadCount(c: Ctx, guardianId: string): Promise<number> {
  const { rows } = await c.var.db.query<{ n: number }>(
    "select count(*)::int as n from app.notification_outbox where guardian_id = $1 and read_at is null",
    [guardianId],
  );
  return rows[0].n;
}

const readSchema = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(50) }),
  z.object({ all: z.literal(true) }),
]);

/** 読んだことにする。指定した通知か、すべて。ほかの人の通知の ID は何もしない */
export async function markNotificationsRead(c: Ctx) {
  const input = await readJson(c, readSchema);
  const { db, session, now } = c.var;
  if ("ids" in input) {
    await db.query(
      "update app.notification_outbox set read_at = $3 where guardian_id = $1 and id = any($2::uuid[]) and read_at is null",
      [session.guardianId, input.ids, now],
    );
  } else {
    await db.query("update app.notification_outbox set read_at = $2 where guardian_id = $1 and read_at is null", [
      session.guardianId,
      now,
    ]);
  }
  return c.json({ unreadCount: await unreadCount(c, session.guardianId) });
}
