import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 本物の PostgreSQL を使うので、1つのテストに時間がかかることがある
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
