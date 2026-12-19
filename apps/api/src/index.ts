import { createApp } from "./app";
import type { Env } from "./env";
import { productionDeps, runScheduled } from "./jobs";

const app = createApp();

export default {
  fetch: app.fetch,
  /** 定期実行（Cron Triggers。11 §5.6、ADR-05） */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      runScheduled(controller.cron, env, productionDeps(env)).then((result) =>
        // 件数だけを残す（個人の情報は入れない）
        console.log("job_done", controller.cron, JSON.stringify(result)),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
