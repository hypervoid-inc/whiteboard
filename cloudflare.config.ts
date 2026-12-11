import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

const WORKER_FIRST = ["/api/*", "/mcp", "/mcp/*", "/b/*", "/claim/*", "/skill.md", "/llms.txt", "/openapi.json", "/runner.sh", "/setup/*", "/oauth/register", "/oauth/token", "/.well-known/*"];

export default defineConfig(({ mode }) => {
  const production = (mode ?? "production") === "production";
  // WHY: outside secrets (a hook's secret, a cloud agent's key) are sealed with WB_SECRET; local runs get a fixed stand-in so nothing real is needed to develop or test
  const local = mode === "development" || mode === "test";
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
        ENVIRONMENT: bindings.text(mode ?? "production"),
        WB_SECRET: local ? bindings.text(process.env.WB_SECRET ?? "local only, never for a deployed board") : bindings.secret(),
        // WHY: Web Push signs with a VAPID key pair; a deployed Worker keeps its own as secrets, and local runs use a fixed pair made for development only
        VAPID_PUBLIC: local ? bindings.text("BITg0Xu8wR24DxmCPdhnp_7m_aOldnhQoewE4eqGE8dHEBDJ5IMIBT3gIuHHB71tdUCARhSIqv4MnE-NxQ-vqrM") : bindings.secret(),
        VAPID_PRIVATE: local ? bindings.text("Il2avsulYpz5-aa1LrFeufepNTzWDbxmY1WgWuUgtZs") : bindings.secret()
      },
      observability: { enabled: true, redactQueryString: true, logs: { enabled: true, invocationLogs: true } }
    }
  };
});
