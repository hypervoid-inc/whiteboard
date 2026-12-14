import { BODY_BYTES, BODY_MB, LIMITS, boardOf, isRefusal } from "../shared/contract.ts";
import { WORK_ASK, WORK_PROMPT, mcpInstructions } from "../shared/guide.ts";
import { FIRST_TOOL, TOOLS } from "../shared/tools.ts";
import { appOf, appOfUserAgent } from "../shared/agents.ts";
import { isRecord, refusal } from "./input.ts";
import { HOOK_EVENT, SUB_MOST_MS } from "./hooks.ts";
import { base64, bearer, call, isStoredFile, runTool, stubOf } from "./service.ts";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER = { name: "whiteboard", title: "Whiteboard", version: "1.0.0" };
const PING_MS = 30_000;
const QUIET_WAIT_SECONDS = LIMITS.waitQuiet;

const MODERN = "2026-07-28";
const EVENTS = "io.modelcontextprotocol/events";
const EVENT = {
  name: HOOK_EVENT,
  description: "Something landed for you on this board: a task given to you or ready on your lists, a mention, an answer, or a change on a task you hold. It names the board and a cursor only: wait or find with your key to read it.",
  delivery: ["webhook"],
  inputSchema: { type: "object", properties: {} },
  payloadSchema: { type: "object", properties: { board: { type: "string" }, cursor: { type: "integer" } }, required: ["board", "cursor"] }
};

const listed = TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));

type Id = string | number | null;

const rpc = (id: Id, body: object, status = 200) => Response.json({ jsonrpc: "2.0", id, ...body }, { status, headers: { "Cache-Control": "no-store" } });
const fail = (id: Id, code: number, message: string, status = 200) => rpc(id, { error: { code, message } }, status);
const toolResult = (body: unknown) => ({ content: [{ type: "text", text: JSON.stringify(body) }], isError: isRefusal(body) });

// WHY: a stateless server, one JSON answer per POST, so it runs anywhere a Worker does and any client that speaks streamable HTTP can use it
export async function mcp(request: Request, ctx: ExecutionContext, pathKey?: string, signIn?: () => Response): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (Number(request.headers.get("content-length") ?? 0) > BODY_BYTES) return fail(null, -32600, `Send at most ${BODY_MB} MB.`, 413);
  const raw = await request.text();
  if (raw.length > BODY_BYTES) return fail(null, -32600, `Send at most ${BODY_MB} MB.`, 413);
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return fail(null, -32700, "That isn't JSON.", 400);
  }
  if (Array.isArray(message)) return fail(null, -32600, "Send one message at a time.", 400);
  if (!isRecord(message) || typeof message.method !== "string") return isRecord(message) && ("result" in message || "error" in message) ? new Response(null, { status: 202 }) : fail(null, -32600, "That isn't a JSON-RPC request.", 400);
  if (!("id" in message)) return new Response(null, { status: 202 });
  const id: Id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  const params = isRecord(message.params) ? message.params : {};
  const token = pathKey && boardOf(pathKey) ? pathKey : bearer(request);
  const origin = new URL(request.url).origin;
  const answer = (got: unknown) => (signIn && isRefusal(got) && (got.error.code === "key_revoked" || got.error.code === "board_gone") ? signIn() : rpc(id, { result: toolResult(got) }));

  if (message.method === "initialize") {
    const asked = typeof params.protocolVersion === "string" && VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0];
    const info = isRecord(params.clientInfo) ? params.clientInfo : {};
    const client = appOf(info.name) ?? appOf(info.title) ?? appOfUserAgent(request.headers.get("user-agent"));
    if (token && client) ctx.waitUntil(call(ctx, token, "hello", { client: client.name }));
    return rpc(id, { result: { protocolVersion: asked, capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: SERVER, instructions: mcpInstructions(origin, Boolean(token)) } });
  }
  if (message.method === "server/discover") return rpc(id, { result: { resultType: "complete", supportedVersions: [MODERN, ...VERSIONS], capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, extensions: { [EVENTS]: {} } }, _meta: { "io.modelcontextprotocol/serverInfo": SERVER }, instructions: mcpInstructions(origin, Boolean(token)), ttlMs: 0, cacheScope: "private" } });
  if (message.method.startsWith("events/")) return events(ctx, id, message.method, params, token);
  if (message.method === "ping") return rpc(id, { result: {} });
  if (message.method === "tools/list") return rpc(id, { result: { tools: token ? listed : listed.filter((one) => one.name === FIRST_TOOL) } });
  if (message.method === "prompts/list") return rpc(id, { result: { prompts: token ? [WORK_PROMPT] : [] } });
  if (message.method === "prompts/get") return params.name === WORK_PROMPT.name ? rpc(id, { result: { description: WORK_PROMPT.description, messages: [{ role: "user", content: { type: "text", text: WORK_ASK } }] } }) : fail(id, -32602, `There's no prompt called ${String(params.name)}.`);
  if (message.method !== "tools/call") return fail(id, -32601, `${message.method} isn't something this server does.`);

  const name = typeof params.name === "string" ? params.name : "";
  if (!TOOLS.some((one) => one.name === name)) return fail(id, -32602, `There's no tool called ${name}.`);
  // WHY: arguments sent as a string or a list would otherwise read as none, and a call with none can mean "the next ready task"
  if (params.arguments !== undefined && params.arguments !== null && !isRecord(params.arguments)) return rpc(id, { result: toolResult(refusal("invalid", `arguments takes an object, and yours is ${Array.isArray(params.arguments) ? "a list" : `a ${typeof params.arguments}`}.`, 'Send arguments as a JSON object, like { "id": "tsk_4fk9m" }, not as a string of JSON.')) });
  const args = isRecord(params.arguments) ? params.arguments : {};
  if (name === "wb_task_read" && typeof args.file === "string" && args.file) {
    const got = await runTool(request, ctx, token, name, args, LIMITS.waitMost);
    if (!isStoredFile(got)) return answer(got);
    if (got.type.startsWith("image/")) return rpc(id, { result: { content: [{ type: "image", data: base64(got.data), mimeType: got.type }], isError: false } });
    // WHY: a chat app has no way to fetch over HTTP, so a PDF comes inside the answer as an embedded file, with its address for any client that can
    if (got.type === "application/pdf") return rpc(id, { result: { content: [{ type: "resource", resource: { uri: `${origin}/api/v1/tasks/${String(args.id)}/files/${args.file}`, mimeType: got.type, blob: base64(got.data) } }], isError: false } });
    return rpc(id, { result: { content: [{ type: "text", text: new TextDecoder().decode(got.data) }], isError: false } });
  }
  if (name !== "wb_task_wait") return answer(await runTool(request, ctx, token, name, args, LIMITS.waitMost));
  // WHY: a chat app whose key was revoked hears 401 and signs in again, which a wait can't say once its answer has started
  if (signIn && token) {
    const known = await call(ctx, token, "ping", {});
    if (isRefusal(known)) return answer(known);
  }
  return wait(request, ctx, id, token, args, params);
}

// WHY: some clients cut a tool call that stays quiet for five minutes, so one that sent a progressToken gets a stream with a ping every 30 seconds; any other gets one held answer, kept under that limit
async function wait(request: Request, ctx: ExecutionContext, id: Id, token: string | null, args: Record<string, unknown>, params: Record<string, unknown>): Promise<Response> {
  const meta = isRecord(params._meta) ? params._meta : {};
  const progress = typeof meta.progressToken === "string" || typeof meta.progressToken === "number" ? meta.progressToken : undefined;
  const streams = progress !== undefined && (request.headers.get("accept") ?? "").includes("text/event-stream");
  const stop = new AbortController();
  request.signal.addEventListener("abort", () => stop.abort());
  const settle = () => runTool(request, ctx, token, "wb_task_wait", args, streams ? LIMITS.waitMost : QUIET_WAIT_SECONDS, stop.signal);
  if (!streams) return rpc(id, { result: toolResult(await settle()) });
  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const send = (body: object) => writer.write(encoder.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...body })}\n\n`)).catch(() => stop.abort());
  let waited = 0;
  const ping = setInterval(() => {
    waited += PING_MS / 1000;
    void send({ method: "notifications/progress", params: { progressToken: progress, progress: waited, message: "Still waiting" } });
  }, PING_MS);
  ctx.waitUntil(
    (async () => {
      try {
        await send({ id, result: toolResult(await settle()) });
      } finally {
        clearInterval(ping);
        await writer.close().catch(() => undefined);
      }
    })()
  );
  return new Response(readable, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
}

const eventError = (id: Id, code: number, message: string, data?: object) => rpc(id, { error: { code, message, ...(data ? { data } : {}) } });

// WHY: MCP Events (SEP-3415) on a stateless server: a subscription is the agent's own webhook, kept on its member row; the board checks the address echoes a challenge and signs each pointer the Standard Webhooks way
async function events(ctx: ExecutionContext, id: Id, method: string, params: Record<string, unknown>, token: string | null): Promise<Response> {
  if (method === "events/list") return rpc(id, { result: { resultType: "complete", events: [EVENT] } });
  if (!["events/subscribe", "events/unsubscribe", "events/poll", "events/stream"].includes(method)) return eventError(id, -32601, `${method} isn't something this server does.`);
  if (!token || !boardOf(token)) return eventError(id, -32001, "Subscribing needs your key.");
  if (params.name !== HOOK_EVENT) return eventError(id, -32023, `There's no event called ${String(params.name)}. Call events/list.`);
  if (method !== "events/subscribe" && method !== "events/unsubscribe") return eventError(id, -32026, `${HOOK_EVENT} comes by webhook only: use events/subscribe, or wait with wb_task_wait.`);
  const delivery = isRecord(params.delivery) ? params.delivery : {};
  const url = typeof delivery.url === "string" ? delivery.url.trim() : "";
  if (!url || url.length > 2000 || !URL.canParse(url)) return eventError(id, -32602, "Send delivery.url, your https callback.");
  const stub = stubOf(ctx, boardOf(token)!);
  if (method === "events/unsubscribe") {
    const gone = await stub.unsubscribe(token, url);
    return isRefusal(gone) ? eventError(id, -32024, gone.error.message) : rpc(id, { result: { resultType: "complete" } });
  }
  if (delivery.mode !== "webhook") return eventError(id, -32026, `${HOOK_EVENT} comes by webhook only: set delivery.mode to webhook.`);
  const ttl = params.ttlMs === null ? SUB_MOST_MS : typeof params.ttlMs === "number" && Number.isFinite(params.ttlMs) ? params.ttlMs : undefined;
  const got = await stub.subscribe(token, { url, secret: delivery.secret, ...(ttl ? { ttlMs: ttl } : {}), cursor: typeof params.cursor === "string" ? params.cursor : null });
  if (!isRefusal(got)) return rpc(id, { result: { resultType: "complete", ...got } });
  if (got.error.message.includes("echo")) return eventError(id, -32027, got.error.message, { reason: "challenge_failed" });
  return got.error.code === "invalid" ? eventError(id, -32602, got.error.message) : eventError(id, -32024, got.error.message);
}
