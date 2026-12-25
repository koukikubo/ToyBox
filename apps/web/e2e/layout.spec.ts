import { MAX_ITEMS_PER_SIDE } from "@toy/shared";
import { API, CHILD, expect, mockApi, signIn, test } from "./support";

// パソコンでは保護者の画面を広く使い、一覧を複数の列に並べる（D-069）
const items = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ listingId: `${p}${i}`, name: `おもちゃ${p}${i}`, coverImageUrl: `${API}/images/${p}${i}` }));
const exchange = (id: string) => ({
  id,
  role: "requester",
  status: "pending_partner_child",
  actions: ["cancel"],
  requesterChild: { id: CHILD.id, nickname: "たろう", avatar: "lion", ageBand: "9-12" },
  partnerChild: { nickname: "はると", avatar: "panda", ageBand: "6-8" },
  give: items(MAX_ITEMS_PER_SIDE, "g"),
  get: items(MAX_ITEMS_PER_SIDE, "t"),
  otherHousehold: { displayName: "さとう家" },
  endReason: null,
  stepDeadlineAt: "2027-01-10T00:00:00Z",
  establishedAt: null,
  endedAt: null,
  createdAt: "2026-12-20T00:00:00Z",
  receipt: { mine: false, other: false },
});

test("パソコンでは進行中の交換を3列に並べ、いちばん多い3対3の交換でも写真がカードからはみ出さない", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, { parentKey: true });
  await mockApi(page, { "GET /v1/exchanges": { body: { items: [exchange("e1"), exchange("e2"), exchange("e3")], nextCursor: null } } });
  await page.goto("/parent/");
  const cards = page.locator(".toy-card").filter({ hasText: "さとう家" });
  await expect(cards).toHaveCount(3);
  // 3枚とも同じ高さの行に並ぶ（3列）
  const tops = await Promise.all((await cards.all()).map(async (c) => Math.round((await c.boundingBox())!.y)));
  expect(new Set(tops).size).toBe(1);
  const card = cards.first();
  const box = (await card.boundingBox())!;
  for (const name of [...items(MAX_ITEMS_PER_SIDE, "g"), ...items(MAX_ITEMS_PER_SIDE, "t")].map((i) => i.name)) {
    const b = (await card.getByRole("img", { name }).boundingBox())!;
    // カードの内側の余白（16px）にも、はみ出さない
    expect(b.x + b.width, `${name} がカードの内側に収まる`).toBeLessThanOrEqual(box.x + box.width - 16);
  }
});

test("子供の画面は、パソコンでもスマホの幅の列のまま", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, { childId: CHILD.id });
  await mockApi(page);
  await page.goto("/child/");
  await expect(page.getByRole("heading", { name: "おもちゃを さがそう" })).toBeVisible();
  const w = await page.locator(".phone-column").first().evaluate((e) => e.getBoundingClientRect().width);
  expect(w).toBeLessThanOrEqual(448);
});
