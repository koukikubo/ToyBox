import { describe, expect, it } from "vitest";
import { admin, call, errorCode, fixtures, makeToken, supabaseLog } from "./support";

/** 招待制の登録（11 §2.2、§2.7、D-036、D-047、API-SEC-03） */

const TERMS = "2027-01";

async function regionId() {
  return (await fixtures()).region();
}

async function signup(code: string, email: string, extra: Record<string, unknown> = {}) {
  return call("/v1/signup", {
    method: "POST",
    body: { invitationCode: code, email, regionId: await regionId(), termsVersion: TERMS, agreeToTerms: true, ...extra },
  });
}

function uniqueEmail(prefix = "parent") {
  return `${prefix}@${crypto.randomUUID().slice(0, 8)}.example.com`;
}

/** 登録を始めた人の Supabase Auth の利用者 ID（登録を始めたときに作る） */
async function authUserIdOf(email: string): Promise<string | null> {
  const { rows } = await (await admin()).query<{ auth_user_id: string | null }>(
    "select auth_user_id from app.signups where email = $1",
    [email],
  );
  return rows[0]?.auth_user_id ?? null;
}

async function invitationState(code: string) {
  const db = await admin();
  const { rows } = await db.query<{ used: boolean; reserved: number }>(
    `select i.used_at is not null as used,
            (select count(*)::int from app.signups s where s.invitation_id = i.id and s.completed_at is null) as reserved
       from app.invitations i where i.code = $1`,
    [code],
  );
  return rows[0];
}

describe("登録の流れ", () => {
  it("招待コード → 1回だけのログインのトークン → 家庭と保護者を作る（復旧コードを返す） → PIN で保護者モード", async () => {
    const code = await (await fixtures()).invitation();
    const email = uniqueEmail();

    const res = await signup(code, email);
    expect(res.status).toBe(201);
    // メールは送らず、トークンを応答で返す（D-051）
    expect(((await res.json()) as { tokenHash: string }).tokenHash).toMatch(/^hashed-/);
    const authUserId = await authUserIdOf(email);
    expect(authUserId).not.toBeNull();
    expect(await invitationState(code)).toEqual({ used: false, reserved: 1 });

    const token = await makeToken(authUserId!, { passkeyLoginSecondsAgo: 5 });
    const created = await call("/v1/households", {
      method: "POST",
      token,
      body: { displayName: "やまのおうち", pin: "3917" },
    });
    expect(created.status).toBe(201);
    const { recoveryCode } = (await created.json()) as { recoveryCode: string };
    expect(recoveryCode).toMatch(/^[2-9A-Z]{5}(-[2-9A-Z]{5}){3}$/);
    expect(await invitationState(code)).toEqual({ used: true, reserved: 0 });

    const me = (await (await call("/v1/me", { token })).json()) as { household: { displayName: string } };
    expect(me.household.displayName).toBe("やまのおうち");
    const pm = await call("/v1/parent-mode", { method: "POST", token, body: { pin: "3917" } });
    expect(pm.status).toBe(200);

    const { rows } = await (await admin()).query(
      "select email, email_verified_at, terms_version, recovery_code_hash from app.guardians where auth_user_id = $1",
      [authUserId],
    );
    expect(rows[0]).toMatchObject({ email, terms_version: TERMS });
    // メールアドレスは確かめていない。復旧コードはハッシュだけを持つ
    expect(rows[0].email_verified_at).toBeNull();
    expect(rows[0].recovery_code_hash).not.toBe(recoveryCode);
    expect(rows[0].recovery_code_hash).toBeTruthy();
  });

  it("メールアドレスは小文字にそろえて保存する", async () => {
    const code = await (await fixtures()).invitation();
    const email = uniqueEmail("Parent.Mixed");
    expect((await signup(code, email)).status).toBe(201);
    expect(await authUserIdOf(email.toLowerCase())).not.toBeNull();
  });
});

describe("招待コードの確かめ（同じエラーを返す。API-SEC-03）", () => {
  it.each([
    ["存在しない", async () => "NOSUCHCODE123"],
    ["使用済み", async () => (await fixtures()).invitation({ used: true })],
    ["期限切れ", async () => (await fixtures()).invitation({ expiresAt: new Date(Date.now() - 1000).toISOString() })],
  ])("%s招待コードは 422 invitation_invalid", async (_, make) => {
    const res = await signup(await make(), uniqueEmail());
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error).toEqual({ code: "invitation_invalid", message: "招待コードを確かめてください" });
  });

  it("ほかの人が登録中の招待コードは使えない。期限が切れたら、また使える（D-047）", async () => {
    const code = await (await fixtures()).invitation();
    expect((await signup(code, uniqueEmail())).status).toBe(201);
    expect(await errorCode(await signup(code, uniqueEmail()))).toBe("invitation_invalid");

    await (await admin()).query(
      `update app.signups set expires_at = now() - interval '1 second', created_at = now() - interval '4 days'
        where invitation_id = (select id from app.invitations where code = $1)`,
      [code],
    );
    expect((await signup(code, uniqueEmail())).status).toBe(201);
  });

  it("同じ招待コードで同時に登録を始めても、受け付けるのは1人だけ", async () => {
    const code = await (await fixtures()).invitation();
    const results = await Promise.all(Array.from({ length: 5 }, () => signup(code, uniqueEmail())));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422)).toHaveLength(4);
    expect(await invitationState(code)).toEqual({ used: false, reserved: 1 });
  });
});

describe("Supabase Auth の結果（D-051）", () => {
  it("すでに登録済みのメールアドレスは 400 で、招待コードは予約しない（メールを送らないため、その場で伝える）", async () => {
    const code = await (await fixtures()).invitation();
    const res = await signup(code, uniqueEmail("exists"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { fields: Record<string, string> } };
    expect(body.error.fields.email).toBe("このメールアドレスでは登録できません");
    expect(await invitationState(code)).toEqual({ used: false, reserved: 0 });
  });

  it("Supabase が使えないときは 503 で、招待コードは予約しない", async () => {
    const code = await (await fixtures()).invitation();
    const res = await signup(code, uniqueEmail("down"));
    expect(res.status).toBe(503);
    expect(await invitationState(code)).toEqual({ used: false, reserved: 0 });
  });

  it("ログインのトークンを作れないときは 503。作った利用者は消し、招待コードは予約しない", async () => {
    const code = await (await fixtures()).invitation();
    const before = await supabaseLog();
    const res = await signup(code, uniqueEmail("linkdown"));
    expect(res.status).toBe(503);
    expect(await invitationState(code)).toEqual({ used: false, reserved: 0 });
    expect((await supabaseLog()).deletedUsers.length).toBe(before.deletedUsers.length + 1);
  });
});

describe("入力の確かめ", () => {
  it("利用規約に同意していない、または古い版なら 400", async () => {
    const code = await (await fixtures()).invitation();
    expect((await signup(code, uniqueEmail(), { agreeToTerms: false })).status).toBe(400);
    expect((await signup(code, uniqueEmail(), { termsVersion: "2026-01" })).status).toBe(400);
  });

  it("メールアドレスの形でなければ 400", async () => {
    const code = await (await fixtures()).invitation();
    expect((await signup(code, "not-an-email")).status).toBe(400);
  });

  it("使えない地域なら 400 で、招待コードは予約しない", async () => {
    const code = await (await fixtures()).invitation();
    const res = await signup(code, uniqueEmail(), { regionId: crypto.randomUUID() });
    expect(res.status).toBe(400);
    expect(await invitationState(code)).toEqual({ used: false, reserved: 0 });
  });

  it("新規登録を止めているときは 422（縮退運転、NFR-AV-07）", async () => {
    const db = await admin();
    await db.query("update app.service_switches set is_enabled = false where key = 'signup'");
    try {
      const res = await signup(await (await fixtures()).invitation(), uniqueEmail());
      expect(await errorCode(res)).toBe("signup_paused");
    } finally {
      await db.query("update app.service_switches set is_enabled = true where key = 'signup'");
    }
  });
});

describe("家庭を作る", () => {
  async function started() {
    const code = await (await fixtures()).invitation();
    const email = uniqueEmail();
    await signup(code, email);
    return { code, token: await makeToken((await authUserIdOf(email))!) };
  }

  it("登録を始めていない利用者は 403", async () => {
    const res = await call("/v1/households", {
      method: "POST",
      token: await makeToken(crypto.randomUUID()),
      body: { displayName: "x", pin: "1234" },
    });
    expect(await errorCode(res)).toBe("signup_not_found");
  });

  it("登録の期限（3日）が切れていたら 403", async () => {
    const { code, token } = await started();
    await (await admin()).query(
      `update app.signups set expires_at = now() - interval '1 second', created_at = now() - interval '4 days'
        where invitation_id = (select id from app.invitations where code = $1)`,
      [code],
    );
    const res = await call("/v1/households", { method: "POST", token, body: { displayName: "x", pin: "1234" } });
    expect(await errorCode(res)).toBe("signup_not_found");
  });

  it("2回目は 409。家庭は1つだけ", async () => {
    const { token } = await started();
    const body = { displayName: "うみのおうち", pin: "1234" };
    expect((await call("/v1/households", { method: "POST", token, body })).status).toBe(201);
    const again = await call("/v1/households", { method: "POST", token, body });
    expect(again.status).toBe(409);
  });

  it("表示名は20文字まで、PIN は4桁の数字", async () => {
    const { token } = await started();
    const long = await call("/v1/households", { method: "POST", token, body: { displayName: "あ".repeat(21), pin: "1234" } });
    expect(long.status).toBe(400);
    const pin = await call("/v1/households", { method: "POST", token, body: { displayName: "あ", pin: "12a4" } });
    expect(pin.status).toBe(400);
    const ok = await call("/v1/households", { method: "POST", token, body: { displayName: "あ".repeat(20), pin: "1234" } });
    expect(ok.status).toBe(201);
  });
});
