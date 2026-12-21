import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { SignJWT, generateKeyPair, importJWK, type JWK } from "jose";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createAdminApp } from "../src/admin/app";
import type { AdminEnv } from "../src/env";
import { admin, call, enterParentMode, errorCode, fixtures, newFamily, testEnv, type TestFamily } from "./support";

/**
 * 管理画面（11 §6、FR-080〜087、D-055）。Access のトークンの確認、運営の操作、監査ログ。
 * 管理画面は API とは別の Worker なので、アプリを直接呼ぶ。
 */

const ORIGIN = "https://admin.test";
const adminApp = createAdminApp();
const env = testEnv as unknown as AdminEnv;

type AccessOptions = { email?: string; aud?: string; forged?: boolean };

async function accessToken(opts: AccessOptions = {}) {
  const now = Math.floor(Date.now() / 1000);
  const key = opts.forged
    ? (await generateKeyPair("ES256")).privateKey
    : await importJWK(JSON.parse(testEnv.TEST_PRIVATE_JWK) as JWK, "ES256");
  return new SignJWT({ email: opts.email ?? "ops@example.com", type: "app" })
    .setProtectedHeader({ alg: "ES256", kid: "test" })
    .setIssuer("https://team.test")
    .setAudience(opts.aud ?? "test-access-aud")
    .setSubject(crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
}

let adminId: string | undefined;
async function ensureAdmin() {
  if (!adminId) {
    const r = await (await admin()).query<{ id: string }>(
      `insert into app.admins (email) values ('Ops@Example.com')
       on conflict (lower(email)) do update set email = excluded.email returning id`,
    );
    adminId = r.rows[0].id;
  }
  return adminId;
}

type Opts = { form?: Record<string, string>; token?: string | null; origin?: string | null };

async function adminCall(path: string, opts: Opts = {}) {
  await ensureAdmin();
  const headers = new Headers();
  const token = opts.token === undefined ? await accessToken() : opts.token;
  if (token) headers.set("Cf-Access-Jwt-Assertion", token);
  let body: URLSearchParams | undefined;
  if (opts.form) {
    body = new URLSearchParams(opts.form);
    headers.set("Content-Type", "application/x-www-form-urlencoded");
    if (opts.origin !== null) headers.set("Origin", opts.origin ?? ORIGIN);
  }
  const ctx = createExecutionContext();
  const res = await adminApp.fetch(new Request(`${ORIGIN}${path}`, { method: opts.form ? "POST" : "GET", headers, body }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const db = async () => admin();
const one = async <T>(sql: string, params: unknown[]) => (await (await db()).query(sql, params)).rows[0] as T;

// ---------- 利用者側の操作（本物の API で） ----------

const keys = new Map<string, string>();
async function parentKey(f: TestFamily) {
  if (!keys.has(f.householdId)) keys.set(f.householdId, await enterParentMode(f));
  return keys.get(f.householdId)!;
}
const owner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

async function act(f: TestFamily, id: string, action: string, asChild = false) {
  const res = await call(`/v1/exchanges/${id}/actions`, {
    method: "POST",
    token: f.token,
    ...(asChild ? { childId: f.childId } : { parentKey: await parentKey(f) }),
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: { action },
  });
  expect(res.status, action).toBe(200);
}

async function requested() {
  const a = await newFamily();
  const b = await newFamily();
  const f = await fixtures();
  const give = await f.listing(owner(a));
  const get = await f.listing(owner(b));
  const res = await call("/v1/exchanges", {
    method: "POST",
    token: a.token,
    childId: a.childId,
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: { giveListingIds: [give], getListingIds: [get] },
  });
  expect(res.status).toBe(201);
  return { a, b, give, get, id: ((await res.json()) as { id: string }).id };
}

async function established() {
  const p = await requested();
  await act(p.a, p.id, "own_parent_approve");
  await act(p.b, p.id, "partner_child_accept", true);
  await act(p.b, p.id, "partner_parent_approve");
  return p;
}

async function report(f: TestFamily, listingId: string, category = "prohibited_item") {
  const res = await call("/v1/reports", {
    method: "POST",
    token: f.token,
    parentKey: await parentKey(f),
    body: { target: { type: "listing", listingId }, category },
  });
  expect(res.status).toBe(201);
}

const exchange = (id: string) =>
  one<{ status: string; end_reason: string | null }>("select status, end_reason from app.exchanges where id = $1", [id]);
const listingStatus = async (id: string) => (await one<{ status: string }>("select status from app.listings where id = $1", [id])).status;
async function ended(f: TestFamily, exchangeId: string) {
  const r = await (await db()).query<{ reason: string }>(
    `select o.payload->>'reason' as reason from app.notification_outbox o join app.guardians g on g.id = o.guardian_id
      where g.household_id = $1 and o.template = 'exchange_ended' and o.payload->>'exchangeId' = $2`,
    [f.householdId, exchangeId],
  );
  return r.rows.map((x) => x.reason);
}
async function audits(action: string, targetId: string) {
  const r = await (await db()).query("select 1 from app.audit_events where action = $1 and target_id = $2 and actor_type = 'admin'", [
    action,
    targetId,
  ]);
  return r.rowCount;
}

// ---------------------------------------------------------------

describe("入口の確認（FR-087）", () => {
  it("Access のトークンがない・偽物・対象が違うなら 401、運営者でなければ 403", async () => {
    expect((await adminCall("/", { token: null })).status).toBe(401);
    expect((await adminCall("/", { token: await accessToken({ forged: true }) })).status).toBe(401);
    expect((await adminCall("/", { token: await accessToken({ aud: "other-app" }) })).status).toBe(401);
    expect((await adminCall("/", { token: await accessToken({ email: "someone@example.com" }) })).status).toBe(403);
    const ok = await adminCall("/");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("よそのページからのフォームの送信は受け付けない（CSRF）", async () => {
    const f = await newFamily();
    const res = await adminCall(`/households/${f.householdId}/suspend`, { form: { confirm: "yes" }, origin: "https://evil.test" });
    expect(res.status).toBe(403);
    expect((await one<{ status: string }>("select status from app.households where id = $1", [f.householdId])).status).toBe("active");
  });

  it("家庭の名前などは文字として表示する（HTML として埋め込まない）", async () => {
    const f = await newFamily();
    await (await db()).query("update app.households set display_name = '<b>x</b>' where id = $1", [f.householdId]);
    const body = await (await adminCall(`/households/${f.householdId}`)).text();
    expect(body).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(await audits("admin.view_household", f.householdId)).toBe(1);
  });
});

describe("家庭の停止・解除（FR-081）", () => {
  it("停止すると進行中の交換をすべてキャンセルし、相手にだけ知らせる。停止中は API を使えない", async () => {
    const est = await established();
    const unrelated = await requested(); // 関係のない家庭どうしの交換は、そのまま
    const c = await newFamily();
    const cl = await (await fixtures()).listing(owner(c));
    const res0 = await call("/v1/exchanges", {
      method: "POST",
      token: est.a.token,
      childId: est.a.childId,
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { giveListingIds: [await (await fixtures()).listing(owner(est.a))], getListingIds: [cl] },
    });
    expect(res0.status).toBe(201);
    const mine = ((await res0.json()) as { id: string }).id;

    const res = await adminCall(`/households/${est.a.householdId}/suspend`, { form: { confirm: "yes" } });
    expect(res.status).toBe(303);
    expect(await exchange(est.id)).toEqual({ status: "cancelled", end_reason: "suspended" });
    expect(await exchange(mine)).toEqual({ status: "cancelled", end_reason: "suspended" });
    expect(await exchange(unrelated.id)).toEqual({ status: "pending_own_parent", end_reason: null });
    // 確保を外して、相手のおもちゃは公開中に戻る
    expect(await listingStatus(est.get)).toBe("published");
    expect(await ended(est.b, est.id)).toEqual(["suspended"]);
    expect(await ended(est.a, est.id)).toEqual([]);
    // 相手の保護者の確認の前の申請は、相手（c）は知らないので知らせない
    expect(await ended(c, mine)).toEqual([]);
    expect(await audits("admin.household_suspend", est.a.householdId)).toBe(1);

    const me = await call("/v1/exchanges", { token: est.a.token, parentKey: keys.get(est.a.householdId) });
    expect(await errorCode(me)).toBe("household_inactive");
    // 2回目は「利用中ではない」
    expect((await adminCall(`/households/${est.a.householdId}/suspend`, { form: { confirm: "yes" } })).status).toBe(409);

    expect((await adminCall(`/households/${est.a.householdId}/unsuspend`, { form: {} })).status).toBe(303);
    expect((await one<{ status: string }>("select status from app.households where id = $1", [est.a.householdId])).status).toBe("active");
  });

  it("停止の処理中に来た交換の申請は、停止が終わるのを待ってから断る", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const f = await fixtures();
    const give = await f.listing(owner(a));
    const get = await f.listing(owner(b));
    // 停止の処理と同じロック（a の家庭の出品をすべて）を持ったまま、申請を送る
    const lock = new pg.Client({ connectionString: testEnv.TEST_ADMIN_DB.connectionString });
    await lock.connect();
    try {
      await lock.query("begin");
      await lock.query("select id from app.listings where household_id = $1 order by id for update", [a.householdId]);
      const pending = call("/v1/exchanges", {
        method: "POST",
        token: a.token,
        childId: a.childId,
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: { giveListingIds: [give], getListingIds: [get] },
      });
      await new Promise((r) => setTimeout(r, 300));
      await lock.query("update app.households set status = 'suspended', suspended_at = now() where id = $1", [a.householdId]);
      await lock.query("commit");
      const res = await pending;
      expect(await errorCode(res)).toBe("household_inactive");
    } finally {
      lock.on("error", () => {});
      await lock.end();
    }
    const n = await one<{ n: number }>("select count(*)::int as n from app.exchanges where requester_household_id = $1", [a.householdId]);
    expect(n.n).toBe(0);
  });

  it("「来なかった」による一時停止を解除できる", async () => {
    const f = await newFamily();
    await (await db()).query("update app.households set exchange_restricted_at = now() where id = $1", [f.householdId]);
    expect(await (await adminCall("/")).text()).toContain(f.householdId);
    expect((await adminCall(`/households/${f.householdId}/lift-restriction`, { form: {} })).status).toBe(303);
    expect((await one<{ r: Date | null }>("select exchange_restricted_at as r from app.households where id = $1", [f.householdId])).r).toBeNull();
    expect((await adminCall(`/households/${f.householdId}/lift-restriction`, { form: {} })).status).toBe(409);
  });
});

describe("運営による交換のキャンセル（09 §5.3）", () => {
  it("成立した交換を止め、両方に知らせる。2回目はできない", async () => {
    const p = await established();
    expect((await adminCall(`/exchanges/${p.id}`)).status).toBe(200);
    const res = await adminCall(`/exchanges/${p.id}/cancel`, { form: { confirm: "yes" } });
    expect(res.status).toBe(303);
    expect(await exchange(p.id)).toEqual({ status: "cancelled", end_reason: "prohibited_item" });
    expect(await listingStatus(p.give)).toBe("published");
    expect(await ended(p.a, p.id)).toEqual(["prohibited_item"]);
    expect(await ended(p.b, p.id)).toEqual(["prohibited_item"]);
    const ev = await one<{ actor_type: string; actor_admin_id: string }>(
      "select actor_type, actor_admin_id from app.exchange_events where exchange_id = $1 and action = 'admin_cancel'",
      [p.id],
    );
    expect(ev).toEqual({ actor_type: "admin", actor_admin_id: await ensureAdmin() });
    expect((await adminCall(`/exchanges/${p.id}/cancel`, { form: { confirm: "yes" } })).status).toBe(409);
  });
});

describe("通報の対応（FR-080、L-08）", () => {
  it("問題なしなら公開中に戻し、その出品への通報をすべて対応済みにする", async () => {
    const owner1 = await newFamily();
    const reporter = await newFamily();
    const l = await (await fixtures()).listing(owner(owner1));
    await report(reporter, l);
    expect(await listingStatus(l)).toBe("hidden");
    const r = await one<{ id: string }>("select id from app.reports where target_listing_id = $1", [l]);
    expect(await (await adminCall(`/reports/${r.id}`)).text()).toContain("問題なし");

    const res = await adminCall(`/listings/${l}/restore`, { form: { note: "確認した", back: `/reports/${r.id}` } });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`/reports/${r.id}?done=restored`);
    expect(await listingStatus(l)).toBe("published");
    expect(await one("select status, resolution from app.reports where id = $1", [r.id])).toEqual({ status: "resolved", resolution: "確認した" });
  });

  it("成立した交換で確保中のまま非公開になったら、確保中に戻す。削除は交換を止めてから", async () => {
    const p = await established();
    // 確保中のおもちゃを通報できるのは、交換の相手だけ
    await report(p.a, p.get);
    expect(await listingStatus(p.get)).toBe("hidden");
    // 成立後の交換は続く（09 §5.3）
    expect((await exchange(p.id)).status).toBe("established");
    expect((await adminCall(`/listings/${p.get}/remove`, { form: { confirm: "yes" } })).status).toBe(409);
    expect((await adminCall(`/listings/${p.get}/restore`, { form: {} })).status).toBe(303);
    expect(await listingStatus(p.get)).toBe("reserved");
  });

  it("削除すると、その出品を含む成立前の交換は無効になる", async () => {
    const p = await requested();
    await act(p.a, p.id, "own_parent_approve");
    const res = await adminCall(`/listings/${p.get}/remove`, { form: { confirm: "yes", note: "禁止品" } });
    expect(res.status).toBe(303);
    expect(await listingStatus(p.get)).toBe("removed");
    expect(await exchange(p.id)).toEqual({ status: "invalidated", end_reason: "listing_hidden" });
    expect(await audits("admin.listing_remove", p.get)).toBe(1);
  });

  it("通報を1件だけ対応済みにする。記録は必須", async () => {
    const p = await established();
    const res = await call("/v1/reports", {
      method: "POST",
      token: p.a.token,
      parentKey: await parentKey(p.a),
      body: { target: { type: "message", exchangeId: p.id }, category: "message_violation" },
    });
    expect(res.status).toBe(201);
    const r = await one<{ id: string }>("select id from app.reports where target_exchange_id = $1", [p.id]);
    const page = await (await adminCall(`/reports/${r.id}`)).text();
    expect(page).toContain("見られません");
    expect((await adminCall(`/reports/${r.id}/resolve`, { form: { note: " " } })).status).toBe(409);
    expect((await adminCall(`/reports/${r.id}/resolve`, { form: { note: "注意した" } })).status).toBe(303);
    expect((await one<{ status: string }>("select status from app.reports where id = $1", [r.id])).status).toBe("resolved");
  });
});

describe("禁止品・受け付け・招待コード・監査ログ（FR-082, 085, 006, 086）", () => {
  it("禁止品を追加・変更でき、同じ名前は断る", async () => {
    const name = `テスト禁止品${crypto.randomUUID().slice(0, 6)}`;
    expect((await adminCall("/prohibited-items", { form: { name, description: "説明", isActive: "yes" } })).status).toBe(303);
    const p = await one<{ id: string; is_active: boolean }>("select id, is_active from app.prohibited_items where name = $1", [name]);
    expect(p.is_active).toBe(true);
    expect((await adminCall("/prohibited-items", { form: { name, description: "" } })).status).toBe(409);
    expect((await adminCall(`/prohibited-items/${p.id}`, { form: { name, description: "変更" } })).status).toBe(303);
    expect(await one("select description, is_active from app.prohibited_items where id = $1", [p.id])).toEqual({
      description: "変更",
      is_active: false,
    });
  });

  it("受け付けを止めて、再開できる（止めたときの動きは各 API のテストで確かめている）", async () => {
    const enabled = async () =>
      (await one<{ is_enabled: boolean }>("select is_enabled from app.service_switches where key = 'signup'", [])).is_enabled;
    try {
      expect((await adminCall("/settings/switches/signup", { form: { enabled: "no" } })).status).toBe(303);
      expect(await enabled()).toBe(false);
    } finally {
      expect((await adminCall("/settings/switches/signup", { form: { enabled: "yes" } })).status).toBe(303);
    }
    expect(await enabled()).toBe(true);
    expect((await adminCall("/settings/switches/unknown", { form: { enabled: "yes" } })).status).toBe(404);
  });

  it("招待コードを発行し、コードは監査ログに入れない", async () => {
    const res = await adminCall("/settings/invitations", { form: {} });
    expect(res.status).toBe(200);
    const inv = await one<{ id: string; code: string }>(
      "select id, code from app.invitations where issued_by_admin_id = $1 order by created_at desc limit 1",
      [await ensureAdmin()],
    );
    expect(await res.text()).toContain(inv.code);
    const a = await one<{ metadata: unknown }>("select metadata from app.audit_events where target_id = $1", [inv.id]);
    expect(JSON.stringify(a.metadata)).not.toContain(inv.code);
  });

  it("監査ログを操作の名前で探せる", async () => {
    const body = await (await adminCall("/audit?action=admin.service")).text();
    expect(body).toContain("admin.service_switch");
    expect(body).not.toContain("admin.invitation_issue");
  });
});
