import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { renderEmail, isKnownTemplate, type EmailResult, type EmailSender } from "./email";
import type { Env } from "./env";
import { invalidatePendingWith, lockListingsOf, releaseExchange } from "./exchange-db";
import { notify } from "./notify";
import { createResendSender } from "./resend";

/**
 * 定期実行（11 §5.6、ADR-05、10 §5.4, §8.1）。
 * Workers の Cron Triggers から呼ぶ。無料プランは1回の CPU 時間が短い（10ms）ため、
 * 1回に少しずつ処理し、残りは次の回に回す。どの処理も、2回実行しても結果が変わらない作りにする。
 */

/** Cron の式と処理の対応（wrangler.jsonc の triggers.crons と同じ値にする） */
export const CRONS = {
  notifications: "*/5 * * * *",
  deadlines: "*/15 * * * *",
  // 毎日 3:17（日本時間）。0分ちょうどは混みやすいため外す
  daily: "17 18 * * *",
} as const;

/** 1回に処理する件数 */
export const JOB_BATCH = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

/** 送り直すまでの間隔（5分、10分、20分…最大12時間）と、あきらめるまでの回数 */
export const EMAIL_MAX_ATTEMPTS = 10;
export function retryDelayMs(attempts: number) {
  return Math.min(5 * MINUTE_MS * 2 ** attempts, 12 * 60 * MINUTE_MS);
}

/** 送信サービスの1日の上限が戻る時刻（次の UTC の0時。少し余裕を持たせる） */
export function nextQuotaReset(now: Date) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5));
  return d;
}

/** 送信を引き受けてから、送れたかどうかを書くまでの猶予。これを過ぎたら、次の回で送り直す */
const EMAIL_LEASE_MS = 10 * MINUTE_MS;

export type JobDeps = {
  /** メールの送信（Resend）。API キーがないときは null（送らずに待たせる） */
  email: EmailSender | null;
  /** Supabase Auth の利用者を消す */
  deleteAuthUser: (id: string) => Promise<"deleted" | "not_found" | "error">;
  images: R2Bucket;
  appOrigin: string;
};

async function inTransaction<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T> {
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

// ---------------------------------------------------------------
// 期限（15分ごと。E-14、09 §2.4、10 §5.4）
// ---------------------------------------------------------------

type DeadlineRow = {
  status: string;
  step_deadline_at: Date | null;
  requester_household_id: string;
  partner_household_id: string;
  receipts: number;
  open_reports: number;
};

/**
 * 期限を過ぎた交換を終わらせる。
 * - 成立前：期限切れ
 * - 成立後、受け取りの確認がない：期限切れ（確保を解除し、メッセージを消す）
 * - 成立後、片方が確認済み：自動で完了。ただし、その交換への対応中の通報があれば完了にしない（09 §2.4）
 */
export async function runDeadlines(db: pg.ClientBase, now: Date, limit = JOB_BATCH) {
  const { rows } = await db.query<{ id: string }>(
    `select e.id from app.exchanges e
      where e.step_deadline_at <= $1
        and not (e.status = 'established'
                 and exists (select 1 from app.exchange_receipts r where r.exchange_id = e.id)
                 and exists (select 1 from app.reports rp where rp.target_exchange_id = e.id and rp.status <> 'resolved'))
      order by e.step_deadline_at
      limit $2`,
    [now, limit],
  );
  const result = { expired: 0, autoCompleted: 0 };
  for (const { id } of rows) {
    try {
      const r = await inTransaction(db, () => endByDeadline(db, id, now));
      if (r) result[r] += 1;
    } catch (e) {
      // 1件の失敗で、残りを止めない。次の回でもう一度試す
      console.error("job_deadline_failed", e instanceof Error ? e.name : typeof e);
    }
  }
  return result;
}

async function endByDeadline(db: pg.ClientBase, id: string, now: Date): Promise<"expired" | "autoCompleted" | null> {
  // ロックの順番は「出品 → 交換」（10 §5.3）。利用者の操作と同時でも、片方だけが成功する
  await lockListingsOf(db, id);
  const { rows } = await db.query<DeadlineRow>(
    `select e.status, e.step_deadline_at, e.requester_household_id, e.partner_household_id,
            (select count(*)::int from app.exchange_receipts r where r.exchange_id = e.id) as receipts,
            (select count(*)::int from app.reports rp where rp.target_exchange_id = e.id and rp.status <> 'resolved') as open_reports
       from app.exchanges e where e.id = $1 for update`,
    [id],
  );
  const e = rows[0];
  // 利用者の操作で先に進んだ・終わった
  if (!e || !e.step_deadline_at || e.step_deadline_at > now) return null;
  const both = [e.requester_household_id, e.partner_household_id];

  if (e.status === "established" && e.receipts > 0) {
    if (e.open_reports > 0) return null;
    await end(db, id, e.status, "completed", "auto_completed", now);
    await releaseExchange(db, id, true, now);
    await event(db, id, "auto_completed", e.status, "completed", now);
    await notify(db, both, "exchange_completed", { exchangeId: id });
    return "autoCompleted";
  }

  await end(db, id, e.status, "expired", "expired", now);
  if (e.status === "established") await releaseExchange(db, id, false, now);
  await event(db, id, "expired", e.status, "expired", now);
  // 相手に届く前（申請した側の保護者の確認待ち）なら、申請した家庭だけに知らせる
  const to = e.status === "pending_own_parent" ? [e.requester_household_id] : both;
  await notify(db, to, "exchange_ended", { exchangeId: id, reason: "expired" });
  return "expired";
}

async function end(db: pg.ClientBase, id: string, from: string, to: string, reason: string, now: Date) {
  const u = await db.query(
    `update app.exchanges set status = $3, end_reason = $4, ended_at = $5, step_deadline_at = null, updated_at = $5
      where id = $1 and status = $2`,
    [id, from, to, reason, now],
  );
  if (u.rowCount !== 1) throw new Error("deadline_state_changed");
}

async function event(db: pg.ClientBase, id: string, action: string, from: string, to: string, now: Date) {
  await db.query(
    `insert into app.exchange_events (exchange_id, action, from_status, to_status, actor_type, occurred_at)
     values ($1, $2, $3, $4, 'system', $5)`,
    [id, action, from, to, now],
  );
}

/**
 * 期限の1日前の通知（12 §7）。次に操作する家庭に知らせる。
 * 同じ期限には1回だけ（期限が変われば、もう一度知らせる）。
 */
export async function notifyDeadlinesSoon(db: pg.ClientBase, now: Date, limit = JOB_BATCH) {
  const { rows } = await db.query<{
    id: string;
    status: string;
    deadline: string;
    requester_household_id: string;
    partner_household_id: string;
    receipts: string[] | null;
  }>(
    `select e.id, e.status, e.step_deadline_at::text as deadline, e.requester_household_id, e.partner_household_id,
            (select array_agg(r.household_id) from app.exchange_receipts r where r.exchange_id = e.id) as receipts
       from app.exchanges e
      where e.step_deadline_at > $1 and e.step_deadline_at <= $2
        and not exists (
          select 1 from app.notification_outbox o
           where o.template = 'exchange_deadline_soon'
             and o.payload->>'exchangeId' = e.id::text and o.payload->>'deadline' = e.step_deadline_at::text)
      order by e.step_deadline_at
      limit $3`,
    [now, new Date(now.getTime() + DAY_MS), limit],
  );
  for (const e of rows) {
    const to =
      e.status === "pending_own_parent"
        ? [e.requester_household_id]
        : e.status === "established"
          ? [e.requester_household_id, e.partner_household_id].filter((h) => !(e.receipts ?? []).includes(h))
          : [e.partner_household_id];
    await notify(db, to, "exchange_deadline_soon", { exchangeId: e.id, deadline: e.deadline });
  }
  return rows.length;
}

// ---------------------------------------------------------------
// 通知メールの送信（5分ごと。T-06）
// ---------------------------------------------------------------

/**
 * 送信待ちのメールを送る。先に「引き受けた」印（次の送信の時刻を10分後に）を付けてから送るので、
 * 同時に2つ動いても、同じメールを2回送らない。送れなかったものは、間隔を空けて送り直す。
 */
export async function runNotifications(db: pg.ClientBase, deps: JobDeps, now: Date, limit = JOB_BATCH) {
  const result = { sent: 0, retry: 0, failed: 0, waiting: 0 };
  // 送信サービスの設定がないとき（手元・検証環境の準備前）は、送らずに待たせる（記録は残る）
  if (!deps.email) return result;

  const { rows } = await db.query<{ id: string; template: string; payload: Record<string, string>; attempts: number; email: string | null }>(
    `with claimed as (
       update app.notification_outbox o set next_attempt_at = $2
        where o.id in (select id from app.notification_outbox
                        where status = 'pending' and next_attempt_at <= $1
                        order by next_attempt_at limit $3
                        for update skip locked)
       returning o.id, o.guardian_id, o.template, o.payload, o.attempts
     )
     select c.id, c.template, c.payload, c.attempts, g.email
       from claimed c join app.guardians g on g.id = c.guardian_id`,
    [now, new Date(now.getTime() + EMAIL_LEASE_MS), limit],
  );

  for (const [i, n] of rows.entries()) {
    // 退会後に宛先を消した、知らない種類：送れないので終わりにする
    if (!n.email || !isKnownTemplate(n.template)) {
      await mark(db, n.id, "failed", now);
      result.failed += 1;
      continue;
    }
    let outcome: EmailResult;
    try {
      outcome = await deps.email.send(renderEmail(n.template, n.payload, n.email, deps.appOrigin), n.id);
    } catch {
      outcome = "retry";
    }
    if (outcome === "quota") {
      // 上限は UTC の0時に戻る。この回の残りも送れないので、まとめてその時刻まで待たせる（回数には数えない）
      const waiting = rows.slice(i).map((r) => r.id);
      await db.query("update app.notification_outbox set next_attempt_at = $2 where id = any($1::uuid[])", [
        waiting,
        nextQuotaReset(now),
      ]);
      result.waiting += waiting.length;
      break;
    }
    if (outcome === "sent") {
      await mark(db, n.id, "sent", now);
      result.sent += 1;
    } else if (outcome === "rejected" || n.attempts + 1 >= EMAIL_MAX_ATTEMPTS) {
      await mark(db, n.id, "failed", now, n.attempts + 1);
      result.failed += 1;
    } else {
      await db.query("update app.notification_outbox set attempts = $2, next_attempt_at = $3 where id = $1", [
        n.id,
        n.attempts + 1,
        new Date(now.getTime() + retryDelayMs(n.attempts)),
      ]);
      result.retry += 1;
    }
  }
  return result;
}

async function mark(db: pg.ClientBase, id: string, status: "sent" | "failed", now: Date, attempts?: number) {
  await db.query(
    `update app.notification_outbox
        set status = $2::text, sent_at = case when $2::text = 'sent' then $3::timestamptz else null end,
            attempts = coalesce($4, attempts)
      where id = $1`,
    [id, status, now, attempts ?? null],
  );
}

// ---------------------------------------------------------------
// 1日1回（10 §8.1、08 §5、D-047、11 §7）
// ---------------------------------------------------------------

export const ANONYMIZED_HOUSEHOLD = "退会した家庭";
export const ANONYMIZED_CHILD = "退会したユーザー";

/** それぞれを別に動かし、1つが失敗しても他は進める */
export async function runDaily(db: pg.ClientBase, deps: JobDeps, now: Date) {
  const tasks = {
    signups: () => cleanSignups(db, deps, now),
    unusedImages: () => deleteUnusedImages(db, deps, now),
    anonymized: () => anonymizeWithdrawn(db, deps, now),
    childrenTurned12: () => notifyChildrenTurned12(db, now),
    oldNotifications: () => deleteCount(db, "delete from app.notification_outbox where status <> 'pending' and coalesce(sent_at, created_at) < $1", [ago(now, 30 * DAY_MS)]),
    oldEvidence: () =>
      deleteCount(
        db,
        `delete from app.report_message_evidence
          where report_id in (select id from app.reports where status = 'resolved' and resolved_at < $1)`,
        [ago(now, 30 * DAY_MS)],
      ),
    // 1年未満は DB のトリガーが消させない（D-031）
    oldAuditEvents: () => deleteCount(db, "delete from app.audit_events where occurred_at < $1", [ago(now, 366 * DAY_MS)]),
  };
  const result: Record<string, number | "error"> = {};
  for (const [name, task] of Object.entries(tasks)) {
    try {
      result[name] = await task();
    } catch (e) {
      console.error("job_daily_failed", name, e instanceof Error ? e.name : typeof e);
      result[name] = "error";
    }
  }
  return result;
}

async function deleteCount(db: pg.ClientBase, sql: string, params: unknown[]) {
  return (await db.query(sql, params)).rowCount ?? 0;
}

/**
 * 登録の途中の状態を消す（D-047）。
 * 終わったものは行だけを消す。期限の切れたものは、招待のメールで作られた Supabase Auth の利用者も消す。
 */
async function cleanSignups(db: pg.ClientBase, deps: JobDeps, now: Date) {
  let n = await deleteCount(db, "delete from app.signups where completed_at is not null", []);
  const { rows } = await db.query<{ id: string; auth_user_id: string | null }>(
    "select id, auth_user_id from app.signups where completed_at is null and expires_at <= $1 order by expires_at limit $2",
    [now, JOB_BATCH],
  );
  for (const s of rows) {
    if (s.auth_user_id) {
      const r = await deps.deleteAuthUser(s.auth_user_id);
      // 消せなかったら行を残し、次の日にもう一度試す
      if (r === "error") continue;
    }
    n += await deleteCount(db, "delete from app.signups where id = $1 and completed_at is null", [s.id]);
  }
  return n;
}

/** 送ったが出品に使われなかった写真を、1日後に消す（11 §7、D-048） */
async function deleteUnusedImages(db: pg.ClientBase, deps: JobDeps, now: Date) {
  const { rows } = await db.query<{ id: string; object_key: string }>(
    "select id, object_key from app.image_uploads where created_at < $1 order by created_at limit $2",
    [ago(now, DAY_MS), JOB_BATCH * 5],
  );
  if (rows.length === 0) return 0;
  // 先に R2 から消す。R2 で失敗したら記録を残し、次の日にもう一度試す
  await deps.images.delete(rows.map((r) => r.object_key));
  return deleteCount(db, "delete from app.image_uploads where id = any($1::uuid[])", [rows.map((r) => r.id)]);
}

/**
 * 退会から30日たった家庭の、個人を特定できる項目を消す（08 §5、NFR-PR-02）。
 * 交換の履歴は相手の家庭にも関係するため、行は残す。
 */
async function anonymizeWithdrawn(db: pg.ClientBase, deps: JobDeps, now: Date) {
  const { rows } = await db.query<{ id: string }>(
    `select id from app.households
      where status = 'withdrawn' and withdrawn_at < $1 and display_name <> $2
      order by withdrawn_at limit 5`,
    [ago(now, 30 * DAY_MS), ANONYMIZED_HOUSEHOLD],
  );
  let n = 0;
  for (const { id } of rows) {
    // Supabase Auth の利用者（メールアドレスを持っている）を先に消す。失敗したら次の日に回す
    const g = await db.query<{ auth_user_id: string | null }>("select auth_user_id from app.guardians where household_id = $1", [id]);
    const results = await Promise.all(g.rows.filter((r) => r.auth_user_id).map((r) => deps.deleteAuthUser(r.auth_user_id!)));
    if (results.includes("error")) continue;

    const keys = await inTransaction(db, async () => {
      const listings = await db.query<{ id: string }>(
        `select id from app.listings where household_id = $1 and status in ('pending_approval', 'published')
          order by id for update`,
        [id],
      );
      const ids = listings.rows.map((r) => r.id);
      await db.query("update app.listings set status = 'withdrawn', ended_at = $2, updated_at = $2 where id = any($1::uuid[])", [ids, now]);
      if (ids.length > 0) await invalidatePendingWith(db, ids, "listing_withdrawn", now);
      const images = await db.query<{ object_key: string }>(
        "delete from app.listing_images where listing_id = any($1::uuid[]) returning object_key",
        [ids],
      );
      const uploads = await db.query<{ object_key: string }>(
        "delete from app.image_uploads where household_id = $1 returning object_key",
        [id],
      );
      await db.query(
        "delete from app.favorites where child_profile_id in (select id from app.child_profiles where household_id = $1)",
        [id],
      );
      await db.query(
        "update app.child_profiles set nickname = $2, birth_month = null, updated_at = $3 where household_id = $1",
        [id, ANONYMIZED_CHILD, now],
      );
      await db.query(
        `update app.guardians
            set email = null, email_verified_at = null, auth_user_id = null, pin_hash = null,
                parent_mode_session_id = null, parent_mode_expires_at = null, updated_at = $2
          where household_id = $1`,
        [id, now],
      );
      await db.query("update app.households set display_name = $2, updated_at = $3 where id = $1", [id, ANONYMIZED_HOUSEHOLD, now]);
      return [...images.rows, ...uploads.rows].map((r) => r.object_key);
    });
    // 写真は DB を確定してから消す。失敗しても、記録はもう消えているので、ログに残す
    try {
      if (keys.length > 0) await deps.images.delete(keys);
    } catch (e) {
      console.error("job_anonymize_image_delete_failed", e instanceof Error ? e.name : typeof e);
    }
    n += 1;
  }
  return n;
}

/**
 * 子供が12歳になった月に、保護者に知らせる（09 R-02、12 §7）。
 * 月の初めの7日の間に1回だけ送る（日本時間で数える）。
 */
async function notifyChildrenTurned12(db: pg.ClientBase, now: Date) {
  const { rows } = await db.query<{ id: string; household_id: string }>(
    `select c.id, c.household_id from app.child_profiles c join app.households h on h.id = c.household_id
      where c.status = 'active' and h.status = 'active' and c.birth_month is not null
        and c.birth_month + interval '12 years' = date_trunc('month', ($1::timestamptz at time zone 'Asia/Tokyo'))::date
        and extract(day from ($1::timestamptz at time zone 'Asia/Tokyo')) <= 7
        and not exists (select 1 from app.notification_outbox o
                         where o.template = 'child_turned_12' and o.payload->>'childId' = c.id::text)
      limit $2`,
    [now, JOB_BATCH * 5],
  );
  for (const c of rows) await notify(db, [c.household_id], "child_turned_12", { childId: c.id });
  return rows.length;
}

// ---------------------------------------------------------------
// 入口（Cron Triggers）
// ---------------------------------------------------------------

/** 本番の部品を作る */
export function productionDeps(env: Env): JobDeps {
  const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    // 送信サービスは Resend（D-050）。API キーがなければ送らない（送信待ちのまま残す）
    email: env.RESEND_API_KEY ? createResendSender(env.RESEND_API_KEY, env.EMAIL_FROM) : null,
    async deleteAuthUser(id) {
      const { error } = await supabase.auth.admin.deleteUser(id);
      if (!error) return "deleted";
      return error.status === 404 ? "not_found" : "error";
    },
    images: env.IMAGES,
    appOrigin: env.ALLOWED_ORIGIN,
  };
}

export async function runScheduled(cron: string, env: Env, deps: JobDeps, now = new Date()) {
  const db = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await db.connect();
  try {
    switch (cron) {
      case CRONS.notifications:
        return { notifications: await runNotifications(db, deps, now) };
      case CRONS.deadlines:
        return { deadlines: await runDeadlines(db, now), deadlinesSoon: await notifyDeadlinesSoon(db, now) };
      case CRONS.daily:
        return { daily: await runDaily(db, deps, now) };
      default:
        console.error("job_unknown_cron");
        return {};
    }
  } finally {
    db.on("error", () => {});
    await db.end();
  }
}

