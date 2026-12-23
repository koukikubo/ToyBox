import { apiError, CHILD, expect, me, mockApi, signIn, test } from "./support";
import type { Page } from "@playwright/test";

const recentLoginRequired = { status: 403, body: apiError("recent_login_required", "PIN を入れてください") };

async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
}

// 保護者モード（11 §2.4、D-054、D-066）
test.describe("保護者モード", () => {
  test("30分さわらなければ、画面の側でも PIN の画面に戻す（子供に渡したまま保護者の画面を見せない）", async ({ page }) => {
    await page.clock.install();
    await signIn(page, { parentKey: true });
    await mockApi(page, { "POST /v1/parent-mode": recentLoginRequired });
    await page.goto("/parent/");
    // 画面の読み込み（API の返事）が終わってから時計を進める。返事が後から届くと、そこで30分の数え直しになるため
    await expect(page.getByText("進行中の交換はありません")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.clock.fastForward("29:00");
    await expect(page.getByRole("heading", { name: "ホーム" })).toBeVisible();
    await page.clock.fastForward("02:00");
    await expect(page.getByRole("heading", { name: "保護者の確認" })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("toy.parentKey"))).toBeNull();
  });

  test("さわっていれば（API を使えば）30分の数え直しになる", async ({ page }) => {
    await page.clock.install();
    await signIn(page, { parentKey: true });
    await mockApi(page, { "POST /v1/parent-mode": recentLoginRequired });
    await page.goto("/parent/");
    await expect(page.getByText("進行中の交換はありません")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.clock.fastForward("20:00");
    // お知らせを開く（API を使う）。その返事が届いてから時計を進める
    const answered = page.waitForResponse((r) => r.url().startsWith("http://api.test/v1/notifications"));
    await page.getByRole("link", { name: /お知らせ/ }).click();
    await answered;
    await expect(page).toHaveURL(/\/parent\/notifications\/$/);
    await page.clock.fastForward("20:00");
    await expect(page.getByRole("heading", { name: "保護者の確認" })).toHaveCount(0);
  });

  test("サーバーで期限が切れていたら、次の操作で PIN の画面になる", async ({ page }) => {
    await signIn(page, { parentKey: true });
    await mockApi(page, {
      "GET /v1/me": (req) => (req.headers()["x-parent-mode"] ? { status: 403, body: apiError("parent_mode_required", "保護者モードにしてください") } : { body: me("child") }),
      "POST /v1/parent-mode": recentLoginRequired,
    });
    await page.goto("/parent/");
    await expect(page.getByRole("heading", { name: "保護者の確認" })).toBeVisible();
  });

  test("PIN が違うと理由を出し、入れ直せる", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    let tries = 0;
    await mockApi(page, {
      "POST /v1/parent-mode": (req) => {
        const body = req.postDataJSON() as { pin?: string; afterLogin?: boolean };
        if (body.afterLogin) return recentLoginRequired;
        tries++;
        return body.pin === "1234" ? { body: { parentModeKey: "parent-key", expiresInMinutes: 30 } } : { status: 403, body: apiError("pin_incorrect", "PIN が違います") };
      },
    });
    await page.goto("/parent/");
    await typePin(page, "0000");
    await expect(page.getByText("PIN が違います")).toBeVisible();
    await typePin(page, "1234");
    await expect(page.getByRole("heading", { name: "ホーム" })).toBeVisible();
    expect(tries).toBe(2);
  });
});

// 子供モード（11 §2.4、docs/16_edge-cases.md D4）
test.describe("子供モード", () => {
  test("選んでいた子供が別のスマホで消されていたら、選び直し（PIN）の画面にする", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    await mockApi(page, {
      "GET /v1/me": (req) =>
        req.headers()["x-child-id"] ? { status: 403, body: apiError("child_invalid", "子供を選び直してください") } : { body: me("child", { children: [] }) },
      "POST /v1/parent-mode": recentLoginRequired,
    });
    await page.goto("/child/");
    await expect(page.getByRole("heading", { name: "保護者の確認" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("toy.childId"))).toBeNull();
  });

  test("子供の画面から保護者の画面を開いても、PIN がなければ入れない", async ({ page }) => {
    await signIn(page, { childId: CHILD.id });
    await mockApi(page, { "POST /v1/parent-mode": recentLoginRequired });
    await page.goto("/parent/");
    await expect(page.getByRole("heading", { name: "保護者の確認" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "ホーム" })).toHaveCount(0);
  });
});
