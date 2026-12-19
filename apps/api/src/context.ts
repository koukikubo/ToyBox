import type { Context } from "hono";
import type pg from "pg";
import { z } from "zod";
import type { AuthClaims } from "./auth";
import type { Env } from "./env";
import { errors } from "./errors";

/**
 * 操作する人（11 §4.1）
 * - public：ログイン不要
 * - either：ログインのトークンだけ（保護者・子供どちらでも）
 * - parent：トークン＋保護者モードの鍵
 * - child：トークン＋子供の ID（保護者モードの鍵があるときは拒否。D-025）
 * - registering：トークンだけ。家庭はまだない（登録の途中。11 §2.7）
 */
export type Who = "public" | "either" | "parent" | "child" | "registering";

export type Session = {
  claims: AuthClaims;
  guardianId: string;
  householdId: string;
  householdStatus: string;
  isParentMode: boolean;
  /** 子供モードの操作のときの子供 */
  childId?: string;
};

type Vars = { db: pg.Client; now: Date; claims: AuthClaims; session: Session };
export type AppEnv = { Bindings: Env; Variables: Vars };
export type Ctx = Context<AppEnv>;

export type RouteSpec = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  who: Who;
  /** 停止中・退会した家庭でも呼べる（自分の状態を知るため） */
  allowInactive?: boolean;
  handler: (c: Ctx) => Promise<Response>;
};

export async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw errors.invalid({ body: "JSON で送ってください" });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "body"] = issue.message;
    throw errors.invalid(fields);
  }
  return parsed.data;
}

export function addMinutes(d: Date, minutes: number) {
  return new Date(d.getTime() + minutes * 60_000);
}

export const pinSchema = z.string().regex(/^\d{4}$/, "4桁の数字にしてください");
