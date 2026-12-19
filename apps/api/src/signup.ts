import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { pinSchema, readJson, type Ctx } from "./context";
import { ApiError, errors } from "./errors";
import { hashPin } from "./parent-key";

/** 登録の期限（D-047） */
export const SIGNUP_VALID_DAYS = 3;

const signupSchema = z.object({
  invitationCode: z.string().trim().min(8).max(32),
  email: z.email("メールアドレスを確かめてください").max(254),
  regionId: z.uuid(),
  termsVersion: z.string().min(1).max(20),
  agreeToTerms: z.literal(true, "利用規約への同意が必要です"),
});

/**
 * 登録を始める（11 §2.2、§2.7、FR-001, 002, 006）。
 * 招待コードを予約し、Supabase Auth から招待のメールを送る。
 * 招待コードが正しくない・使用済み・期限切れ・ほかの人が登録中のときは、同じエラーを返す。
 */
export async function startSignup(c: Ctx) {
  const input = await readJson(c, signupSchema);
  const { db, now } = c.var;
  if (input.termsVersion !== c.env.TERMS_VERSION) {
    throw errors.invalid({ termsVersion: "最新の利用規約に同意してください" });
  }
  const email = input.email.trim().toLowerCase();

  // 縮退運転で新規登録を止めているとき（FR-085、NFR-AV-07）
  const sw = await db.query<{ is_enabled: boolean }>("select is_enabled from app.service_switches where key = 'signup'");
  if (sw.rows[0] && !sw.rows[0].is_enabled) throw errors.signupPaused();

  await db.query("begin");
  let result: Awaited<ReturnType<typeof reserveAndInvite>>;
  try {
    result = await reserveAndInvite(c, input.invitationCode, input.regionId, email, now);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  // 招待のメールを送れたときだけ予約を残す。それ以外は取り消す
  await db.query(result === "invited" ? "commit" : "rollback");
  if (result instanceof ApiError) throw result;
  // メールアドレスがすでに登録済みでも、同じ応答にする（登録の有無を知られないため）
  return c.json({ status: "invited" }, 202);
}

async function reserveAndInvite(
  c: Ctx,
  code: string,
  regionId: string,
  email: string,
  now: Date,
): Promise<"invited" | "not_invited" | ApiError> {
  const { db } = c.var;
  // 招待コードの行をロックし、同じコードの同時の登録は先の1人だけにする（D-047）
  const inv = await db.query<{ id: string }>(
    "select id from app.invitations where code = $1 and used_at is null and expires_at > $2 for update",
    [code, now],
  );
  const invitation = inv.rows[0];
  if (!invitation) return errors.invitationInvalid();
  const busy = await db.query(
    "select 1 from app.signups where invitation_id = $1 and completed_at is null and expires_at > $2",
    [invitation.id, now],
  );
  if (busy.rowCount) return errors.invitationInvalid();

  const region = await db.query("select 1 from app.regions where id = $1 and is_active", [regionId]);
  if (!region.rowCount) return errors.invalid({ regionId: "地域を選び直してください" });

  const signup = await db.query<{ id: string }>(
    `insert into app.signups (invitation_id, region_id, email, terms_version, terms_agreed_at, expires_at)
     values ($1, $2, $3, $4, $5, $5::timestamptz + make_interval(days => $6::int)) returning id`,
    [invitation.id, regionId, email, c.env.TERMS_VERSION, now, SIGNUP_VALID_DAYS],
  );

  const supabase = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${c.env.ALLOWED_ORIGIN}/signup/complete/`,
  });
  if (error || !data.user) {
    // 入力の問題（すでに登録済みのメールアドレスなど）は、予約を取り消して同じ応答にする。
    // Supabase が使えないときは、時間をおいてもらう
    const status = error?.status ?? 0;
    if (status >= 400 && status < 500) return "not_invited";
    return errors.unavailable();
  }
  await db.query("update app.signups set auth_user_id = $2 where id = $1", [signup.rows[0].id, data.user.id]);
  return "invited";
}

const householdSchema = z.object({
  displayName: z.string().trim().min(1, "表示名を入れてください").max(20, "表示名は20文字までです"),
  pin: pinSchema,
});

/**
 * 家庭と保護者を作り、登録を終える（11 §2.2、§2.7）。
 * 招待のメールからパスワードを決めた後に呼ぶ。招待コードはここで使用済みにする。
 */
export async function createHousehold(c: Ctx) {
  const input = await readJson(c, householdSchema);
  const { db, now, claims } = c.var;

  await db.query("begin");
  try {
    const existing = await db.query("select 1 from app.guardians where auth_user_id = $1", [claims.sub]);
    if (existing.rowCount) throw errors.alreadyRegistered();

    const s = await db.query<{
      id: string;
      invitation_id: string;
      region_id: string;
      email: string;
      terms_version: string;
      terms_agreed_at: Date;
    }>(
      `select id, invitation_id, region_id, email, terms_version, terms_agreed_at
         from app.signups
        where auth_user_id = $1 and completed_at is null and expires_at > $2
        for update`,
      [claims.sub, now],
    );
    const signup = s.rows[0];
    if (!signup) throw errors.signupNotFound();

    const inv = await db.query("select 1 from app.invitations where id = $1 and used_at is null for update", [
      signup.invitation_id,
    ]);
    if (!inv.rowCount) throw errors.signupNotFound();

    const h = await db.query<{ id: string }>(
      `insert into app.households (region_id, display_name, invited_by_invitation_id, created_at, updated_at)
       values ($1, $2, $3, $4, $4) returning id`,
      [signup.region_id, input.displayName, signup.invitation_id, now],
    );
    const householdId = h.rows[0].id;
    // 招待のメールのリンクからパスワードを決めたので、メールアドレスは確かめ済み
    const g = await db.query<{ id: string }>(
      `insert into app.guardians
         (household_id, email, email_verified_at, auth_user_id, terms_version, terms_agreed_at, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $3, $3) returning id`,
      [householdId, signup.email, now, claims.sub, signup.terms_version, signup.terms_agreed_at],
    );
    const guardianId = g.rows[0].id;
    await db.query("update app.guardians set pin_hash = $2 where id = $1", [
      guardianId,
      await hashPin(c.env.PARENT_MODE_SECRET, guardianId, input.pin),
    ]);
    await db.query("update app.invitations set used_at = $2 where id = $1", [signup.invitation_id, now]);
    await db.query("update app.signups set completed_at = $2 where id = $1", [signup.id, now]);
    await db.query("commit");
    return c.json({ householdId }, 201);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}
