import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

const WORKER_FIRST = ["/api/*", "/mcp", "/b/*", "/claim/*", "/skill.md", "/llms.txt", "/openapi.json"];

export default defineConfig(({ mode }) => {
  const production = (mode ?? "production") === "production";
  return {
    accountId: "5d7aa603ebe193d63efb09a759c0c3ed",
    worker: {
      name: production ? "whiteboard" : "whiteboard-staging",
      entrypoint,
      compatibilityDate: "2026-10-28",
      domains: production ? ["whiteboard.construct.computer"] : [],
      workersDev: !production,
      assets: { notFoundHandling: "single-page-application", runWorkerFirst: WORKER_FIRST },
      exports: {
        Board: exports.durableObject({ storage: "sqlite" }),
        Gate: exports.durableObject({ storage: "sqlite" })
      },
      env: {
        ASSETS: bindings.assets(),
        ENVIRONMENT: bindings.text(mode ?? "production")
      },
      observability: { enabled: true, redactQueryString: true, logs: { enabled: true, invocationLogs: true } }
    }
  };
});
