import { env } from "cloudflare:workers";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ANONYMIZED_CHILD,
  ANONYMIZED_HOUSEHOLD,
  notifyDeadlinesSoon,
  runDaily,
  runDeadlines,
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

function fakeDeps(opts: { deleteAuthUser?: JobDeps["deleteAuthUser"] } = {}) {
  const deletedUsers: string[] = [];
  const deps: JobDeps = {
    deleteAuthUser:
      opts.deleteAuthUser ??
      (async (id) => {
        deletedUsers.push(id);
        return "deleted";
      }),
    images: testEnv.IMAGES,
  };
  return { deps, deletedUsers };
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

  it("1日たった未使用の写真を置き場（KV）と記録から消す。1日たっていないものは残す", async () => {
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

  it("子供が中学生になった4月の初めに、1回だけ知らせる（日本時間、D-065）", async () => {
    const db0 = await admin();
    // いちばん近い過去の4月（日本時間）の2日 9:00 に動かす。
    // 未来の時刻にすると、同時に動くほかのテストの通知を「30日を過ぎた通知」として消してしまうため、過去の時刻にする
    const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const y = jst.getUTCMonth() >= 3 ? jst.getUTCFullYear() : jst.getUTCFullYear() - 1;
    const now = new Date(Date.UTC(y, 3, 2, 0, 0));
    // この4月に中学生になる：13年前の4月生まれ（いちばん上）と、12年前の3月生まれ（いちばん下）。12年前の4月生まれは、まだ小学6年生
    const fams = await Promise.all([newFamily(), newFamily(), newFamily()]);
    const births = [`${y - 13}-04-01`, `${y - 12}-03-01`, `${y - 12}-04-01`];
    for (const [i, f] of fams.entries()) {
      await db0.query("update app.child_profiles set birth_month = $2 where id = $1", [f.childId, births[i]]);
    }
    await runDaily(db, fakeDeps().deps, now);
    await runDaily(db, fakeDeps().deps, now);
    const counts = await Promise.all(
      fams.map((f) =>
        db0.query<{ n: number }>(
          "select count(*)::int as n from app.notification_outbox where template = 'child_graduated' and payload->>'childId' = $1",
          [f.childId],
        ),
      ),
    );
    expect(counts.map((c) => c.rows[0].n)).toEqual([1, 1, 0]);
  });

  it("通知は（読んだかどうかによらず）30日後に、対応の終わった通報の証拠は30日後に消す", async () => {
    const fam = await newFamily();
    const db0 = await admin();
    const old = await db0.query<{ id: string }>(
      `insert into app.notification_outbox (guardian_id, template, created_at)
       select id, 'exchange_ended', now() - interval '31 days' from app.guardians where household_id = $1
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

describe("一時停止した出品の取り下げ（D-056）", () => {
  it("一時停止から14日たった出品を取り下げ、出品した家庭に知らせる。14日たっていないものは残す", async () => {
    const fam = await newFamily();
    const f = await fixtures();
    const old = await f.listing(owner(fam), "hidden");
    const fresh = await f.listing(owner(fam), "hidden");
    const db0 = await admin();
    await db0.query("update app.listings set hidden_at = now() - interval '14 days 1 minute' where id = $1", [old]);
    await db0.query("update app.listings set hidden_at = now() - interval '13 days' where id = $1", [fresh]);
    await runDaily(db, fakeDeps().deps, new Date());
    const st = await db0.query<{ id: string; status: string }>("select id, status from app.listings where id = any($1::uuid[])", [[old, fresh]]);
    expect(Object.fromEntries(st.rows.map((r) => [r.id, r.status]))).toEqual({ [old]: "withdrawn", [fresh]: "hidden" });
    const n = await db0.query(
      `select 1 from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
        where g.household_id = $1 and o.template = 'listing_hidden_ended' and o.payload->>'listingId' = $2`,
      [fam.householdId, old],
    );
    expect(n.rowCount).toBe(1);
  });
});

describe("「来なかった」による一時停止の解除（D-057）", () => {
  it("14日たった家庭の一時停止を解き、知らせる。14日たっていない家庭はそのまま", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const db0 = await admin();
    await db0.query("update app.households set exchange_restricted_at = now() - interval '14 days 1 minute' where id = $1", [a.householdId]);
    await db0.query("update app.households set exchange_restricted_at = now() - interval '13 days' where id = $1", [b.householdId]);
    await runDaily(db, fakeDeps().deps, new Date());
    const r = await db0.query<{ id: string; lifted: boolean }>(
      "select id, exchange_restricted_at is null as lifted from app.households where id = any($1::uuid[])",
      [[a.householdId, b.householdId]],
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.id, x.lifted]))).toEqual({ [a.householdId]: true, [b.householdId]: false });
    const n = await db0.query(
      `select 1 from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
        where g.household_id = $1 and o.template = 'exchange_restriction_lifted'`,
      [a.householdId],
    );
    expect(n.rowCount).toBe(1);
  });
});
