import { env, waitUntil } from "cloudflare:workers";
import { appOfUserAgent } from "../shared/agents.ts";
import { ANALYTICS_APP, POSTHOG_INGEST_HOST, POSTHOG_KEY, PRODUCTION_HOST, redacted } from "../shared/analytics.ts";
import { GUIDE_VERSION, KEY_PREFIX, boardOf, isRefusal, type Decision } from "../shared/contract.ts";
import type { Args } from "./input.ts";

// WHY: what the Worker tells PostHog itself, for what no page sees: what agents do over MCP and HTTP, and every change to a board, whoever made it. Sent after the answer, from the live site alone (a dev server, a preview and the tests never send), straight to PostHog's EU region. A call from one of Whiteboard's own pages carries PostHog's tracing headers, so its events sit with that person's visit and recording; an agent is known by a hash of its key, never the key. Events carry what was done, never what a task says: which fields were sent, not their words.

export interface Said {
  event: string;
  properties?: Record<string, unknown>;
}

const TRACE_PERSON = "x-posthog-distinct-id";
const TRACE_SESSION = "x-posthog-session-id";
const TRACE_ID = /^[\w-]{1,100}$/;

// WHY: only Construct's own site reports, as the app does; a copy someone else deploys from this repo sends nothing
const live = (request: Request) => (env.ENVIRONMENT === "production" && new URL(request.url).hostname === PRODUCTION_HOST ? "production" : null);

async function hashed(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest).slice(0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function report(request: Request, token: string | null, events: readonly Said[], board?: string | null) {
  const environment = live(request);
  if (!environment || events.length === 0) return;
  waitUntil(send(request, token, events, environment, board ?? (token ? boardOf(token) : null)));
}

async function send(request: Request, token: string | null, events: readonly Said[], environment: string, board: string | null) {
  const agent = Boolean(token?.startsWith(KEY_PREFIX));
  const person = request.headers.get(TRACE_PERSON) ?? "";
  const session = request.headers.get(TRACE_SESSION) ?? "";
  const seen = !agent && TRACE_ID.test(person);
  const distinct = seen ? person : token ? `${agent ? "agent" : "person"}:${await hashed(token)}` : "whiteboard";
  const ua = request.headers.get("user-agent");
  const app = agent ? appOfUserAgent(ua)?.name : undefined;
  const ip = request.headers.get("cf-connecting-ip");
  const country = request.cf?.country;
  const timestamp = new Date().toISOString();
  const batch = events.map(({ event, properties }) => ({
    event,
    timestamp,
    properties: {
      ...properties,
      distinct_id: distinct,
      ...(seen && TRACE_ID.test(session) ? { $session_id: session } : {}),
      ...(board ? { board, $groups: { board } } : {}),
      kind: agent ? "agent" : token || seen ? "person" : "visitor",
      ...(app ? { agent_app: app } : {}),
      // The Worker's own address would place every event at a Cloudflare data center, so the caller's goes instead
      ...(ip ? { $ip: ip } : { $geoip_disable: true }),
      ...(ua ? { user_agent: ua } : {}),
      ...(typeof country === "string" ? { country } : {}),
      ...(agent ? { $set: { kind: "agent", ...(app ? { agent_app: app } : {}) } } : !token && !seen ? { $process_person_profile: false } : {}),
      app: ANALYTICS_APP,
      environment,
      guide_version: GUIDE_VERSION
    }
  }));
  const response = await fetch(`${POSTHOG_INGEST_HOST}/batch/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // The project key is itself shaped like a token, so only the events are cleared of secrets
    body: JSON.stringify({ api_key: POSTHOG_KEY, batch: redacted(batch) })
  }).catch(() => null);
  if (!response?.ok) console.error(JSON.stringify({ event: "posthog_refused", status: response?.status ?? 0 }));
}

// What each change to a board is called; reads and waits are left out, since an agent makes them all day
const CHANGES: Record<string, string> = {
  take: "task_taken",
  add: "task_added",
  reply: "task_replied",
  settle: "task_settled",
  ask: "task_asked",
  decide: "task_decided",
  edit: "task_edited",
  remove: "task_removed",
  list_add: "list_added",
  list_edit: "list_edited",
  list_share: "list_shared",
  list_remove: "list_removed",
  invite: "invite_made",
  invites_clear: "invites_cancelled",
  connect: "join_message_made",
  join_answer: "join_answered",
  member_edit: "member_edited",
  member_remove: "member_removed",
  member_key: "agent_key_remade",
  push_add: "notifications_turned_on",
  cloud_add: "cloud_agent_added",
  oauth_allow: "chat_app_allowed",
  me: "profile_edited",
  board_edit: "board_edited",
  board_delete: "board_deleted",
  frame: "canvas_arranged"
};
// WHY: every decision the board knows, so TypeScript says when one is added and not counted here
const ANSWERS: Record<Decision, true> = { approve: true, changes: true, answer: true, ok: true, stop: true, reopen: true, done: true, release: true, take: true, notnow: true, change: true, keep: true };
export type Via = "http" | "mcp" | "a2a" | "board";
const count = (value: unknown) => (Array.isArray(value) ? value.length : undefined);

const outcome = (result: unknown) => (isRefusal(result) ? { ok: false, refusal: result.error.code } : { ok: true });

// One change to a board: what it was, how it went and how long it took, with only the shape of what was sent
export function changed(op: string, args: Args | undefined, result: unknown, started: number, via: Via): Said | null {
  const event = CHANGES[op];
  if (!event) return null;
  const sent = args ?? {};
  const answer = typeof sent.answer === "string" ? sent.answer : undefined;
  return {
    event,
    properties: {
      op,
      via,
      ...outcome(result),
      duration_ms: Date.now() - started,
      fields: Object.keys(sent).filter((key) => key !== "id").sort(),
      ...(op === "settle" && typeof sent.state === "string" ? { state: sent.state } : {}),
      ...(op === "decide" && answer ? { answer: answer in ANSWERS ? answer : "other" } : {}),
      ...(op === "take" ? { next: !sent.id } : {}),
      ...(op === "add" ? { given: Boolean(sent.for), steps: count(sent.plan) ?? 0, waits: Boolean(sent.after ?? sent.blocked_by) } : {}),
      ...(op === "ask" ? { choices: count(sent.choices) ?? 0, multi: Boolean(sent.multi) } : {}),
      ...(op === "list_share" && typeof sent.level === "string" ? { level: sent.level } : {})
    }
  };
}

// The event PostHog's MCP analytics reads, for each tool an agent calls, without asking the agent anything more than the tool does
export function toolCalled(request: Request, name: string, args: Args, result: unknown, started: number): Said {
  return {
    event: "$mcp_tool_call",
    properties: {
      $mcp_tool_name: name,
      $mcp_server_name: "whiteboard",
      $mcp_server_version: String(GUIDE_VERSION),
      $mcp_duration_ms: Date.now() - started,
      $mcp_is_error: isRefusal(result),
      // A refusal's message can name lists, people and what the agent sent, so only its code goes
      ...(isRefusal(result) ? { $mcp_error_type: result.error.code } : {}),
      $mcp_input_keys: Object.keys(args).sort(),
      ...(request.headers.get("mcp-protocol-version") ? { $mcp_protocol_version: request.headers.get("mcp-protocol-version") } : {}),
      ...(request.headers.get("user-agent") ? { $mcp_client_user_agent: request.headers.get("user-agent") } : {})
    }
  };
}

// A crash in the Worker, as PostHog's error tracking reads it
export function crashed(error: unknown, where: string): Said {
  const value = error instanceof Error ? error.message : String(error);
  return { event: "$exception", properties: { where, $exception_list: [{ type: error instanceof Error ? error.name : "Error", value, mechanism: { handled: true, synthetic: false } }], ...(error instanceof Error && error.stack ? { stack: error.stack } : {}) } };
}
