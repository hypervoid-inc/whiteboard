import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// WHY: tests have no network, except a stand-in address, hook.test, that takes the board's webhook calls and hands them back on /heard; /echo answers a verification challenge and /fail always fails
const heard: { path: string; headers: Record<string, string>; body: string }[] = [];

async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== "hook.test") return new Response("Tests have no network.", { status: 502 });
  if (url.pathname === "/heard") {
    const box = `/${url.searchParams.get("box") ?? ""}/`;
    const mine = heard.filter((one) => one.path.startsWith(box));
    heard.splice(0, heard.length, ...heard.filter((one) => !one.path.startsWith(box)));
    return Response.json(mine);
  }
  const raw = new Uint8Array(await request.arrayBuffer());
  // WHY: a push is encrypted bytes, so it's kept as base64; everything else is text
  const body = request.headers.get("content-encoding") === "aes128gcm" ? btoa(String.fromCharCode(...raw)) : new TextDecoder().decode(raw);
  heard.push({ path: url.pathname, headers: Object.fromEntries(request.headers), body });
  if (url.pathname.endsWith("/echo")) return Response.json({ challenge: (JSON.parse(body) as { challenge?: string }).challenge });
  return new Response(null, { status: url.pathname.endsWith("/fail") ? 500 : 204 });
}

export default defineConfig({
  plugins: [cloudflareTest({ config: true, remoteBindings: false, miniflare: { outboundService: outbound } })],
  test: { include: ["test/**/*.test.ts"], testTimeout: 20_000, expect: { requireAssertions: true } }
});
