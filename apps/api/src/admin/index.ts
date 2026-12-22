import type { AdminEnv } from "../env";
import { createAdminApp } from "./app";

/** 管理画面の Worker（toy-admin）の入口（11 §6、D-055）。wrangler.admin.jsonc */
const app = createAdminApp();

export default { fetch: app.fetch } satisfies ExportedHandler<AdminEnv>;
