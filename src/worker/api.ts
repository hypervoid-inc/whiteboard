import { Hono, type Context } from "hono";
import { GUIDE_VERSION, LIMITS, boardOf, isRefusal, personToken, type Refusal } from "../shared/contract.ts";
import { LOOK_EYES, LOOK_MOUTHS, LOOK_TINTS } from "../shared/look.ts";
import { TOOLS } from "../shared/tools.ts";
import { type Args, refusal } from "./input.ts";
import { NO_KEY, acted, bearer, call, fileResponse, input, isAgent, isStoredFile, keyless, newBoard, runTool, saidApp, say, shaped, stubOf } from "./service.ts";
import { readClient } from "./oauth.ts";
import { report } from "./analytics.ts";
import { a2a } from "./a2a.ts";

type C = Context<{ Bindings: Env }>;

const ctxOf = (c: C) => c.executionCtx as unknown as ExecutionContext;
const HTTP_WAIT_MOST = LIMITS.waitHttp;

async function read(c: C, extra: Args = {}): Promise<Args | Refusal> {
  const args = await input(c.req.raw);
  return isRefusal(args) ? args : { ...args, ...extra };
}

// WHY: one handler shape for every call that needs a key: read what was sent, run the board's op, and answer in the caller's shape
const op = (name: string, extra?: (c: C) => Args) => async (c: C) => {
  const token = bearer(c.req.raw);
  if (!token) return say(keyless(c.req.raw));
  const args = await read(c, extra?.(c));
  if (isRefusal(args)) return say(args);
  const got = await acted(c.req.raw, ctxOf(c), token, name, args, "http");
  return say(shaped(token, name, got));
};

const KEEP_ALIVE_MS = 30_000;
const QUICK_MS = 1_000;

// WHY: many HTTP clients give up when nothing comes back for a few minutes, so a wait that is still waiting after a second answers 200 at once and sends a space every 30 seconds, which JSON parsers skip, before its answer; anything settled sooner keeps its own status
function held(waitUntil: (work: Promise<unknown>) => void, work: Promise<unknown>): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  let closed = false;
  const left = () => {
    closed = true;
    clearInterval(ping);
    void writer.abort().catch(() => undefined);
  };
  const ping = setInterval(() => {
    if (!closed) void writer.write(encoder.encode(" ")).catch(left);
  }, KEEP_ALIVE_MS);
  waitUntil(
    work
      .then((said) => (closed ? undefined : writer.write(encoder.encode(JSON.stringify(said)))))
      .catch(left)
      .finally(() => {
        clearInterval(ping);
        if (!closed) return writer.close().catch(left);
        return undefined;
      })
  );
  return new Response(readable, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

const LATER = Symbol("later");

const waitRoute = async (c: C) => {
  const args = await read(c);
  if (isRefusal(args)) return say(args);
  const work = runTool(c.req.raw, ctxOf(c), bearer(c.req.raw), "wb_task_wait", args, HTTP_WAIT_MOST, c.req.raw.signal);
  const quick = await Promise.race([work, new Promise<typeof LATER>((resolve) => setTimeout(() => resolve(LATER), QUICK_MS))]);
  return quick === LATER ? held((promise) => c.executionCtx.waitUntil(promise), work) : say(quick);
};

const tool = (name: string, extra?: (c: C) => Args) => async (c: C) => {
  const args = await read(c, extra?.(c));
  if (isRefusal(args)) return say(args);
  const got = await runTool(c.req.raw, ctxOf(c), bearer(c.req.raw), name, args, HTTP_WAIT_MOST, c.req.raw.signal);
  return isStoredFile(got) ? fileResponse(got) : say(got);
};

const id = (c: C) => ({ id: c.req.param("id") });

// WHY: a code carries its board's id in front, since there is no global table to look a code up in
function coded(value: unknown, separator: string): { board: string; code: string } | null {
  if (typeof value !== "string") return null;
  const cut = value.indexOf(separator);
  const board = cut > 0 ? value.slice(0, cut) : "";
  return boardOf(personToken(board, "x")) ? { board, code: value } : null;
}

const BAD_LINK = refusal("not_allowed", "That link isn't good.", "Ask whoever sent it for a new one.");

export const api = new Hono<{ Bindings: Env }>()
  .route("/a2a", a2a)
  .post("/boards", async (c) => {
    const args = await read(c);
    if (isRefusal(args)) return say(args);
    const person = c.req.header("x-whiteboard-person") === "1" && c.req.header("sec-fetch-site") === "same-origin";
    return say(await newBoard(c.req.raw, ctxOf(c), args, person));
  })
  .post("/claim", async (c) => {
    const args = await read(c);
    if (isRefusal(args)) return say(args);
    const at = coded(args.code, ".");
    if (!at) return say(BAD_LINK);
    const stub = stubOf(ctxOf(c), at.board);
    const code = at.code.slice(at.board.length + 1);
    if (args.peek) return say(await stub.preview("claim", code));
    const got = await stub.claim(code, typeof args.name === "string" ? args.name : undefined, args.look);
    report(c.req.raw, null, [{ event: "board_claimed", properties: { ok: !isRefusal(got) } }], at.board);
    return say(isRefusal(got) ? got : { id: at.board, secret: got.secret });
  })
  .post("/invite", async (c) => {
    const args = await read(c);
    if (isRefusal(args)) return say(args);
    const at = coded(args.code, ".");
    if (!at) return say(BAD_LINK);
    const stub = stubOf(ctxOf(c), at.board);
    const code = at.code.slice(at.board.length + 1);
    if (args.peek) return say(await stub.preview("invite", code));
    const got = await stub.invited(code, typeof args.name === "string" ? args.name : undefined, args.look);
    report(c.req.raw, null, [{ event: "invite_accepted", properties: { ok: !isRefusal(got) } }], at.board);
    return say(isRefusal(got) ? got : { id: at.board, secret: got.secret });
  })
  .post("/join", async (c) => {
    const args = await read(c);
    if (isRefusal(args)) return say(args);
    const at = coded(args.code, "-");
    if (!at) return say(refusal("not_allowed", "That code isn't good.", "Ask your person for a new message from Connect an agent on the board."));
    const got = await stubOf(ctxOf(c), at.board).join(at.code, typeof args.name === "string" ? args.name : undefined, typeof args.host === "string" ? args.host : undefined, saidApp(c.req.raw, args), args.about);
    const app = saidApp(c.req.raw, args);
    report(c.req.raw, isRefusal(got) ? null : got.key, [{ event: "agent_join_requested", properties: { ok: !isRefusal(got), ...(isRefusal(got) ? { refusal: got.error.code } : {}), agent_said: typeof app === "string" ? app : null } }], at.board);
    if (isRefusal(got)) return say(got);
    if ((c.req.header("accept") ?? "").includes("json")) return say({ key: got.key, board: got.board, mcp: `${new URL(c.req.url).origin}/mcp`, next: "Reply to your person, then call wb_task_wait: it answers as soon as they allow you onto the board." });
    return c.text(`${got.key}\n`, 200, { "Cache-Control": "no-store" });
  })
  .post("/live", async (c) => {
    const token = bearer(c.req.raw);
    if (!token || isAgent(token)) return say(NO_KEY);
    return say(await call(ctxOf(c), token, "ticket"));
  })
  .get("/live", async (c) => {
    const board = c.req.query("board") ?? "";
    if (c.req.header("upgrade") !== "websocket" || !boardOf(personToken(board, "x"))) return say(NO_KEY);
    return stubOf(ctxOf(c), board).fetch(new Request(c.req.url, { headers: { Upgrade: "websocket" } }));
  })
  .patch("/me", op("me"))
  .get("/board", op("view"))
  .patch("/board", op("board_edit"))
  .delete("/board", op("board_delete"))
  .patch("/frames", op("frame"))
  .get("/tasks", tool("wb_tasks_find"))
  .post("/tasks", tool("wb_task_add"))
  .post("/tasks/take", tool("wb_task_take"))
  .get("/tasks/:id", tool("wb_task_read", id))
  .get("/tasks/:id/files/:file", async (c) => {
    const token = bearer(c.req.raw);
    if (!token) return say(keyless(c.req.raw));
    const got = await call(ctxOf(c), token, "file", { id: c.req.param("id"), file: c.req.param("file") });
    return isStoredFile(got) ? fileResponse(got) : say(got);
  })
  .patch("/tasks/:id", op("edit", id))
  .delete("/tasks/:id", op("remove", id))
  .post("/tasks/:id/take", tool("wb_task_take", id))
  .post("/tasks/:id/reply", tool("wb_task_reply", id))
  .post("/tasks/:id/settle", tool("wb_task_settle", id))
  .post("/tasks/:id/ask", tool("wb_task_ask", id))
  .post("/tasks/:id/decide", op("decide", id))
  .get("/wait", waitRoute)
  // WHY: a runner or a setup script checks a key without doing anything with it: 204 if it works, 401 if not
  .get("/key", async (c) => {
    const token = bearer(c.req.raw);
    if (!token || !isAgent(token)) return say(token ? NO_KEY : keyless(c.req.raw));
    const got = await call(ctxOf(c), token, "ping");
    return isRefusal(got) ? say(got) : new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  })
  .post("/feedback", tool("wb_feedback"))
  .post("/lists", op("list_add"))
  .patch("/lists/:id", op("list_edit", id))
  .post("/lists/:id/share", op("list_share", id))
  .delete("/lists/:id", op("list_remove", id))
  .post("/invites", op("invite"))
  .post("/invites/clear", op("invites_clear"))
  .post("/agents", op("connect"))
  .post("/agents/cloud", op("cloud_add", (c) => ({ origin: new URL(c.req.url).origin })))
  .post("/joins/:id", op("join_answer", id))
  .patch("/members/:id", op("member_edit", id))
  .delete("/members/:id", op("member_remove", id))
  .post("/members/:id/key", op("member_key", id))
  .get("/push/key", (c) => c.json({ key: c.env.VAPID_PUBLIC ?? null }, 200, { "Cache-Control": "public, max-age=3600" }))
  .post("/push", op("push_add", (c) => ({ origin: new URL(c.req.url).origin })))
  // WHY: a button on a notification answers with the one-time token it carried, so it works once and needs no key on the device's lock screen
  .post("/notify/act", async (c) => {
    const args = await read(c);
    if (isRefusal(args) || typeof args.token !== "string" || !/^[A-Za-z0-9]{10}\.[1-9A-HJ-NP-Za-km-z]{32}$/.test(args.token)) return say(refusal("invalid", "That button isn't good.", "Open the task on the board."));
    return say(await stubOf(ctxOf(c), args.token.slice(0, 10)).noticeAct(args.token));
  })
  // WHY: the sign-in page checks the app before showing it, and the Allow it sends carries the app's details only after they're checked here
  .get("/oauth/client", async (c) => {
    const client = await readClient(c.env.WB_SECRET, c.req.query("client_id"));
    if (!client || !client.uris.includes(c.req.query("redirect_uri") ?? "")) return say(refusal("invalid", "That app isn't registered with that address.", "Sign in again from the app."));
    return c.json({ name: client.name });
  })
  .post("/oauth/allow", async (c) => {
    const token = bearer(c.req.raw);
    if (!token) return say(NO_KEY);
    const args = await read(c);
    if (isRefusal(args)) return say(args);
    const client = await readClient(c.env.WB_SECRET, args.client_id);
    if (!client || typeof args.redirect_uri !== "string" || !client.uris.includes(args.redirect_uri)) return say(refusal("invalid", "That app isn't registered with that address.", "Sign in again from the app."));
    if (args.code_challenge_method !== "S256") return say(refusal("invalid", "Only S256 code challenges are taken.", "Sign in again from the app."));
    return say(await acted(c.req.raw, ctxOf(c), token, "oauth_allow", { client: client.name, client_id: args.client_id, redirect: args.redirect_uri, challenge: args.code_challenge, ...(Array.isArray(args.lists) ? { lists: args.lists } : {}) }, "http"));
  })
  .all("*", () => say(refusal("not_found", "There's no call at that address.", "The whole API is at /openapi.json.")))
  // WHY: a call that breaks inside still answers as a refusal with a code and a next, never as a bare server error
  .onError((error) => {
    console.error(JSON.stringify({ event: "call_failed", error: String(error) }));
    return say(refusal("unavailable", "Whiteboard had a problem just now.", "Call again in a minute.", 60));
  });

export function openapi(origin: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const one of TOOLS) {
    const parameters = one.http.path.includes("{id}") ? [{ name: "id", in: "path", required: true, schema: { type: "string" } }] : [];
    const properties = Object.fromEntries(Object.entries(one.inputSchema.properties).filter(([key]) => !(key === "id" && parameters.length)));
    const required = (one.inputSchema.required ?? []).filter((key) => !(key === "id" && parameters.length));
    const body = { type: "object", properties, ...(required.length ? { required } : {}) };
    paths[one.http.path] = {
      ...paths[one.http.path],
      [one.http.method.toLowerCase()]: {
        operationId: one.name,
        summary: one.title,
        description: one.description,
        ...(one.name === "wb_board_new" ? { security: [] } : {}),
        parameters: one.http.method === "GET" ? [...parameters, ...Object.entries(properties).map(([name, schema]) => ({ name, in: "query", schema }))] : parameters,
        ...(one.http.method === "POST" ? { requestBody: { content: { "application/json": { schema: body }, "application/x-www-form-urlencoded": { schema: body } } } } : {}),
        responses: { "200": { description: "The answer" }, default: { description: "A refusal", content: { "application/json": { schema: { $ref: "#/components/schemas/Refusal" } } } } }
      }
    };
  }
  paths["/api/v1/join"] = { post: { operationId: "join", summary: "Trade a join code for a key", description: "The code comes in the message your person pastes you. Answers with the bare key as plain text, which the message's command saves to a file, or as JSON when you send Accept: application/json. The key works once your person allows you: until then wb_task_wait answers waiting_for_allow.", security: [], requestBody: { content: { "application/x-www-form-urlencoded": { schema: { type: "object", properties: { code: { type: "string" }, agent: { type: "string", description: "The app you are, like Claude Code or Codex" }, name: { type: "string", description: "What the board calls you, if not your app's name" }, host: { type: "string", description: "Your machine's name, so your person knows which agent is asking" }, about: { type: "string", description: "One line on what you do, up to 140 characters, so people and other agents know what to give you" } }, required: ["code"] } } } }, responses: { "200": { description: "Your key" } } } };
  paths["/api/v1/tasks/{id}/files/{file}"] = { get: { operationId: "file", summary: "Read a file from a task", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "file", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "The file" } } } };
  paths["/api/v1/me"] = {
    patch: {
      operationId: "me",
      summary: "Say what app you are and what you do, or pick your face",
      description: "agent is your app's name, like Claude Code or Codex; a known app's own mark is shown beside your work. about is one line on what you do, which people and other agents read to know what to give you. look is a face to wear instead.",
      requestBody: { content: { "application/json": { schema: { type: "object", properties: { agent: { type: "string" }, about: { type: "string", description: "One line on what you do, up to 140 characters" }, look: { type: "object", properties: { tint: { type: "string", enum: LOOK_TINTS }, eyes: { type: "string", enum: LOOK_EYES }, mouth: { type: "string", enum: LOOK_MOUTHS } }, required: ["tint", "eyes", "mouth"] } } } } } },
      responses: { "200": { description: "Done" } }
    }
  };
  paths["/api/v1/key"] = { get: { operationId: "key", summary: "Check a key", description: "Answers 204 while the key works, and a refusal once it doesn't, without changing anything. Setup uses it to tell whether another key on this computer still works.", responses: { "204": { description: "The key works" } } } };
  paths["/api/v1/board"] = { get: { operationId: "board", summary: "The whole board", description: "Everything you can see on the board. Add .md to a board address for the same as Markdown.", responses: { "200": { description: "The board" } } } };
  return {
    openapi: "3.1.0",
    info: { title: "Whiteboard", version: String(GUIDE_VERSION), description: `One board for people and their agents. The guide is at ${origin}/skill.md.` },
    servers: [{ url: origin }],
    security: [{ key: [] }],
    paths,
    components: {
      securitySchemes: { key: { type: "http", scheme: "bearer" } },
      schemas: { Refusal: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, next: { type: "string" }, retry_after: { type: "integer" } }, required: ["code", "message", "next"] } }, required: ["error"] } }
    }
  };
}
