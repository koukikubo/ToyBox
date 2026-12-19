import { describe, expect, it } from "vitest";
import { admin, call, enterParentMode, errorCode, newFamily, type TestFamily } from "./support";

/** アプリの中の通知（D-051） */

async function addNotification(fam: TestFamily, template: string, minutesAgo: number) {
  const { rows } = await (await admin()).query<{ id: string }>(
    `insert into app.notification_outbox (guardian_id, template, payload, created_at)
     values ($1, $2, $3::jsonb, now() - make_interval(mins => $4::int)) returning id`,
    [fam.guardianId, template, JSON.stringify({ exchangeId: "11111111-2222-4333-8444-555555555555" }), minutesAgo],
  );
  return rows[0].id;
}

type ListBody = {
  items: { id: string; title: string; body: string; path: string; read: boolean }[];
  nextCursor: string | null;
  unreadCount: number;
};

async function list(fam: TestFamily, key: string, query = "") {
  const res = await call(`/v1/notifications${query}`, { token: fam.token, parentKey: key });
  expect(res.status).toBe(200);
  return (await res.json()) as ListBody;
}

describe("通知の一覧（GET /v1/notifications）", () => {
  it("新しい順に、見出し・本文・開く場所を返す。知らない種類は出さない。ほかの家庭の通知は見えない", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const older = await addNotification(fam, "exchange_established", 10);
    const newer = await addNotification(fam, "new_message", 1);
    await addNotification(fam, "no_such_template", 5);
    await addNotification(other, "new_message", 1);

    const body = await list(fam, await enterParentMode(fam));
    expect(body.items.map((i) => i.id)).toEqual([newer, older]);
    expect(body.items[0]).toMatchObject({
      title: "新しいメッセージがあります",
      path: "/parent/exchange/?id=11111111-2222-4333-8444-555555555555",
      read: false,
    });
    expect(body.unreadCount).toBe(3);
  });

  it("続きの位置（cursor）で、次のページを読める", async () => {
    const fam = await newFamily();
    for (let i = 0; i < 3; i++) await addNotification(fam, "exchange_completed", i + 1);
    const key = await enterParentMode(fam);
    const first = await list(fam, key, "?limit=2");
    expect(first.items).toHaveLength(2);
    const second = await list(fam, key, `?limit=2&cursor=${first.nextCursor}`);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });

  it("子供の画面からは見られない（403）。未読の数だけは /v1/me で分かる", async () => {
    const fam = await newFamily();
    await addNotification(fam, "exchange_completed", 1);
    expect(await errorCode(await call("/v1/notifications", { token: fam.token }))).toBe("parent_mode_required");
    const me = (await (await call("/v1/me", { token: fam.token })).json()) as { unreadNotifications: number };
    expect(me.unreadNotifications).toBe(1);
  });
});

describe("読んだことにする（POST /v1/notifications/read）", () => {
  it("指定した通知だけ・すべて。ほかの家庭の通知の ID を指定しても何もしない", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const a = await addNotification(fam, "exchange_completed", 2);
    await addNotification(fam, "exchange_completed", 1);
    const others = await addNotification(other, "exchange_completed", 1);
    const key = await enterParentMode(fam);

    const one = await call("/v1/notifications/read", { method: "POST", token: fam.token, parentKey: key, body: { ids: [a, others] } });
    expect(await one.json()).toEqual({ unreadCount: 1 });
    expect((await list(fam, key)).items.find((i) => i.id === a)?.read).toBe(true);
    const otherRow = await (await admin()).query("select read_at from app.notification_outbox where id = $1", [others]);
    expect(otherRow.rows[0].read_at).toBeNull();

    const all = await call("/v1/notifications/read", { method: "POST", token: fam.token, parentKey: key, body: { all: true } });
    expect(await all.json()).toEqual({ unreadCount: 0 });
  });

  it("ID が空・51件以上・形が違うときは 400", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const post = (body: unknown) => call("/v1/notifications/read", { method: "POST", token: fam.token, parentKey: key, body });
    expect((await post({ ids: [] })).status).toBe(400);
    expect((await post({ ids: Array.from({ length: 51 }, () => crypto.randomUUID()) })).status).toBe(400);
    expect((await post({ ids: ["x"] })).status).toBe(400);
    expect((await post({ all: false })).status).toBe(400);
  });
});
