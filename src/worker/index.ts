import { Hono } from "hono";
import { isRefusal, type BoardView, type TaskDetail } from "../shared/contract.ts";
import { llmsText, skillMarkdown } from "../shared/guide.ts";
import { runnerScript, setupText } from "../shared/setup.ts";
import { api, openapi } from "./api.ts";
import { boardMarkdown, taskMarkdown } from "./markdown.ts";
import { mcp } from "./mcp.ts";
import { bearer, call, keyless, say, stubOf } from "./service.ts";
import { refusal } from "./input.ts";
import { metadata, readClient, registration, resource, signClient } from "./oauth.ts";
import { vboard } from "./vboard.ts";
import { boardOf } from "../shared/contract.ts";

export { Board } from "./board.ts";
export { Gate } from "./gate.ts";

const text = (body: string, type = "text/markdown; charset=utf-8") => new Response(body, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
const markdown = (body: string) => new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

// WHY: a board's page is the same shell for everyone, but its address is private, so it tells crawlers to stay out and never leaks itself as a referrer
function unlisted(response: Response): Response {
  const out = new Response(response.body, response);
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  out.headers.set("Referrer-Policy", "no-referrer");
  return out;
}

const app = new Hono<{ Bindings: Env }>()
  .route("/api/v1", api)
  .route("/api/board", vboard)
  .all("/mcp", (c) => mcp(c.req.raw, c.executionCtx as unknown as ExecutionContext, c.req.query("key")))
  // WHY: the sign-in address answers 401 until the app has a key, pointing it at how to get one; with a key it's the same MCP server
  .all("/mcp/connect", (c) => {
    const origin = new URL(c.req.url).origin;
    const signIn = () => new Response(JSON.stringify({ error: "invalid_token", error_description: "Sign in to connect this app to a board." }), { status: 401, headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/connect"` } });
    if (!bearer(c.req.raw)) return signIn();
    // WHY: a key taken back, or a board deleted, answers as no key would, so the app signs in again instead of failing every call
    return mcp(c.req.raw, c.executionCtx as unknown as ExecutionContext, undefined, signIn);
  })
  .get("/.well-known/oauth-authorization-server", (c) => c.json(metadata(new URL(c.req.url).origin)))
  .get("/.well-known/oauth-protected-resource", (c) => c.json(resource(new URL(c.req.url).origin)))
  .get("/.well-known/oauth-protected-resource/mcp/connect", (c) => c.json(resource(new URL(c.req.url).origin)))
  // WHY: a client probing for something Whiteboard doesn't publish gets a plain 404, not the app's page
  .all("/.well-known/*", () => say(refusal("not_found", "Whiteboard doesn't publish that.", "Read /skill.md for what Whiteboard does.")))
  .post("/oauth/register", async (c) => {
    const client = registration(await c.req.json().catch(() => null));
    if (typeof client === "string") return c.json({ error: "invalid_redirect_uri", error_description: client }, 400);
    if (!c.env.WB_SECRET) return c.json({ error: "temporarily_unavailable", error_description: "Sign-in isn't set up here." }, 503);
    return c.json({ client_id: await signClient(c.env.WB_SECRET, client), client_name: client.name, redirect_uris: client.uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] }, 201);
  })
  .post("/oauth/token", async (c) => {
    const type = c.req.header("content-type") ?? "";
    const body = type.includes("json") ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>) : ((await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>);
    const fail = (error: string, description: string, status: 400 | 401 = 400) => c.json({ error, error_description: description }, status, { "Cache-Control": "no-store" });
    if (body.grant_type !== "authorization_code") return fail("unsupported_grant_type", "Only authorization_code is supported.");
    const [code = "", verifier = "", redirect = "", clientId = ""] = [body.code, body.code_verifier, body.redirect_uri, body.client_id].map((one) => (typeof one === "string" ? one : ""));
    if (!(await readClient(c.env.WB_SECRET, clientId))) return fail("invalid_client", "Register the app first.", 401);
    const board = code.slice(0, code.indexOf("."));
    if (!code || !verifier || !redirect || !boardOf(`wbp_${board}_x`)) return fail("invalid_grant", "Send code, code_verifier and redirect_uri.");
    const got = await stubOf(c.executionCtx as unknown as ExecutionContext, board).oauthToken(code, verifier, redirect, clientId);
    if ("error" in got) return fail("invalid_grant", got.error.message);
    return c.json({ access_token: got.key, token_type: "Bearer", scope: "board" }, 200, { "Cache-Control": "no-store" });
  })
  .get("/skill.md", (c) => text(skillMarkdown(new URL(c.req.url).origin)))
  .get("/llms.txt", (c) => text(llmsText(new URL(c.req.url).origin), "text/plain; charset=utf-8"))
  .get("/runner.sh", (c) => text(runnerScript(new URL(c.req.url).origin), "text/x-shellscript; charset=utf-8"))
  .get("/setup/:file", (c) => {
    const file = c.req.param("file");
    return /^[a-z0-9-]{1,40}$/.test(file) ? text(setupText(new URL(c.req.url).origin, file), "text/plain; charset=utf-8") : c.text("Use /setup/ and the name of your key's file, like /setup/my-board.", 404);
  })
  .get("/openapi.json", (c) => c.json(openapi(new URL(c.req.url).origin), 200, { "Cache-Control": "public, max-age=300" }))
  .get("/b/*", async (c) => {
    // WHY: a board's address answers people with the app and agents with Markdown, told apart by .md or the Accept header
    const url = new URL(c.req.url);
    const wantsMarkdown = url.pathname.endsWith(".md") || (c.req.header("accept") ?? "").includes("text/markdown");
    if (!wantsMarkdown) return unlisted(await c.env.ASSETS.fetch(c.req.raw));
    const token = bearer(c.req.raw);
    if (!token) return say(keyless(c.req.raw));
    const ctx = c.executionCtx as unknown as ExecutionContext;
    const task = /^\/b\/[^/]+\/t\/([^/.]+)/.exec(url.pathname)?.[1];
    const got = await call(ctx, token, task ? "read" : "view", task ? { id: task } : {});
    if (isRefusal(got)) return say(got);
    return markdown(task ? taskMarkdown(got as TaskDetail & { lists: Record<string, string> }) : boardMarkdown(got as BoardView, url.origin));
  })
  .get("/claim/*", async (c) => unlisted(await c.env.ASSETS.fetch(c.req.raw)))
  .all("*", (c) => c.env.ASSETS.fetch(c.req.raw))
  // WHY: a root route that breaks inside answers as a refusal, as the API does, never as a bare server error
  .onError((error) => {
    console.error(JSON.stringify({ event: "route_failed", error: String(error) }));
    return say(refusal("unavailable", "Whiteboard had a problem just now.", "Call again in a minute.", 60));
  });

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
