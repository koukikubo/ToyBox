import type pg from "pg";
import type { Ctx } from "./context";
import { errors } from "./errors";

/**
 * 回数の制限（11 §8、NFR-SE-06、D-062）。
 * - ログインしていない操作（登録・復旧）：接続元ごとに DB で数える（1時間の窓は Workers の機能では数えられないため）
 * - 写真の送信：家庭ごとに、同じ表で数える（listings.ts）
 * - それ以外：ログインした利用者ごとに、Workers の Rate Limiting の機能で数える（app.ts。おおよその数）
 */
export const LIMITS = {
  /** 登録：1つの接続元から1時間に5回（11 §8） */
  signup: { max: 5, windowMs: 60 * 60 * 1000 },
  /** 復旧：1つの接続元から1時間に10回（D-062） */
  recovery: { max: 10, windowMs: 60 * 60 * 1000 },
  /** 写真の送信：1家庭で1時間に30枚（11 §8） */
  image: { max: 30, windowMs: 60 * 60 * 1000 },
} as const;

export type Bucket = keyof typeof LIMITS;

/**
 * 接続元を数える。上限に達していれば 429。数えた記録は、処理が失敗しても残す（失敗を繰り返す試しも数えるため）。
 * 呼ぶのは、処理のトランザクションを始める前。同じ接続元の同時の要求は、ロックで1つずつ数える
 */
export async function limitByClient(c: Ctx, bucket: "signup" | "recovery"): Promise<void> {
  await limitByKey(c, bucket, await clientKey(c));
}

/** 家庭ごとに数える（写真の送信）。数え方は limitByClient と同じ */
export async function limitByHousehold(c: Ctx, bucket: "image", householdId: string): Promise<void> {
  await limitByKey(c, bucket, householdId);
}

async function limitByKey(c: Ctx, bucket: Bucket, key: string): Promise<void> {
  const { db, now } = c.var;
  const { max, windowMs } = LIMITS[bucket];
  await db.query("begin");
  try {
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [`${bucket}:${key}`]);
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int as n from app.rate_events where bucket = $1 and key_hash = $2 and occurred_at > $3",
      [bucket, key, new Date(now.getTime() - windowMs)],
    );
    if (rows[0].n >= max) throw errors.rateLimited();
    await db.query("insert into app.rate_events (bucket, key_hash, occurred_at) values ($1, $2, $3)", [bucket, key, now]);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

/** 接続元の IP アドレス（Cloudflare が付ける）を、秘密の値で混ぜたハッシュにする。IP アドレスそのものは残さない */
async function clientKey(c: Ctx): Promise<string> {
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(c.env.PARENT_MODE_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`rate:${ip}`)));
  return Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 1日たった記録を消す（定期実行。jobs.ts） */
export async function deleteOldRateEvents(db: pg.ClientBase, now: Date): Promise<number> {
  const r = await db.query("delete from app.rate_events where occurred_at < $1", [new Date(now.getTime() - 24 * 60 * 60 * 1000)]);
  return r.rowCount ?? 0;
}
