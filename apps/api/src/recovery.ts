import { z } from "zod";
import { readJson, type Ctx } from "./context";
import { ApiError, errors } from "./errors";
import { hashRecoveryCode, verifyRecoveryCode } from "./parent-key";
import { issueLoginToken, removePasskeys } from "./supabase-admin";
import { limitByClient } from "./rate-limit";

/**
 * 復旧コード（D-051）。パスキーをなくしたときに、メールアドレスと一緒に入れてログインし直す。
 * 見まちがえやすい文字（0・O・1・I・L・U）を除いた30文字から20文字（約98ビット）。
 * 当てずっぽうで当たらない長さにする。試しの繰り返しは、接続元ごとの回数の制限で止める（D-062）。
 */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 20;

/** 見まちがえやすい文字を除いた文字から、偏りなく length 文字を選ぶ（招待コードでも使う） */
export function randomCode(length: number): string {
  const chars: string[] = [];
  // 偏りが出ないよう、文字の数の倍数に収まる値だけを使う
  const limit = 256 - (256 % ALPHABET.length);
  while (chars.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < limit && chars.length < length) chars.push(ALPHABET[b % ALPHABET.length]);
    }
  }
  return chars.join("");
}

/** 5文字ずつハイフンで区切った形（例：K7M2P-…）で返す */
export function newRecoveryCode(): string {
  return (randomCode(CODE_LENGTH).match(/.{5}/g) as string[]).join("-");
}

/** 入力をそろえる（小文字・空白・ハイフンを許す）。形が違えば null */
export function normalizeRecoveryCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== CODE_LENGTH || [...s].some((ch) => !ALPHABET.includes(ch))) return null;
  return (s.match(/.{5}/g) as string[]).join("-");
}

const recoverySchema = z.object({
  email: z.email("メールアドレスを確かめてください").max(254),
  recoveryCode: z.string().max(40),
});

/**
 * ログインし直す（D-051）。メールアドレスと復旧コードが合えば：
 * - 1回だけのログインのトークンを返す（画面はそれでログインし、新しいパスキーを登録する）
 * - 前のパスキーをすべて消す（なくした端末で使えないようにする）
 * - 新しい復旧コードを返す（使った復旧コードは使えなくなる）
 * - 保護者モードを終わらせる
 * どちらかが違うとき・退会したときは、同じエラーを返す（登録の有無を知られないため）。
 */
export async function recoverAccount(c: Ctx) {
  const input = await readJson(c, recoverySchema);
  const { db, now } = c.var;
  const email = input.email.trim().toLowerCase();
  const code = normalizeRecoveryCode(input.recoveryCode);
  // 接続元ごとに数える（D-062。コードは当てずっぽうでは当たらない長さだが、試しの繰り返しを止める）
  await limitByClient(c, "recovery");

  await db.query("begin");
  let result: { tokenHash: string; recoveryCode: string } | ApiError;
  try {
    result = await recover(c, email, code, now);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  await db.query(result instanceof ApiError ? "rollback" : "commit");
  if (result instanceof ApiError) throw result;
  return c.json(result);
}

async function recover(c: Ctx, email: string, code: string | null, now: Date) {
  const { db } = c.var;
  const { rows } = await db.query<{ id: string; auth_user_id: string | null; recovery_code_hash: string | null }>(
    `select g.id, g.auth_user_id, g.recovery_code_hash
       from app.guardians g join app.households h on h.id = g.household_id
      where lower(g.email) = $1 and h.status <> 'withdrawn'
      for update of g`,
    [email],
  );
  const g = rows[0];
  const secret = c.env.PARENT_MODE_SECRET;
  if (
    !g ||
    !g.auth_user_id ||
    !g.recovery_code_hash ||
    !code ||
    !(await verifyRecoveryCode(secret, g.id, code, g.recovery_code_hash))
  ) {
    return errors.recoveryFailed();
  }

  const tokenHash = await issueLoginToken(c.env, email);
  if (!tokenHash) return errors.unavailable();
  if (!(await removePasskeys(c.env, g.auth_user_id))) return errors.unavailable();

  const recoveryCode = newRecoveryCode();
  await db.query(
    `update app.guardians
        set recovery_code_hash = $2, parent_mode_session_id = null, parent_mode_expires_at = null, updated_at = $3
      where id = $1`,
    [g.id, await hashRecoveryCode(secret, g.id, recoveryCode), now],
  );
  return { tokenHash, recoveryCode };
}
