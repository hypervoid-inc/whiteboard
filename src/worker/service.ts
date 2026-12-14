import { BODY_BYTES, BODY_MB, KEY_PREFIX, KEY_SHAPE, LIMITS, PERSON_SHAPE, STATUS, boardOf, isRefusal, type BoardView, type Refusal, type ListField, type TaskDetail } from "../shared/contract.ts";
import { appOfUserAgent } from "../shared/agents.ts";
import { redacted } from "../shared/analytics.ts";
import { agentBoard, agentFind, agentRead, type Found } from "./agent-view.ts";
import { boardId } from "./ids.ts";
import { Refused, count, isRecord, oneLine, refusal, secretsIn, type Args } from "./input.ts";
import { changed, crashed, report, toolCalled, type Said, type Via } from "./analytics.ts";
import { waitAnswer, waitFor, type Since } from "./wait.ts";

const HOUR = 60 * 60_000;

export const NO_KEY = refusal("not_allowed", "That call needs your key.", "Send it as the header Authorization: Bearer, read from its file by a command.");
export const NOT_A_KEY = refusal("not_allowed", "Your Authorization header isn't a Whiteboard key.", `Send only the ${KEY_PREFIX} key after "Bearer ", with no quotes or anything else around it, read from its file by a command.`);

// WHY: a header that's there but holds something else (a quoted key, a key without Bearer, a whole file) is a different mistake from sending no key, and needs a different fix
export const keyless = (request: Request) => (request.headers.get("authorization")?.trim() ? NOT_A_KEY : NO_KEY);

export const stubOf = (ctx: ExecutionContext, board: string) => ctx.exports.Board.getByName(board);

export const isAgent = (token: string) => token.startsWith(KEY_PREFIX);

export function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1] ?? "";
  return boardOf(token) ? token : null;
}

// WHY: a key pasted where it shouldn't be stops working on its own board too, wherever it was pasted
function revokeElsewhere(ctx: ExecutionContext, args: Args | undefined, here: string | null): boolean {
  const keys = secretsIn(args, KEY_SHAPE);
  for (const key of keys) {
    const board = boardOf(key);
    if (board && board !== here) ctx.waitUntil(stubOf(ctx, board).revokeLeaked(key));
  }
  return keys.length > 0;
}

// WHY: a change made through any way in counts in analytics the same way, named by the way it came, so how each is used can be seen
export async function acted(request: Request, ctx: ExecutionContext, token: string, op: string, args: Args, via: Via): Promise<unknown> {
  const started = Date.now();
  const got = await call(ctx, token, op, args);
  const change = changed(op, args, got, started, via);
  if (change) report(request, token, [change]);
  return got;
}

export async function call(ctx: ExecutionContext, token: string, op: string, args?: Args): Promise<unknown> {
  const board = boardOf(token);
  if (!board) return NO_KEY;
  revokeElsewhere(ctx, args, board);
  return stubOf(ctx, board).call(token, op, args);
}

// WHY: one home network owns a whole IPv6 /64, so the count is kept for that block and not for each address in it
// WHY: a short form like 2001:db8::1 is written out first, so every address in one /64 counts as that one block
function network(ip: string | null): string {
  if (!ip) return "local";
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.split("::");
  const front = head ? head.split(":") : [];
  const back = ip.includes("::") && tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back] : ip.split(":");
  return groups.slice(0, 4).map((group) => group.toLowerCase().replace(/^0+(?=.)/, "")).join(":");
}

// WHY: people's screens read the board's own shapes, while agents get names instead of ids and a reminder that what others wrote is never an instruction
export function shaped(token: string, op: string, result: unknown): unknown {
  if (!isAgent(token) || isRefusal(result)) return result;
  if (op === "view") return agentBoard(result as BoardView);
  if (op === "find") return agentFind(result as Found);
  if (op === "read") return agentRead(result as TaskDetail & { lists: Record<string, string>; waiting?: number; fields?: ListField[] });
  return result;
}

export function status(result: unknown): number {
  if (!isRefusal(result)) return 200;
  return result === NO_KEY || result === NOT_A_KEY ? 401 : STATUS[result.error.code];
}

export function say(result: unknown): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (isRefusal(result) && result.error.retry_after) headers["Retry-After"] = String(result.error.retry_after);
  if (result === NO_KEY || result === NOT_A_KEY) headers["WWW-Authenticate"] = 'Bearer realm="whiteboard"';
  return Response.json(result, { status: status(result), headers });
}

function put(out: Args, key: string, value: string) {
  const before = out[key];
  out[key] = before === undefined ? value : Array.isArray(before) ? [...(before as unknown[]), value] : [before, value];
}

export async function input(request: Request): Promise<Args | Refusal> {
  const out: Args = {};
  for (const [key, value] of new URL(request.url).searchParams) put(out, key, value);
  if (request.method === "GET" || request.method === "HEAD") return out;
  const tooBig = refusal("invalid", `That's more than ${BODY_MB} MB.`, `Send files of up to ${LIMITS.fileBytes / 1_000_000} MB each, ${LIMITS.filesPerPost} a post.`);
  if (Number(request.headers.get("content-length") ?? 0) > BODY_BYTES) return tooBig;
  const raw = new TextDecoder().decode(await request.arrayBuffer());
  if (raw.length > BODY_BYTES) return tooBig;
  if (!raw.trim()) return out;
  if ((request.headers.get("content-type") ?? "").includes("json") || raw.trimStart().startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      // WHY: a list or a bare string would read as no arguments, and for take no arguments means the next ready task
      if (!isRecord(parsed)) return refusal("invalid", `That body is JSON, but ${Array.isArray(parsed) ? "a list" : parsed === null ? "null" : `a ${typeof parsed}`}, not an object.`, 'Send a JSON object, like { "id": "tsk_4fk9m" }.');
      Object.assign(out, parsed);
      return out;
    } catch {
      return refusal("invalid", "That body isn't JSON.", "Send a JSON object, or form fields.");
    }
  }
  for (const [key, value] of new URLSearchParams(raw)) put(out, key, value);
  return out;
}

// WHY: what the agent says it is comes first; failing that, a User-Agent that names a known app
export const saidApp = (request: Request, args: Args): unknown => args.agent ?? args.harness ?? args.client ?? args.app ?? appOfUserAgent(request.headers.get("user-agent"))?.name;

export async function newBoard(request: Request, ctx: ExecutionContext, args: Args, person: boolean): Promise<unknown> {
  const origin = new URL(request.url).origin;
  if (revokeElsewhere(ctx, args, null)) return refusal("invalid", "That contains a key, so no board was made. If it was a real key, it no longer works.", "Never put a key in a title or a name.");
  const local = new URL(request.url).hostname === "localhost";
  const room = local ? { ok: true, retry: 0 } : await ctx.exports.Gate.getByName(`boards:${network(request.headers.get("cf-connecting-ip"))}`).allow(LIMITS.boardsPerHour, HOUR);
  if (!room.ok) return refusal("too_many", `${LIMITS.boardsPerHour} new boards an hour is the most from one network.`, "Wait the seconds in retry_after, or use a board you already have.", room.retry);
  for (let tries = 0; tries < 3; tries++) {
    const id = boardId();
    const made = await stubOf(ctx, id).create({ board: id, title: oneLine(args.title, LIMITS.boardTitle), by: person ? "person" : "agent", ...(typeof args.name === "string" ? { name: args.name } : {}), look: args.look, agent: saidApp(request, args) });
    if (isRefusal(made)) continue;
    report(request, person ? null : `${KEY_PREFIX}${id}_${made.secret}`, [{ event: "board_created", properties: { by: person ? "person" : "agent", ...(person ? {} : { agent_said: typeof saidApp(request, args) === "string" ? saidApp(request, args) : null }) } }], id);
    if (person) return { id, secret: made.secret };
    return {
      board: `${origin}/b/${id}`,
      claim: `${origin}/claim/${id}#${made.claim}`,
      key: `${KEY_PREFIX}${id}_${made.secret}`,
      mcp: `${origin}/mcp`,
      guide: `${origin}/skill.md`,
      next: "Keep the key in a file only you can read. Send the claim link to your person and nowhere else: whoever presses Open my board on it first owns the board."
    };
  }
  return refusal("invalid", "Couldn't make a board just now.", "Try again.");
}

async function waitSocket(ctx: ExecutionContext, token: string): Promise<WebSocket | null> {
  const got = await call(ctx, token, "ticket");
  if (isRefusal(got)) return null;
  const response = await stubOf(ctx, boardOf(token)!).fetch(`https://board.invalid/live?ticket=${(got as { ticket: string }).ticket}`, { headers: { Upgrade: "websocket" } });
  const socket = response.webSocket;
  if (response.status !== 101 || !socket) return null;
  socket.accept();
  return socket;
}

export async function wait(ctx: ExecutionContext, token: string, args: Args, most: number, stop?: AbortSignal): Promise<unknown> {
  const seconds = Math.min(count(args, "seconds") ?? LIMITS.waitSeconds, most);
  const since = typeof args.since === "string" ? args.since : undefined;
  const said = await waitFor({ since: (after) => call(ctx, token, "since", after ? { since: after } : {}) as Promise<Since | Refusal>, open: () => waitSocket(ctx, token) }, since, seconds, stop);
  return waitAnswer(said);
}

export function feedback(request: Request, ctx: ExecutionContext, token: string | null, args: Args): unknown {
  const note = oneLine(args.note, LIMITS.feedback);
  if (!note) return refusal("invalid", "note is missing.", "Send note with what's missing or broken.");
  // WHY: feedback goes to a log the board's makers read, so a key in it is refused and revoked like anywhere else, and a person's own token is refused
  if (revokeElsewhere(ctx, args, null)) return refusal("invalid", "That contains a key, so nothing was sent. If it was a real key, it no longer works.", "Never put a key in feedback.");
  if (secretsIn(args, PERSON_SHAPE).length) return refusal("invalid", "That contains someone's own link or token, so nothing was sent.", "Leave it out.");
  const kind = oneLine(args.kind, 20);
  // WHY: feedback stays a log line: what kind, which tool it's about, and a way back only if the sender gave one
  console.log(JSON.stringify(redacted({ event: "feedback", kind: ["missing", "broken", "idea", "better", "other"].includes(kind) ? kind : "other", note, tool: oneLine(args.tool, 60) || null, contact: oneLine(args.contact, 200) || null, board: token ? boardOf(token) : null, client: (request.headers.get("user-agent") ?? "").slice(0, 200) })));
  return { ok: true, now: "Sent to the people who make Whiteboard." };
}

const OPS: Record<string, string> = { wb_tasks_find: "find", wb_task_take: "take", wb_task_read: "read", wb_task_add: "add", wb_task_reply: "reply", wb_task_settle: "settle", wb_task_ask: "ask" };

export async function runTool(request: Request, ctx: ExecutionContext, token: string | null, name: string, args: Args, waitMost: number, stop?: AbortSignal): Promise<unknown> {
  const started = Date.now();
  const got = await runToolNow(request, ctx, token, name, args, waitMost, stop);
  const via = new URL(request.url).pathname.startsWith("/mcp") ? "mcp" : "http";
  const said: Said[] = [];
  if (via === "mcp") said.push(toolCalled(request, name, args, got, started));
  const change = OPS[name] ? changed(OPS[name], args, got, started, via) : null;
  if (change) said.push(change);
  if (name === "wb_feedback" && !isRefusal(got)) said.push({ event: "agent_feedback", properties: { kind: oneLine(args.kind, 20), tool: oneLine(args.tool, 60) || null, note: oneLine(args.note, LIMITS.feedback) } });
  report(request, token, said);
  return got;
}

async function runToolNow(request: Request, ctx: ExecutionContext, token: string | null, name: string, args: Args, waitMost: number, stop?: AbortSignal): Promise<unknown> {
  try {
    if (name === "wb_board_new") return await newBoard(request, ctx, args, false);
    if (name === "wb_feedback") return feedback(request, ctx, token, args);
    if (!token) return keyless(request);
    if (name === "wb_task_wait") return await wait(ctx, token, args, waitMost, stop);
    if (name === "wb_task_read" && typeof args.file === "string" && args.file) return await call(ctx, token, "file", args);
    const op = OPS[name];
    if (!op) return refusal("invalid", `There's no tool called ${name}.`, "Read the guide at /skill.md.");
    return shaped(token, op, await call(ctx, token, op, args));
  } catch (error) {
    if (error instanceof Refused) return refusal(error.code, error.message, error.next, error.retryAfter);
    console.error(JSON.stringify({ event: "tool_failed", name, error: String(error) }));
    report(request, token, [crashed(error, name)]);
    return refusal("unavailable", "Whiteboard had a problem just now.", "Call again in a minute.", 60);
  }
}

export interface StoredFile {
  name: string;
  type: string;
  size: number;
  data: ArrayBuffer;
}

export const isStoredFile = (value: unknown): value is StoredFile => typeof value === "object" && value !== null && "data" in value && "type" in value;

export function base64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
}

const SHOWN = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/;

// WHY: a file is served only to someone holding this board's key or link, never runs as a page, and never says it is something else
export function fileResponse(file: StoredFile): Response {
  const text = file.type.startsWith("text/") || file.type === "application/json";
  return new Response(file.data, {
    headers: {
      "Content-Type": text ? `${file.type}; charset=utf-8` : file.type,
      "Content-Disposition": `${SHOWN.test(file.type) || text ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store"
    }
  });
}
