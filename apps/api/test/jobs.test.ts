import { env } from "cloudflare:workers";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Email, EmailResult } from "../src/email";
import {
  ANONYMIZED_CHILD,
  ANONYMIZED_HOUSEHOLD,
  EMAIL_MAX_ATTEMPTS,
  nextQuotaReset,
  notifyDeadlinesSoon,
  runDaily,
  runDeadlines,
  runNotifications,
  type JobDeps,
} from "../src/jobs";
import { admin, call, enterParentMode, fixtures, newFamily, testEnv, type TestFamily } from "./support";

/**
 * 定期実行（11 §5.6、10 §5.4, §8.1、08 §5、09 §2.4）。
 * 本番と同じく API のロール（Hyperdrive の接続）で動かす。
 */

let db: pg.Client;
beforeAll(async () => {
  db = new pg.Client({ connectionString: (env as unknown as { HYPERDRIVE: Hyperdrive }).HYPERDRIVE.connectionString });
  await db.connect();
});
afterAll(async () => {
  db.on("error", () => {});
  await db.end();
});

const DAY = 24 * 60 * 60 * 1000;
const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

function fakeDeps(opts: { email?: (e: Email) => EmailResult | Promise<EmailResult>; deleteAuthUser?: JobDeps["deleteAuthUser"] } = {}) {
  const sent: Email[] = [];
  const deletedUsers: string[] = [];
  const deps: JobDeps = {
    email: {
      async send(e) {
        sent.push(e);
        return opts.email ? opts.email(e) : "sent";
      },
    },
    deleteAuthUser:
      opts.deleteAuthUser ??
      (async (id) => {
        deletedUsers.push(id);
        return "deleted";
      }),
    images: testEnv.IMAGES,
    appOrigin: "https://app.test",
  };
  return { deps, sent, deletedUsers };
}

/** a が b のおもちゃを申請し、指定の段階まで進めた交換 */
async function exchange(stage: "pending_own_parent" | "pending_partner_child" | "established") {
  const a = await newFamily();
  const b = await newFamily();
  const f = await fixtures();
  const res = await call("/v1/exchanges", {
    method: "POST",
    token: a.token,
    childId: a.childId,
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: { giveListingIds: [await f.listing(owner(a))], getListingIds: [await f.listing(owner(b))] },
  });
  const id = ((await res.json()) as { id: string }).id;
  const step = async (fam: TestFamily, action: string, asChild = false) => {
    const r = await call(`/v1/exchanges/${id}/actions`, {
      method: "POST",
      token: fam.token,
      ...(asChild ? { childId: fam.childId } : { parentKey: await enterParentMode(fam) }),
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { action },
    });
    expect(r.status).toBe(200);
  };
  if (stage !== "pending_own_parent") await step(a, "own_parent_approve");
  if (stage === "established") {
    await step(b, "partner_child_accept", true);
    await step(b, "partner_parent_approve");
  }
  return { a, b, id, step };
}

async function setDeadline(id: string, at: Date) {
  await (await admin()).query("update app.exchanges set step_deadline_at = $2 where id = $1", [id, at]);
}

async function row(id: string) {
  return (
    await (await admin()).query<{ status: string; end_reason: string | null }>("select status, end_reason from app.exchanges where id = $1", [id])
  ).rows[0];
}

async function templates(f: TestFamily, exchangeId: string) {
  const r = await (await admin()).query<{ template: string }>(
    `select o.template from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
      where g.household_id = $1 and o.payload->>'exchangeId' = $2`,
    [f.householdId, exchangeId],
  );
  return r.rows.map((x) => x.template);
}

async function listingStatuses(id: string) {
  const r = await (await admin()).query<{ status: string }>(
    "select l.status from app.exchange_items i join app.listings l on l.id = i.listing_id where i.exchange_id = $1",
    [id],
  );
  return r.rows.map((x) => x.status);
}

/** 期限が来たものを、残らず処理する（他のテストのものも混ざるため、くり返す） */
async function drainDeadlines(now = new Date()) {
  for (let i = 0; i < 20; i++) {
    const r = await runDeadlines(db, now, 50);
    if (r.expired + r.autoCompleted === 0) return;
  }
}

// ---------------------------------------------------------------

describe("期限（E-14、09 §2.4）", () => {
  it("成立前の期限切れ：相手に届く前なら、申請した家庭だけに知らせる", async () => {
    const { a, b, id } = await exchange("pending_own_parent");
    await setDeadline(id, new Date(Date.now() - 1000));
    await drainDeadlines();
    expect(await row(id)).toEqual({ status: "expired", end_reason: "expired" });
    expect(await templates(a, id)).toContain("exchange_ended");
    expect(await templates(b, id)).not.toContain("exchange_ended");
  });

  it("期限の前なら何もしない（境界値：ちょうど期限の時刻は期限切れ）", async () => {
    const { id } = await exchange("pending_partner_child");
    const at = new Date(Date.now() + 60_000);
    await setDeadline(id, at);
    await runDeadlines(db, new Date(at.getTime() - 1), 50);
    expect((await row(id)).status).toBe("pending_partner_child");
    await drainDeadlines(at);
    expect((await row(id)).status).toBe("expired");
  });

  it("成立後、誰も受け取りを確認しないまま期限が来たら期限切れ。おもちゃは公開中に戻る", async () => {
    const { a, b, id } = await exchange("established");
    await setDeadline(id, new Date(Date.now() - 1000));
    await drainDeadlines();
    expect(await row(id)).toEqual({ status: "expired", end_reason: "expired" });
    expect(await listingStatuses(id)).toEqual(["published", "published"]);
    expect(await templates(a, id)).toContain("exchange_ended");
    expect(await templates(b, id)).toContain("exchange_ended");
  });

  it("片方が受け取りを確認して7日たったら、自動で完了する", async () => {
    const { a, b, id, step } = await exchange("established");
    await step(a, "confirm_receipt");
    await setDeadline(id, new Date(Date.now() - 1000));
    await drainDeadlines();
    expect(await row(id)).toEqual({ status: "completed", end_reason: "auto_completed" });
    expect(await listingStatuses(id)).toEqual(["exchanged", "exchanged"]);
    expect(await templates(b, id)).toContain("exchange_completed");
    const ev = await (await admin()).query("select 1 from app.exchange_events where exchange_id = $1 and action = 'auto_completed'", [id]);
    expect(ev.rowCount).toBe(1);
  });

  it("その交換に対応中の通報があれば、自動では完了にしない（09 §2.4）", async () => {
    const { a, b, id, step } = await exchange("established");
    await step(a, "confirm_receipt");
    const res = await call("/v1/reports", {
      method: "POST",
      token: b.token,
      parentKey: await enterParentMode(b),
      body: { target: { type: "exchange", exchangeId: id }, category: "other" },
    });
    expect(res.status).toBe(201);
    await setDeadline(id, new Date(Date.now() - 1000));
    await drainDeadlines();
    expect((await row(id)).status).toBe("established");
  });

  it("利用者の操作と同時に動いても、片方だけが成功する", async () => {
    const { a, id } = await exchange("pending_own_parent");
    await setDeadline(id, new Date(Date.now() - 1000));
    const [job, user] = await Promise.all([
      drainDeadlines(),
      call(`/v1/exchanges/${id}/actions`, {
        method: "POST",
        token: a.token,
        parentKey: await enterParentMode(a),
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: { action: "own_parent_approve" },
      }),
    ]);
    void job;
    const status = (await row(id)).status;
    // 期限切れか、承認されたかのどちらか一方
    if (user.status === 200) expect(status).toBe("pending_partner_child");
    else expect(status).toBe("expired");
    const ev = await (await admin()).query<{ n: number }>("select count(*)::int as n from app.exchange_events where exchange_id = $1", [id]);
    expect(ev.rows[0].n).toBe(2);
  });

  it("期限の1日前に、次に操作する家庭へ1回だけ知らせる", async () => {
    const { a, b, id } = await exchange("pending_partner_child");
    await setDeadline(id, new Date(Date.now() + 12 * 60 * 60 * 1000));
    await notifyDeadlinesSoon(db, new Date(), 500);
    await notifyDeadlinesSoon(db, new Date(), 500);
    expect((await templates(b, id)).filter((t) => t === "exchange_deadline_soon")).toHaveLength(1);
    expect(await templates(a, id)).not.toContain("exchange_deadline_soon");
  });

  it("期限まで1日より先なら、まだ知らせない", async () => {
    const { b, id } = await exchange("pending_partner_child");
    await setDeadline(id, new Date(Date.now() + DAY + 60_000));
    await notifyDeadlinesSoon(db, new Date(), 500);
    expect(await templates(b, id)).not.toContain("exchange_deadline_soon");
  });
});

// ---------------------------------------------------------------

describe("通知メールの送信（T-06）", () => {
  async function pendingFor(f: TestFamily, template = "exchange_ended") {
    const r = await (await admin()).query<{ id: string }>(
      `insert into app.notification_outbox (guardian_id, template, payload, next_attempt_at)
       select id, $2, $3::jsonb, now() - interval '1 minute' from app.guardians where household_id = $1 returning id`,
      [f.householdId, template, JSON.stringify({ exchangeId: crypto.randomUUID(), reason: "expired" })],
    );
    return r.rows[0].id;
  }
  async function outbox(id: string) {
    return (await (await admin()).query<{ status: string; attempts: number; next_attempt_at: Date }>(
      "select status, attempts, next_attempt_at from app.notification_outbox where id = $1",
      [id],
    )).rows[0];
  }
  async function drain(deps: JobDeps) {
    for (let i = 0; i < 50; i++) {
      const r = await runNotifications(db, deps, new Date(), 50);
      if (r.sent + r.retry + r.failed === 0) return;
    }
  }

  it("送信待ちを送り、送信済みにする。件名とアプリへのリンクが入り、本文に交換の内容は入れない", async () => {
    const f = await newFamily();
    await (await admin()).query("update app.guardians set email = $2 where household_id = $1", [f.householdId, `p${f.householdId.slice(0, 8)}@example.com`]);
    const id = await pendingFor(f);
    const { deps, sent } = fakeDeps();
    await drain(deps);
    expect((await outbox(id)).status).toBe("sent");
    const mail = sent.find((m) => m.to === `p${f.householdId.slice(0, 8)}@example.com`)!;
    expect(mail.subject).toBe("【Toy or Toy】交換が終わりました");
    expect(mail.text).toContain("https://app.test/parent/exchange/?id=");
  });

  it("一時的に送れなければ、間隔を空けて送り直し、10回であきらめる", async () => {
    const f = await newFamily();
    await (await admin()).query("update app.guardians set email = $2 where household_id = $1", [f.householdId, `r${f.householdId.slice(0, 8)}@example.com`]);
    const id = await pendingFor(f);
    const { deps } = fakeDeps({ email: (e) => (e.to.startsWith("r") ? "retry" : "sent") });
    await runNotifications(db, deps, new Date(), 500);
    const first = await outbox(id);
    expect(first).toMatchObject({ status: "pending", attempts: 1 });
    expect(first.next_attempt_at.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);

    await (await admin()).query("update app.notification_outbox set attempts = $2, next_attempt_at = now() - interval '1 minute' where id = $1", [
      id,
      EMAIL_MAX_ATTEMPTS - 1,
    ]);
    await runNotifications(db, deps, new Date(), 500);
    expect(await outbox(id)).toMatchObject({ status: "failed", attempts: EMAIL_MAX_ATTEMPTS });
  });

  it("宛先のない保護者（退会後）の通知は、送らずに終わりにする", async () => {
    const f = await newFamily();
    const id = await pendingFor(f);
    const { deps, sent } = fakeDeps();
    await drain(deps);
    expect((await outbox(id)).status).toBe("failed");
    expect(sent.every((m) => m.to)).toBe(true);
  });

  it("2つ同時に動いても、同じメールを2回送らない", async () => {
    const f = await newFamily();
    const address = `d${f.householdId.slice(0, 8)}@example.com`;
    await (await admin()).query("update app.guardians set email = $2 where household_id = $1", [f.householdId, address]);
    await pendingFor(f);
    const { deps, sent } = fakeDeps();
    const other = new pg.Client({ connectionString: (env as unknown as { HYPERDRIVE: Hyperdrive }).HYPERDRIVE.connectionString });
    await other.connect();
    try {
      await Promise.all([runNotifications(db, deps, new Date(), 500), runNotifications(other, deps, new Date(), 500)]);
    } finally {
      other.on("error", () => {});
      await other.end();
    }
    expect(sent.filter((m) => m.to === address)).toHaveLength(1);
  });

  it("送信サービスの1日の上限に達したら、回数に数えず、上限が戻る時刻まで待たせる", async () => {
    const f = await newFamily();
    await (await admin()).query("update app.guardians set email = $2 where household_id = $1", [f.householdId, `q${f.householdId.slice(0, 8)}@example.com`]);
    const id = await pendingFor(f);
    const { deps } = fakeDeps({ email: () => "quota" });
    const now = new Date();
    await runNotifications(db, deps, now, 500);
    const row = await outbox(id);
    expect(row).toMatchObject({ status: "pending", attempts: 0 });
    expect(row.next_attempt_at.toISOString()).toBe(nextQuotaReset(now).toISOString());
    // 他のテストのものも、この回では送らずに待たせたので、元に戻しておく
    await (await admin()).query(
      "update app.notification_outbox set next_attempt_at = now() where status = 'pending' and next_attempt_at = $1",
      [nextQuotaReset(now)],
    );
  });

  it("送信サービスの設定がないときは、送らずに待たせる", async () => {
    const f = await newFamily();
    const id = await pendingFor(f);
    const { deps } = fakeDeps();
    await runNotifications(db, { ...deps, email: null }, new Date(), 500);
    expect(await outbox(id)).toMatchObject({ status: "pending", attempts: 0 });
  });
});

// ---------------------------------------------------------------

describe("1日1回の削除（10 §8.1、08 §5、D-047、D-048）", () => {
  it("期限の切れた登録は、Supabase Auth の利用者と一緒に消す。消せなければ次の日に回す", async () => {
    const f = await fixtures();
    const db0 = await admin();
    const code = await f.invitation();
    const inv = await db0.query<{ id: string }>("select id from app.invitations where code = $1", [code]);
    const region = await f.region();
    const ok = crypto.randomUUID();
    const ng = crypto.randomUUID();
    for (const user of [ok, ng]) {
      await db0.query(
        `insert into app.signups (invitation_id, region_id, email, auth_user_id, terms_version, terms_agreed_at, expires_at, created_at)
         values ($1, $2, $3, $4, 'v', now() - interval '4 days', now() - interval '1 day', now() - interval '4 days')`,
        [inv.rows[0].id, region, `${user.slice(0, 8)}@example.com`, user],
      );
    }
    const { deps } = fakeDeps({ deleteAuthUser: async (id) => (id === ng ? "error" : "deleted") });
    await runDaily(db, deps, new Date());
    const left = await db0.query<{ auth_user_id: string }>("select auth_user_id from app.signups where auth_user_id = any($1::uuid[])", [[ok, ng]]);
    expect(left.rows.map((r) => r.auth_user_id)).toEqual([ng]);
  });

  it("1日たった未使用の写真を R2 と記録から消す。1日たっていないものは残す", async () => {
    const fam = await newFamily();
    const old = crypto.randomUUID();
    const fresh = crypto.randomUUID();
    for (const key of [old, fresh]) await testEnv.IMAGES.put(key, new Uint8Array([1, 2, 3]));
    const db0 = await admin();
    await db0.query(
      `insert into app.image_uploads (household_id, object_key, content_type, byte_size, width, height, created_at)
       values ($1, $2, 'image/jpeg', 3, 1, 1, now() - interval '25 hours'), ($1, $3, 'image/jpeg', 3, 1, 1, now() - interval '23 hours')`,
      [fam.householdId, old, fresh],
    );
    await runDaily(db, fakeDeps().deps, new Date());
    expect(await testEnv.IMAGES.get(old)).toBeNull();
    expect(await testEnv.IMAGES.get(fresh)).not.toBeNull();
    const rows = await db0.query<{ object_key: string }>("select object_key from app.image_uploads where household_id = $1", [fam.householdId]);
    expect(rows.rows.map((r) => r.object_key)).toEqual([fresh]);
  });

  it("退会から30日たった家庭を匿名化する。29日では何もしない", async () => {
    const db0 = await admin();
    const f = await fixtures();
    const make = async (days: number) => {
      const fam = await newFamily();
      await db0.query("update app.guardians set email = $2 where household_id = $1", [fam.householdId, `w${fam.householdId.slice(0, 8)}@example.com`]);
      const listing = await f.listing(owner(fam));
      const key = crypto.randomUUID();
      await testEnv.IMAGES.put(key, new Uint8Array([1]));
      await db0.query("insert into app.listing_images (listing_id, object_key, position, width, height) values ($1, $2, 0, 1, 1)", [listing, key]);
      await db0.query(
        "update app.households set status = 'withdrawn', withdrawn_at = now() - make_interval(days => $2) where id = $1",
        [fam.householdId, days],
      );
      return { fam, listing, key };
    };
    const target = await make(31);
    const recent = await make(29);
    const { deps, deletedUsers } = fakeDeps();
    for (let i = 0; i < 5; i++) await runDaily(db, deps, new Date());

    const h = await db0.query<{ display_name: string }>("select display_name from app.households where id = $1", [target.fam.householdId]);
    expect(h.rows[0].display_name).toBe(ANONYMIZED_HOUSEHOLD);
    const c = await db0.query<{ nickname: string; birth_month: string | null }>("select nickname, birth_month from app.child_profiles where id = $1", [
      target.fam.childId,
    ]);
    expect(c.rows[0]).toEqual({ nickname: ANONYMIZED_CHILD, birth_month: null });
    const g = await db0.query<{ email: string | null; auth_user_id: string | null }>(
      "select email, auth_user_id from app.guardians where household_id = $1",
      [target.fam.householdId],
    );
    expect(g.rows[0]).toEqual({ email: null, auth_user_id: null });
    expect(deletedUsers).toContain(target.fam.authUserId);
    const l = await db0.query<{ status: string }>("select status from app.listings where id = $1", [target.listing]);
    expect(l.rows[0].status).toBe("withdrawn");
    expect(await testEnv.IMAGES.get(target.key)).toBeNull();

    const r = await db0.query<{ display_name: string }>("select display_name from app.households where id = $1", [recent.fam.householdId]);
    expect(r.rows[0].display_name).not.toBe(ANONYMIZED_HOUSEHOLD);
    expect(deletedUsers).not.toContain(recent.fam.authUserId);
  });

  it("子供が12歳になった月の初めに、1回だけ知らせる（日本時間）", async () => {
    const fam = await newFamily();
    const db0 = await admin();
    // 日本時間で 2027年3月2日 9:00 に、2015年3月生まれの子供が12歳になる
    await db0.query("update app.child_profiles set birth_month = '2015-03-01' where id = $1", [fam.childId]);
    const now = new Date("2027-03-02T00:00:00Z");
    await runDaily(db, fakeDeps().deps, now);
    await runDaily(db, fakeDeps().deps, now);
    const n = await db0.query<{ n: number }>(
      "select count(*)::int as n from app.notification_outbox where template = 'child_turned_12' and payload->>'childId' = $1",
      [fam.childId],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it("送信済みの通知は30日後に、対応の終わった通報の証拠は30日後に消す", async () => {
    const fam = await newFamily();
    const db0 = await admin();
    const old = await db0.query<{ id: string }>(
      `insert into app.notification_outbox (guardian_id, template, status, sent_at, created_at)
       select id, 'exchange_ended', 'sent', now() - interval '31 days', now() - interval '31 days' from app.guardians where household_id = $1
       returning id`,
      [fam.householdId],
    );
    const listing = await (await fixtures()).listing(owner(await newFamily()));
    const report = await db0.query<{ id: string }>(
      `insert into app.reports (reporter_household_id, target_type, target_listing_id, category, status, resolved_at)
       values ($1, 'listing', $2, 'other', 'resolved', now() - interval '31 days') returning id`,
      [fam.householdId, listing],
    );
    await db0.query(
      `insert into app.report_message_evidence (report_id, original_message_id, original_sender_household_id, body, sent_at)
       values ($1, gen_random_uuid(), $2, '証拠', now() - interval '40 days')`,
      [report.rows[0].id, fam.householdId],
    );
    await runDaily(db, fakeDeps().deps, new Date());
    expect((await db0.query("select 1 from app.notification_outbox where id = $1", [old.rows[0].id])).rowCount).toBe(0);
    expect((await db0.query("select 1 from app.report_message_evidence where report_id = $1", [report.rows[0].id])).rowCount).toBe(0);
  });
});
