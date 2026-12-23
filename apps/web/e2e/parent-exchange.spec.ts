import { apiError, CHILD, expect, mockApi, signIn, test } from "./support";

function exchange(status: string, actions: string[]) {
  return {
    id: "e1",
    role: "requester",
    status,
    actions,
    requesterChild: { id: CHILD.id, nickname: "たろう", avatar: "lion", ageBand: "9-12" },
    partnerChild: { nickname: "はると", avatar: "panda", ageBand: "6-8" },
    give: [{ listingId: "l1", name: "ミニカー", coverImageUrl: null }],
    get: [{ listingId: "l2", name: "くまの ぬいぐるみ", coverImageUrl: null }],
    otherHousehold: { displayName: "さとう家" },
    endReason: status === "cancelled_by_requester" ? "cancelled_by_requester" : null,
    stepDeadlineAt: "2026-12-30T00:00:00Z",
    establishedAt: null,
    endedAt: null,
    createdAt: "2026-12-20T00:00:00Z",
    receipt: { mine: false, other: false },
  };
}

// 保護者の交換の画面（P-03、docs/16_edge-cases.md A3・A4）
test.describe("交換の操作", () => {
  test("承認すると、新しい状態を出す。同じ操作の2回目に備えて Idempotency-Key を付ける", async ({ page }) => {
    await signIn(page, { parentKey: true });
    const { calls } = await mockApi(page, {
      "GET /v1/exchanges/e1": { body: exchange("pending_own_parent", ["own_parent_approve", "own_parent_reject", "cancel"]) },
      "POST /v1/exchanges/e1/actions": { body: exchange("pending_partner_child", ["cancel"]) },
    });
    await page.goto("/parent/exchange/?id=e1");
    await page.getByRole("button", { name: "承認して相手に送る" }).click();
    await expect(page.getByText("相手のお子さんの返事を待っています。")).toBeVisible();
    const sent = calls.find((c) => c.method === "POST");
    expect(sent?.body).toEqual({ action: "own_parent_approve" });
    expect(sent?.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("開いたままの画面で、別のスマホが先に操作していたら、理由を出して今の状態を読み直す", async ({ page }) => {
    await signIn(page, { parentKey: true });
    let current = exchange("pending_own_parent", ["own_parent_approve", "own_parent_reject", "cancel"]);
    await mockApi(page, {
      "GET /v1/exchanges/e1": () => ({ body: current }),
      "POST /v1/exchanges/e1/actions": () => {
        // もう片方のスマホでキャンセルされていた
        current = exchange("cancelled_by_requester", []);
        return { status: 409, body: apiError("exchange_state_conflict", "この交換は、すでに別の状態になっています") };
      },
    });
    await page.goto("/parent/exchange/?id=e1");
    await page.getByRole("button", { name: "承認して相手に送る" }).click();
    await expect(page.getByText("この交換は、すでに別の状態になっています")).toBeVisible();
    await expect(page.getByRole("button", { name: "承認して相手に送る" })).toHaveCount(0);
  });

  test("却下は、押す前に確かめ、やめれば送らない", async ({ page }) => {
    await signIn(page, { parentKey: true });
    const { calls } = await mockApi(page, {
      "GET /v1/exchanges/e1": { body: exchange("pending_own_parent", ["own_parent_approve", "own_parent_reject", "cancel"]) },
    });
    await page.goto("/parent/exchange/?id=e1");
    page.once("dialog", (d) => void d.dismiss());
    await page.getByRole("button", { name: "却下する" }).click();
    await expect(page.getByRole("button", { name: "却下する" })).toBeEnabled();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  test("見られない交換（ほかの家庭のもの・ないもの）は、ないものとして出す", async ({ page }) => {
    await signIn(page, { parentKey: true });
    await mockApi(page, { "GET /v1/exchanges/e9": { status: 404, body: apiError("not_found", "見つかりません") } });
    await page.goto("/parent/exchange/?id=e9");
    await expect(page.getByRole("button", { name: "承認して相手に送る" })).toHaveCount(0);
    await expect(page.getByText("この交換は表示できません。")).toBeVisible();
  });
});
