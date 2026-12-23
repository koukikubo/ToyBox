import { test as base, expect, type Page, type Request, type Route } from "@playwright/test";
import { deflateSync } from "node:zlib";

/**
 * 画面のテストの道具。ログインした状態をつくり、API の応答をまねる。
 * API の場所は playwright.config.ts の NEXT_PUBLIC_API_URL（http://api.test）。
 */
export const API = "http://api.test";

export type Mode = "parent" | "child";

export const CHILD = { id: "11111111-1111-4111-8111-111111111111", nickname: "たろう", avatar: "lion", birthMonth: "2016-05" };

export function me(mode: Mode, extra: Record<string, unknown> = {}) {
  return {
    household: { id: "h1", displayName: "やまだ家", status: "active", exchangeRestricted: false },
    mode,
    children: [CHILD],
    unreadNotifications: 0,
    ...extra,
  };
}

/** API のエラーの形（11 §4） */
export function apiError(code: string, message: string, fields?: Record<string, string>) {
  return { error: { code, message, ...(fields && { fields }) } };
}

type Reply = { status?: number; body?: unknown } | ((req: Request) => { status?: number; body?: unknown } | "abort");
/** "GET /v1/me" のように、メソッドとパスで応答を決める */
export type Handlers = Record<string, Reply>;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
  "content-type": "application/json",
};

/** ログイン済みにして、保護者モードの鍵や子供の ID を置く */
export async function signIn(page: Page, opts: { parentKey?: boolean; childId?: string | null } = {}) {
  const session = {
    access_token: "header.payload.signature",
    refresh_token: "r",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "u1", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  };
  await page.addInitScript(
    ([s, parentKey, childId]) => {
      // 開き直したときに上書きしない（テストの途中で消したものを戻さない）
      if (sessionStorage.getItem("e2e.started")) return;
      sessionStorage.setItem("e2e.started", "1");
      localStorage.setItem("sb-sb-auth-token", JSON.stringify(s));
      if (childId) localStorage.setItem("toy.childId", childId as string);
      if (parentKey) sessionStorage.setItem("toy.parentKey", "parent-key");
    },
    [session, opts.parentKey ?? false, opts.childId ?? null] as const,
  );
}

/**
 * API の応答をまねる。handlers にないものは、ふつうの応答（空の一覧など）を返す。
 * 返り値の calls に、届いた要求が順に入る。
 */
export async function mockApi(page: Page, handlers: Handlers = {}) {
  const calls: { method: string; path: string; body: unknown; headers: Record<string, string> }[] = [];
  await page.route(`${API}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }
    calls.push({ method: req.method(), path: url.pathname, body, headers: req.headers() });
    const reply = handlers[`${req.method()} ${url.pathname}`] ?? defaultReply(req, url);
    const r = typeof reply === "function" ? reply(req) : reply;
    if (r === "abort") return route.abort("internetdisconnected");
    if (r.status === 204) return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({ status: r.status ?? 200, headers: CORS, body: JSON.stringify(r.body ?? {}) });
  });
  return { calls };
}

function defaultReply(req: Request, url: URL): { status?: number; body?: unknown } {
  const path = url.pathname;
  if (path === "/v1/me") return { body: me(req.headers()["x-parent-mode"] ? "parent" : "child") };
  if (path === "/v1/categories") return { body: { items: [{ id: "k1", name: "のりもの" }], prohibitedItems: [] } };
  if (path === "/v1/thanks") return { body: { total: 0, items: [] } };
  if (path.startsWith("/images/")) return { body: {} };
  return { body: { items: [], nextCursor: null } };
}

/** 画面が受け取れる小さな PNG（無地） */
export function pngImage(size = 64): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8bit
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0xc8)]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 画面の中で起きた JavaScript のエラーを集め、テストの終わりに無いことを確かめる */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await use(errors);
      expect(errors, "画面の中でエラーが起きていない").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
