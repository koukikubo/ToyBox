import { apiError, expect, mockApi, test } from "./support";

// だれでも登録できる（D-068）。招待コードは聞かない
test("はじめての登録：招待コードは聞かず、メールアドレス・地域・同意だけを送る", async ({ page }) => {
  const { calls } = await mockApi(page, {
    "GET /v1/regions": { body: { items: [{ id: "33333333-3333-4333-8333-333333333333", name: "試験の地域" }] } },
    "POST /v1/signup": { status: 400, body: apiError("invalid_request", "入力を確かめてください", { email: "このメールアドレスでは登録できません" }) },
  });
  await page.goto("/");
  await page.getByRole("link", { name: "はじめての登録" }).click();
  await expect(page.getByText("招待コード")).toHaveCount(0);
  await page.getByLabel(/メールアドレス/).fill("parent@example.com");
  await page.getByRole("combobox").selectOption({ label: "試験の地域" });
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: /登録|次へ|すすむ/ }).click();
  await expect(page.getByText("このメールアドレスでは登録できません")).toBeVisible();
  const sent = calls.find((c) => c.path === "/v1/signup")?.body as Record<string, unknown>;
  expect(sent).toMatchObject({ email: "parent@example.com", regionId: "33333333-3333-4333-8333-333333333333", agreeToTerms: true });
  expect(sent).not.toHaveProperty("invitationCode");
});
