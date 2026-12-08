import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({ config: true, remoteBindings: false, miniflare: { outboundService: () => new Response("Tests have no network.", { status: 502 }) } })],
  test: { include: ["test/**/*.test.ts"], testTimeout: 20_000, expect: { requireAssertions: true } }
});
