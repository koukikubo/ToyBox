"use client";

import type { CatchphraseKey, EndReason, ExchangeStatus, ListingStatus, ThanksPhrase, ThanksStamp, ToyCondition } from "@toy/shared";
import { PARENT_MODE_MINUTES } from "@toy/shared";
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
/** 保護者モードで最後に API を使った時刻（画面の側でも30分で閉じるため） */
const PARENT_SEEN = "toy.parentSeen";
const CHILD_ID = "toy.childId";

function store(kind: "session" | "local") {
  try {
    return kind === "session" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
}

/** 保護者モードの期限が切れたときに出す合図（lib/account.tsx が受け取る） */
export const PARENT_MODE_EXPIRED = "toy:parent-mode-expired";

export const parentKey = {
  get: () => store("session")?.getItem(PARENT_KEY) ?? null,
  set: (v: string) => {
    store("session")?.setItem(PARENT_KEY, v);
    parentKey.touch();
  },
  clear: () => {
    store("session")?.removeItem(PARENT_KEY);
    store("session")?.removeItem(PARENT_SEEN);
  },
  /** 保護者モードで API を使った（サーバーの期限も延びる） */
  touch: () => store("session")?.setItem(PARENT_SEEN, String(Date.now())),
  /** 最後に使ってから、サーバーの期限（30分）を過ぎたか */
  idleTooLong: () => {
    const seen = Number(store("session")?.getItem(PARENT_SEEN) ?? 0);
    return Date.now() - seen >= PARENT_MODE_MINUTES * 60 * 1000;
  },
};

export const childMode = {
  get: () => store("local")?.getItem(CHILD_ID) ?? null,
  set: (v: string) => store("local")?.setItem(CHILD_ID, v),
  clear: () => store("local")?.removeItem(CHILD_ID),
};

type Options = {
  method?: string;
  body?: unknown;
  /** JSON にせず、そのまま送る（写真） */
  raw?: Blob;
  headers?: Record<string, string>;
  auth?: boolean;
};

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
  if (opts.raw) headers.set("Content-Type", opts.raw.type || "application/octet-stream");
  else if (opts.body !== undefined) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${config.apiUrl}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });
  } catch {
    throw new ApiError(0, "network", "つながりませんでした。電波のよいところで、もう一度ためしてください");
  }
  if (res.ok && headers.has("X-Parent-Mode")) parentKey.touch();
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; fields?: Record<string, string> } } | null;
  if (!res.ok) {
    const e = data?.error;
    if (e?.code === "parent_mode_required" && parentKey.get()) {
      // 保護者モードの期限が切れた。鍵を消し、ログインの状態を読み直して PIN の画面を出す
      parentKey.clear();
      window.dispatchEvent(new Event(PARENT_MODE_EXPIRED));
    }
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

export type Category = { id: string; name: string };
export type ListingCard = {
  id: string;
  name: string;
  nameReading?: string;
  catchphrase?: CatchphraseKey | null;
  availableUntil?: string | null;
  categoryId: string; condition: ToyCondition; coverImageUrl: string | null; createdAt: string };
export type Page<T> = { items: T[]; nextCursor: string | null };

/** 続きのページも順に読んで、全部をまとめて返す。条件で絞った一覧（数が限られるもの）にだけ使う */
export async function apiAll<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const r: Page<T> = await api<Page<T>>(cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path);
    all.push(...r.items);
    cursor = r.nextCursor;
  } while (cursor);
  return all;
}
export type MyListing = ListingCard & {
  status: ListingStatus;
  publishedAt: string | null;
  /** 「すき」と「こうかんしたい」の数（D-059 ②）。自分の家庭の出品だけ */
  favoriteCount: number;
  requestCount: number;
  child: { id: string; nickname: string };
};
/** 自分に届いた「ありがとう」（D-059 ③） */
export type ThanksReceived = {
  total: number;
  items: { stamp: ThanksStamp; phrase: ThanksPhrase; from: { nickname: string; avatar: string }; createdAt: string }[];
};
export type ListingDetail = {
  id: string;
  name: string;
  nameReading?: string;
  catchphrase?: CatchphraseKey | null;
  availableUntil?: string | null;
  category: Category;
  condition: ToyCondition;
  description: string;
  status: ListingStatus;
  isMine: boolean;
  images: { url: string; width: number; height: number }[];
  child: { id?: string; nickname: string; avatar: string; ageBand: string | null };
  isFavorite?: boolean;
};
export type ExchangeItem = { listingId: string; name: string; nameReading?: string; coverImageUrl: string | null };
/** 交換（子供の画面に見せる項目だけ。D-049） */
export type ChildExchange = {
  id: string;
  role: "requester" | "partner";
  status: ExchangeStatus;
  requesterChild: { id?: string; nickname: string; avatar: string; ageBand: string | null };
  partnerChild: { id?: string; nickname: string; avatar: string; ageBand: string | null };
  give: ExchangeItem[];
  get: ExchangeItem[];
  actions: string[];
  /** 自分の側が「ありがとう」を送ったか（D-059 ③） */
  thanksSent?: boolean;
};

/** 同じ操作を2回送っても1回分になるようにする鍵（Idempotency-Key。11 §3.5） */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** 交換（保護者の画面。子供の画面より項目が多い。11 §5.4） */
export type ParentExchange = ChildExchange & {
  otherHousehold: { displayName: string };
  endReason: EndReason | null;
  stepDeadlineAt: string | null;
  establishedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  receipt: { mine: boolean; other: boolean };
};
export type Message = { id: string; body: string; mine: boolean; sentAt: string };
export type Notification = { id: string; title: string; body: string; path: string; createdAt: string; read: boolean };
