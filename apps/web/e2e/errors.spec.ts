import { apiError, expect, me, mockApi, signIn, test } from "./support";

// 開いたときの読み込みに失敗したとき（docs/16_edge-cases.md F2・F3、D-066）
test.describe("読み込みに失敗したとき", () => {
  test("サーバーの不調なら、理由と「もういちど ためす」を出し、押すと読み直す", async ({ page }) => {
    await signIn(page, { parentKey: true });
    let broken = true;
    await mockApi(page, {
      "GET /v1/me": () => (broken ? { status: 500, body: apiError("internal_error", "うまくいきませんでした。時間をおいて試してください") } : { body: me("parent") }),
    });
    await page.goto("/parent/");
    await expect(page.getByText("いま つながりにくいよ")).toBeVisible();
    await expect(page.getByText("うまくいきませんでした。時間をおいて試してください")).toBeVisible();
    broken = false;
    await page.getByRole("button", { name: "もういちど ためす" }).click();
    await expect(page.getByText("やまだ家")).toBeVisible();
  });

  test("回数の制限（429）でも、止まらずに理由を出す", async ({ page }) => {
    await signIn(page, { parentKey: true });
    await mockApi(page, { "GET /v1/me": { status: 429, body: apiError("rate_limited", "回数が多すぎます。しばらくしてから試してください") } });
    await page.goto("/parent/");
    await expect(page.getByText("いま つながりにくいよ")).toBeVisible();
    await expect(page.getByText("回数が多すぎます。しばらくしてから試してください")).toBeVisible();
  });

  test("電波が切れているときも、止まらずに理由を出す", async ({ page }) => {
    await signIn(page, { parentKey: true });
    await mockApi(page, { "GET /v1/me": () => "abort" });
    await page.goto("/parent/");
    await expect(page.getByText("つながりませんでした。電波のよいところで、もう一度ためしてください")).toBeVisible();
  });

  test("ログインしていなければ、ログインの画面へ", async ({ page }) => {
    await mockApi(page);
    await page.goto("/parent/");
    await expect(page).toHaveURL(/\/login\/$/);
  });
});
