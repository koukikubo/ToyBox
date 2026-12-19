"use client";

import { config } from "./config";
import { supabase } from "./supabase";

/** API のエラー（11 §3.3）。code で分岐し、message はそのまま利用者に見せてよい */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

/**
 * 保護者モードの鍵（11 §2.4）。タブを閉じたら消えるよう sessionStorage に置く（期限はサーバーで30分）。
 * 子供モードで使う子供の ID は、端末に残す（次に開いたときも同じ子供の画面にする）
 */
const PARENT_KEY = "toy.parentKey";
const CHILD_ID = "toy.childId";

function store(kind: "session" | "local") {
  try {
    return kind === "session" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
}

export const parentKey = {
  get: () => store("session")?.getItem(PARENT_KEY) ?? null,
  set: (v: string) => store("session")?.setItem(PARENT_KEY, v),
  clear: () => store("session")?.removeItem(PARENT_KEY),
};

export const childMode = {
  get: () => store("local")?.getItem(CHILD_ID) ?? null,
  set: (v: string) => store("local")?.setItem(CHILD_ID, v),
  clear: () => store("local")?.removeItem(CHILD_ID),
};

type Options = { method?: string; body?: unknown; headers?: Record<string, string>; auth?: boolean };

/**
 * API を呼ぶ。ログインのトークンと、保護者モードの鍵（なければ子供の ID）を付ける。
 * 失敗したら ApiError を投げる。保護者モードの鍵が切れていたら、鍵を消す（画面は PIN を求める）
 */
export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  if (opts.auth !== false) {
    const token = (await supabase().auth.getSession()).data.session?.access_token;
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const key = parentKey.get();
    const child = childMode.get();
    if (key) headers.set("X-Parent-Mode", key);
    else if (child) headers.set("X-Child-Id", child);
  }
  if (opts.body !== undefined) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${config.apiUrl}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError(0, "network", "つながりませんでした。電波のよいところで、もう一度ためしてください");
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; fields?: Record<string, string> } } | null;
  if (!res.ok) {
    const e = data?.error;
    if (e?.code === "parent_mode_required") parentKey.clear();
    throw new ApiError(res.status, e?.code ?? "unknown", e?.message ?? "うまくいきませんでした。時間をおいてためしてください", e?.fields);
  }
  return data as T;
}

/** エラーを画面に出す文にする */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const first = e.fields && Object.values(e.fields)[0];
    return first ? `${e.message}：${first}` : e.message;
  }
  return "うまくいきませんでした。時間をおいてためしてください";
}

// ---- API の応答の形（11 §5） ----

export type Child = { id: string; nickname: string; avatar: string; birthMonth: string | null };
export type Me = {
  household: { id: string; displayName: string; status: "active" | "suspended" | "withdrawn"; exchangeRestricted: boolean };
  mode: "parent" | "child";
  children: Child[];
  unreadNotifications: number;
};
export type Region = { id: string; name: string };
export type Invitation = { code: string; status: "active" | "used" | "expired"; expiresAt: string; usedAt: string | null; createdAt: string };
