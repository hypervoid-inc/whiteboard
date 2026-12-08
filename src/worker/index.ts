import { Hono } from "hono";
import { isRefusal, type BoardView, type TaskDetail } from "../shared/contract.ts";
import { llmsText, skillMarkdown } from "../shared/guide.ts";
import { api, openapi } from "./api.ts";
import { boardMarkdown, taskMarkdown } from "./markdown.ts";
import { mcp } from "./mcp.ts";
import { NO_KEY, bearer, call, say } from "./service.ts";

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
  .all("/mcp", (c) => mcp(c.req.raw, c.executionCtx as unknown as ExecutionContext))
  .all("/mcp/k/:key", (c) => mcp(c.req.raw, c.executionCtx as unknown as ExecutionContext, c.req.param("key")))
  .get("/skill.md", (c) => text(skillMarkdown(new URL(c.req.url).origin)))
  .get("/llms.txt", (c) => text(llmsText(new URL(c.req.url).origin), "text/plain; charset=utf-8"))
  .get("/openapi.json", (c) => c.json(openapi(new URL(c.req.url).origin), 200, { "Cache-Control": "public, max-age=300" }))
  .get("/b/*", async (c) => {
    // WHY: a board's address answers people with the app and agents with Markdown, told apart by .md or the Accept header
    const url = new URL(c.req.url);
    const wantsMarkdown = url.pathname.endsWith(".md") || (c.req.header("accept") ?? "").includes("text/markdown");
    if (!wantsMarkdown) return unlisted(await c.env.ASSETS.fetch(c.req.raw));
    const token = bearer(c.req.raw);
    if (!token) return say(NO_KEY);
    const ctx = c.executionCtx as unknown as ExecutionContext;
    const task = /^\/b\/[^/]+\/t\/([^/.]+)/.exec(url.pathname)?.[1];
    const got = await call(ctx, token, task ? "read" : "view", task ? { id: task } : {});
    if (isRefusal(got)) return say(got);
    return markdown(task ? taskMarkdown(got as TaskDetail & { lists: Record<string, string> }) : boardMarkdown(got as BoardView, url.origin));
  })
  .get("/claim/*", async (c) => unlisted(await c.env.ASSETS.fetch(c.req.raw)))
  .all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
