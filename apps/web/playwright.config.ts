import { defineConfig, devices } from "@playwright/test";

/**
 * 画面のテスト（13 §4）。静的に書き出した画面を、まねた API の応答で動かす。
 * 本物の API・DB・ログインの仕組みには、つながない（それぞれのテストは apps/api にある）。
 *
 * 画面は、テスト用の値（API の場所など）で書き出してから、e2e/serve.mjs で配る。
 * ブラウザは CI では `npx playwright install --with-deps chromium` で入れる。
 * 入れずに手元のブラウザを使うときは、PW_CHROMIUM_PATH にその場所を入れる。
 */
const PORT = 8790;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices["iPhone 13"],
    // iPhone の設定は WebKit だが、Chromium だけで動かす（CI で入れるブラウザを1つにする）
    browserName: "chromium",
    defaultBrowserType: "chromium",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
    trace: "off",
  },
  webServer: {
    command: `npx next build && node e2e/serve.mjs ${PORT}`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      NEXT_PUBLIC_API_URL: "http://api.test",
      NEXT_PUBLIC_SUPABASE_URL: "http://sb.test",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test",
    },
  },
});
