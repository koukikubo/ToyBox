import type { Page } from "@playwright/test";
import { apiError, CHILD, expect, mockApi, pngImage, signIn, test, type Handlers } from "./support";

const IMAGE_ID = "22222222-2222-4222-8222-222222222222";
const upload: Handlers = { "POST /v1/images": { status: 201, body: { imageId: IMAGE_ID, url: "http://api.test/images/x" } } };

/** 写真 → なまえ → なかま → ようす まで進める */
async function fillUntilCondition(page: Page, name: string, condition: RegExp) {
  await page.goto("/child/new/");
  await page.locator("input[type=file]").setInputFiles({ name: "toy.png", mimeType: "image/png", buffer: pngImage() });
  await expect(page.getByRole("button", { name: "しゃしん 1 を けす" })).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "つぎへ" }).click();
  await page.locator("input.toy-input").first().fill(name);
  await page.getByRole("button", { name: "つぎへ" }).click();
  await page.getByRole("button", { name: /のりもの/ }).click();
  await page.getByRole("button", { name: "つぎへ" }).click();
  await page.getByRole("button", { name: condition }).click();
  await page.getByRole("button", { name: "つぎへ" }).click();
}

async function confirmAndSend(page: Page) {
  await page.getByRole("button", { name: "つぎへ" }).click();
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "おうちのひとに みてもらう" }).click();
}

// 子供の「だす」（C-04、D-058、D-059、D-066）
test.describe("おもちゃを だす", () => {
  test("ひとことは、おもちゃの ようすに合うものだけ選べ、選んだものを送る", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    const { calls } = await mockApi(page, { ...upload, "POST /v1/listings": { status: 201, body: { id: "l1" } } });
    await fillUntilCondition(page, "ミニカー", /つかったあとが ある/);
    await expect(page.getByRole("button", { name: "【ほぼ しんぴん！】" })).toBeDisabled();
    await page.getByRole("button", { name: "【はこも ついてるよ！】" }).click();
    await confirmAndSend(page);
    await expect(page.getByText("おうちのひとに みてもらおう")).toBeVisible();
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/listings")?.body as Record<string, unknown>;
    expect(sent).toMatchObject({ imageIds: [IMAGE_ID], name: "ミニカー", condition: "used", catchphrase: "with_box" });
  });

  test("写真が古くて使えないと言われたら、子供向けの言葉で知らせる", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    await mockApi(page, {
      ...upload,
      "POST /v1/listings": { status: 400, body: apiError("invalid_request", "入力を確かめてください", { imageIds: "しゃしんを もういちど えらんでね" }) },
    });
    await fillUntilCondition(page, "ミニカー", /きれい/);
    await confirmAndSend(page);
    await expect(page.getByText(/しゃしんを もういちど えらんでね/)).toBeVisible();
    await expect(page.getByText("おうちのひとに みてもらおう")).toHaveCount(0);
  });

  test("使ってはいけない言葉は、送る前にその場で止める", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    const { calls } = await mockApi(page, upload);
    await page.goto("/child/new/");
    await page.locator("input[type=file]").setInputFiles({ name: "toy.png", mimeType: "image/png", buffer: pngImage() });
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "つぎへ" }).click();
    await page.locator("input.toy-input").first().fill("し ね");
    await page.getByRole("button", { name: "つぎへ" }).click();
    await expect(page.getByRole("button", { name: /のりもの/ })).toHaveCount(0);
    expect(calls.some((c) => c.path === "/v1/listings")).toBe(false);
  });
});

const completed = {
  id: "e1",
  role: "requester",
  status: "completed",
  actions: [],
  thanksSent: false,
  requesterChild: { id: CHILD.id, nickname: "たろう", avatar: "lion", ageBand: "9-12" },
  partnerChild: { nickname: "はると", avatar: "panda", ageBand: "6-8" },
  give: [{ listingId: "l1", name: "ミニカー", coverImageUrl: null }],
  get: [{ listingId: "l2", name: "くまの ぬいぐるみ", coverImageUrl: null }],
};

async function openThanks(page: Page, reply: Handlers[string]) {
  await signIn(page, { childId: CHILD.id });
  const mock = await mockApi(page, {
    "GET /v1/exchanges": (req) => ({ body: { items: new URL(req.url()).searchParams.get("state") === "ended" ? [completed] : [], nextCursor: null } }),
    "POST /v1/exchanges/e1/thanks": reply,
  });
  await page.goto("/child/inbox/");
  await page.getByRole("button", { name: /はるとに ありがとうを おくる/ }).click();
  return mock;
}

// ありがとう（D-059 ③）
test.describe("ありがとう", () => {
  test("スタンプとことばを選ぶまで送れず、送ると「おくったよ」になる", async ({ page }) => {
    const { calls } = await openThanks(page, { status: 201, body: {} });
    const send = page.getByRole("button", { name: "おくる", exact: true });
    await expect(send).toBeDisabled();
    await page.getByRole("button", { name: "💖" }).click();
    await expect(send).toBeDisabled();
    await page.getByRole("button", { name: "だいじに するね" }).click();
    await send.click();
    await expect(page.getByText("ありがとうを おくったよ")).toBeVisible();
    expect(calls.find((c) => c.path === "/v1/exchanges/e1/thanks")?.body).toEqual({ stamp: "heart", phrase: "take_care" });
  });

  test("別のスマホで送ったあとだったら、そのことを知らせる", async ({ page }) => {
    await openThanks(page, { status: 409, body: apiError("thanks_already_sent", "ありがとうは、もう おくったよ") });
    await page.getByRole("button", { name: "🌟" }).click();
    await page.getByRole("button", { name: "ありがとう！" }).click();
    await page.getByRole("button", { name: "おくる", exact: true }).click();
    await expect(page.getByText("ありがとうは、もう おくったよ")).toBeVisible();
  });
});
