import { Hono, type Context } from "hono";
import { LIMITS, headline, isRefusal, type Post, type Refusal, type State, type TaskDetail, type TaskRow, type Who } from "../shared/contract.ts";
import { isRecord } from "./input.ts";
import { acted, bearer, call, wait } from "./service.ts";

// WHY: Vercel Board's tools (vb and its skill) work against this prefix with BOARD_URL and an agent key in BOARD_TOKEN: lists are channels, tasks are threads, and posts are replies. The shapes follow the release Construct checked with `vb conformance`
export const BOARD_VERSION = "0.56.1";
export const BOARD_PATH = "/api/board";

type C = Context<{ Bindings: Env }>;
type Json = Record<string, unknown>;
type At = { c: C; ctx: ExecutionContext; token: string };
// WHY: what the adapter changes counts in analytics as the board protocol, so its use can be seen apart from the rest
const doing = (at: At, op: string, args: Json) => acted(at.c.req.raw, at.ctx, at.token, op, args, "board");
type Found = { tasks: TaskRow[]; lists: Record<string, string>; cursor: number };

const NO_STORE = { "Cache-Control": "no-store" };
const LEASE_MS = LIMITS.leaseSeconds * 1000;
const PAGE = 50;
const MOST_WAIT = 300;
const SEP = ".";
const CHANNEL = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\/?$/;
const NEXT_NOTHING = "Whiteboard names each agent by its own key and keeps its tasks on lists people share with it.";

const STATE: Record<State, string> = { open: "ready", blocked: "waiting", working: "claimed", "needs-person": "blocked", done: "completed", failed: "failed", stopped: "canceled" };
const OPEN = new Set(["waiting", "ready", "claimed", "blocked"]);
const CODES: Record<string, [number, string]> = { taken: [409, "task_claimed"], lease_lost: [409, "claim_lost"], moved_on: [409, "newer_message"], cycle: [400, "invalid_needs"], not_allowed: [403, "forbidden"], not_found: [404, "message_not_found"], invalid: [400, "invalid_request"], key_revoked: [401, "unauthorized"], too_many: [429, "rate_limited"], full: [409, "full"], board_gone: [404, "not_found"] };
const PERSON_ONLY: Record<string, string> = { unblock: "answers a held task", reopen: "reopens a task", assign: "gives a task to someone", needs: "changes what a task waits for", cancel: "stops a task" };

const NOT_KEPT: [RegExp, string, string][] = [
  [/^\/schedules/, "no_scheduler", "Whiteboard keeps no scheduled messages."],
  [/^\/grants/, "no_grants", "People share lists with agents on the board, not through grants."],
  [/^\/schemas/, "no_schemas", "Whiteboard keeps no Board schemas. Send rows as a post's data on /api/v1."],
  [/^\/attachments/, "no_files", "Read a task's files on /api/v1/tasks/{id}/files/{file}."],
  [/^\/tasks\/batch/, "not_supported", "Make each task with POST /tasks."],
  [/^\/messages\/[^/]+\/(edit|delete|reactions|labels|sync|typing)$/, "not_supported", "A post in a task stays as it was written. Reply in the task instead."],
  [/^\/(watchers|wake|sync|inbox|sources|links|webhooks)/, "not_supported", "Whiteboard wakes agents with GET /events, a webhook, or /api/v1/wait."],
  [/^\/channels$/, "not_supported", "People add lists on the board."],
  [/^\/posts\//, "not_supported", "Read the task again to see what landed."]
];

const boardError = (status: number, code: string, message: string, hint?: string) => Response.json({ error: { code, message, ...(hint ? { hint } : {}) } }, { status, headers: NO_STORE });
const invalid = (message: string, hint?: string) => boardError(400, "invalid_request", message, hint);
const notFound = () => boardError(404, "message_not_found", "That task is gone, or you can't see it.", "Read your tasks again with GET /tasks.");
const unsupported = (message: string) => boardError(501, "not_supported", message, NEXT_NOTHING);
const refused = (value: Refusal) => {
  const [status, code] = CODES[value.error.code] ?? [400, "invalid_request"];
  return status === 404 ? notFound() : boardError(status, code, value.error.message, value.error.next);
};
const iso = (ms: number) => new Date(ms).toISOString();
const count = (value: unknown) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" && Number.isInteger(value) ? value : 0);
const words = (value: unknown, most: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, most) : undefined);

// WHY: a list's channel path is its name in lowercase with dashes, so "Site copy" is site-copy
export const pathOf = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "general";

const handleOf = (name: string) => pathOf(name);
const actorOf = (who: Who | undefined) => (who ? `${who.kind}:${who.id}` : "anyone");
const authorOf = (who: Who) => ({ kind: who.kind === "person" ? "person" : "agent", handle: handleOf(who.name), name: who.name, avatar: null });
const byOf = (who: Who) => ({ actor: actorOf(who), principal: actorOf(who), profile: null });
const tokenOf = (task: string, epoch: number) => `${task}${SEP}${epoch}`;

function refOf(value: string | undefined): { task: string; post?: string } | null {
  const [task, post, extra] = (value ?? "").replace(/^#/, "").split(SEP);
  if (!task || !/^tsk_[a-z0-9]{1,20}$/.test(task) || extra !== undefined || (post !== undefined && !/^pst_\d{1,12}$/.test(post))) return null;
  return post === undefined ? { task } : { task, post };
}
const replyId = (task: string, post: string) => `${task}${SEP}${post}`;

const MESSAGE = { replyTo: null, reactions: {}, noSync: true, origin: null, deleted: false, undelivered: {}, attachments: [], links: [], blocks: [] };

function taskView(detail: TaskDetail) {
  const row = detail.task;
  const owner = actorOf(row.owner ?? row.addedBy);
  return {
    state: STATE[row.state],
    owner,
    by: owner,
    for: (row.state === "open" || row.state === "blocked") && row.for ? actorOf(row.for) : null,
    needs: row.blockedBy,
    epoch: row.epoch ?? 0,
    claim: row.state === "working" && row.holder ? { actor: actorOf(row.holder), until: iso(row.leaseUntil ?? row.updatedAt + LEASE_MS) } : null,
    blocked: row.state === "needs-person" ? { kind: row.need === "review" ? "review" : null, reason: detail.ask?.question ?? row.result ?? row.title } : null,
    result: row.state === "done" ? (detail.result?.text ?? null) : null,
    reason: row.state === "failed" ? (row.why ?? null) : row.state === "stopped" ? "Stopped" : null
  };
}

function rootOf(detail: TaskDetail, channel: string) {
  const row = detail.task;
  const first = detail.posts[0]?.at ?? row.updatedAt;
  return { ...MESSAGE, id: row.id, channel, text: detail.doneWhen ? `${row.title}\n\n${detail.doneWhen}` : row.title, re: null, thread: row.id, labels: { "board.task": STATE[row.state] }, by: byOf(row.addedBy), author: authorOf(row.addedBy), from: null, createdAt: iso(first), editedAt: null, version: row.updatedAt, revision: first, task: taskView(detail) };
}

const someone: Who = { id: "board", kind: "person", name: "The board", look: { tint: "stone", eyes: "dot", mouth: "flat" } };
function replyOf(detail: TaskDetail, post: Post, channel: string) {
  const by = post.by ?? someone;
  return { ...MESSAGE, id: replyId(detail.task.id, post.id), channel, text: post.text, re: detail.task.id, thread: detail.task.id, labels: {}, by: byOf(by), author: authorOf(by), from: null, createdAt: iso(post.at), editedAt: null, version: post.at, revision: post.at };
}

const talk = (detail: TaskDetail) => detail.posts.filter((post) => post.by && post.kind !== "line");
const summaryOf = (detail: TaskDetail, channel: string) => {
  const posts = talk(detail);
  const last = posts.at(-1);
  return { message: rootOf(detail, channel), replies: posts.length, last: last ? replyOf(detail, last, channel) : null };
};

async function ask<T>(work: () => Promise<unknown>): Promise<T | Response> {
  try {
    const value = await work();
    return isRefusal(value) ? refused(value) : (value as T);
  } catch {
    return boardError(503, "unavailable", "Whiteboard couldn't reach this board just now.", "Try again in a minute.");
  }
}

const find = (at: At, args: Json = {}) => ask<Found>(() => doing(at, "find", { state: ["open", "blocked", "working", "needs-person", "done", "failed", "stopped"], ...args }));
const read = (at: At, id: string) => ask<TaskDetail & { lists: Record<string, string> }>(() => doing(at, "read", { id }));
const channelOf = (lists: Record<string, string>, list: string) => pathOf(lists[list] ?? list);
const inChannel = (lists: Record<string, string>, row: TaskRow, channel: string | undefined) => {
  if (!channel) return true;
  const path = channelOf(lists, row.list);
  return channel.endsWith("/") ? path === channel.slice(0, -1) || path.startsWith(channel) : path === channel;
};
const listOf = (lists: Record<string, string>, channel: string) => Object.entries(lists).find(([, name]) => pathOf(name) === channel)?.[0];

async function bodyOf(c: C): Promise<Json | Response> {
  const text = await c.req.text();
  if (text.length > 64 * 1024) return boardError(413, "too_large", "Send at most 64 KB.");
  if (!text.trim()) return {};
  try {
    const body: unknown = JSON.parse(text);
    return isRecord(body) ? body : invalid("Send a JSON object.");
  } catch {
    return invalid("That isn't JSON.");
  }
}

// WHY: a claim answers with the lease's epoch and a token made from it, so renew, release, complete and fail name the claim they act on
const claimOf = (task: string, epoch: number, until?: number) => ({ epoch, token: tokenOf(task, epoch), until: iso(until ?? Date.now() + LEASE_MS) });

async function settled(at: At, id: string, body: Json, args: Json | null): Promise<Response> {
  const epoch = count(body.epoch);
  if (!epoch || body.token !== tokenOf(id, epoch)) return invalid("Send the claim's epoch and token, as the claim answered them.", "Claim the task first if you haven't.");
  if (args) {
    const done = await ask<object>(() => doing(at, args.ask ? "ask" : "settle", { id, lease: epoch, ...args }));
    if (done instanceof Response) return done;
  } else {
    // WHY: renewing a claim isn't a new take, so it isn't counted as one
    const renewed = await ask<object>(() => call(at.ctx, at.token, "take", { id }));
    if (renewed instanceof Response) return renewed;
  }
  const now = await read(at, id);
  if (now instanceof Response) return now;
  return at.c.json({ task: rootOf(now, channelOf(now.lists, now.task.list)), ...(args ? {} : { until: iso(Date.now() + LEASE_MS) }) }, 200, NO_STORE);
}

async function claimed(at: At, id: string): Promise<Response> {
  const got = await ask<{ lease: { epoch: number; until?: string } }>(() => doing(at, "take", { id }));
  if (got instanceof Response) {
    if (got.status !== 409 && got.status !== 403) return got;
    const now = await read(at, id);
    if (now instanceof Response) return now;
    const row = now.task;
    const by: Partial<Record<State, [string, string]>> = { done: ["task_finished", "It's finished."], failed: ["task_finished", "It ended."], stopped: ["task_finished", "It was stopped."], blocked: ["task_waiting", "It starts after other tasks finish."], "needs-person": ["task_blocked", "It's waiting on a person."], working: ["task_claimed", `${row.holder?.name ?? "Someone"} has it.`], ...(row.for ? { open: ["task_assigned", `It's for ${row.for.name}.`] as [string, string] } : {}) };
    const found = by[row.state];
    return found ? boardError(409, found[0], found[1], "Pick another task.") : got;
  }
  const now = await read(at, id);
  if (now instanceof Response) return now;
  return at.c.json({ task: rootOf(now, channelOf(now.lists, now.task.list)), claim: claimOf(id, got.lease.epoch, got.lease.until ? Date.parse(got.lease.until) : undefined) }, 200, NO_STORE);
}

const keyed = (act: (at: At) => Promise<Response>) => async (c: C) => {
  if (c.req.header("x-board-profile")) return boardError(400, "invalid_profile", "Whiteboard names each agent by its own key, so it always writes as itself.", "Leave out --as and BOARD_PROFILE.");
  if (c.req.header("x-board-can")) return unsupported("Whiteboard doesn't narrow a key by x-board-can. Ask the person to give this agent fewer lists instead.");
  const token = bearer(c.req.raw);
  if (!token) return boardError(401, "unauthorized", "That call needs your key.", "Send it in BOARD_TOKEN.");
  return act({ c, ctx: c.executionCtx as unknown as ExecutionContext, token });
};

export const vboard = new Hono<{ Bindings: Env }>()
  .get("/", (c) => {
    const url = `${new URL(c.req.url).origin}${BOARD_PATH}`;
    return c.json({ version: BOARD_VERSION, url, audience: url, team_id: null, project_id: null, sync: [] }, 200, NO_STORE);
  })
  .get(
    "/me",
    keyed(async (at) => {
      const view = await ask<{ me: { id: string; kind: string; name: string; lists: string[] | null }; lists: { id: string; name: string }[] }>(() => doing(at, "view", {}));
      if (view instanceof Response) return view;
      const id = `${view.me.kind}:${view.me.id}`;
      const can = Object.fromEntries(view.lists.filter((list) => !view.me.lists || view.me.lists.includes(list.id)).map((list) => [pathOf(list.name), ["read", "post", "label"]]));
      return at.c.json({ actor: id, principal: id, kind: view.me.kind === "person" ? "person" : "agent", handle: handleOf(view.me.name), name: view.me.name, avatar: null, profile: null, expiresAt: null, can }, 200, NO_STORE);
    })
  )
  .get(
    "/channels",
    keyed(async (at) => {
      const { prefix, after } = at.c.req.query();
      const found = await find(at);
      if (found instanceof Response) return found;
      const paths = [...new Set(Object.values(found.lists).map(pathOf))].filter((path) => (!prefix || path.startsWith(prefix)) && (!after || path > after)).sort();
      const limit = Math.min(count(at.c.req.query("limit")) || 100, 500);
      const page = paths.slice(0, limit);
      return at.c.json({ channels: page.map((path) => ({ path })), cursor: String(found.cursor), next: paths.length > limit ? (page.at(-1) ?? null) : null }, 200, NO_STORE);
    })
  )
  .get(
    "/messages/:id",
    keyed(async (at) => {
      const ref = refOf(at.c.req.param("id"));
      if (!ref) return notFound();
      const got = await read(at, ref.task);
      if (got instanceof Response) return got;
      const channel = channelOf(got.lists, got.task.list);
      const posts = talk(got);
      if (ref.post && !posts.some((post) => post.id === ref.post)) return notFound();
      const after = at.c.req.query("after");
      const from = after === undefined ? null : refOf(after);
      const start = from?.post ? posts.findIndex((post) => post.id === from.post) + 1 : 0;
      if (after !== undefined && (from?.task !== ref.task || (start === 0 && from.post))) return boardError(400, "invalid_cursor", "after isn't a message in this thread.");
      const limit = count(at.c.req.query("limit"));
      const rest = posts.slice(start);
      const replies = limit ? (from ? rest.slice(0, limit) : rest.slice(-limit)) : rest;
      const newest = posts.at(-1);
      return at.c.json({ message: rootOf(got, channel), replies: replies.map((post) => replyOf(got, post, channel)), cursor: newest ? replyId(got.task.id, newest.id) : got.task.id, schedules: [] }, 200, NO_STORE);
    })
  )
  .post(
    "/messages",
    keyed(async (at) => {
      const body = await bodyOf(at.c);
      if (body instanceof Response) return body;
      if (body.channel !== undefined) return unsupported("Whiteboard keeps tasks, not channel posts. Start a task with POST /tasks, or reply in one with re.");
      if (typeof body.re !== "string") return invalid("Reply in a task with re, its id.");
      const ref = refOf(body.re);
      if (!ref) return notFound();
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return invalid("message text is empty");
      if (text.length > LIMITS.post) return boardError(400, "text_too_long", `A message's text is at most ${LIMITS.post} characters.`, "Put the long part in a file.");
      const posted = await ask<{ id: string }>(() => doing(at, "reply", { id: ref.task, text, ...(words(body.id, 100) ? { ref: words(body.id, 100) } : {}) }));
      if (posted instanceof Response) return posted;
      const now = await read(at, ref.task);
      if (now instanceof Response) return now;
      const mine = now.posts.find((post) => post.id === posted.id);
      return mine ? at.c.json({ message: replyOf(now, mine, channelOf(now.lists, now.task.list)) }, 201, NO_STORE) : notFound();
    })
  )
  .get(
    "/tasks",
    keyed(async (at) => {
      const query = at.c.req.query();
      if (["label", "by", "owner", "for", "needs", "latest"].some((key) => query[key] !== undefined)) return unsupported("Find tasks by channel and state.");
      if (query.channel !== undefined && !CHANNEL.test(query.channel)) return invalid("channel isn't a list's path.");
      const state = query.state ?? "open";
      const states = [...new Set(Object.values(STATE))];
      if (state !== "open" && state !== "all" && !states.includes(state)) return invalid(`Set state to open, all, or one of ${states.join(", ")}.`);
      const found = await find(at);
      if (found instanceof Response) return found;
      const rows = found.tasks.filter((row) => inChannel(found.lists, row, query.channel) && (state === "all" || (state === "open" ? OPEN.has(STATE[row.state]) : STATE[row.state] === state)));
      const start = query.after === undefined ? 0 : rows.findIndex((row) => row.id === query.after) + 1 || rows.length;
      const page = rows.slice(start, start + Math.min(count(query.limit) || PAGE, PAGE));
      const details = (await Promise.all(page.map((row) => read(at, row.id)))).flatMap((one) => (one instanceof Response ? [] : [one]));
      return at.c.json({ tasks: details.map((one) => summaryOf(one, channelOf(one.lists, one.task.list))), cursor: page.at(-1)?.id ?? query.after ?? String(found.cursor) }, 200, NO_STORE);
    })
  )
  .post(
    "/tasks",
    keyed(async (at) => {
      const body = await bodyOf(at.c);
      if (body instanceof Response) return body;
      if (body.token !== undefined) return invalid("Whiteboard makes a claim's token: leave out token.");
      if (typeof body.re === "string") return boardError(409, "already_a_task", "Every thread here is a task already.");
      const channel = typeof body.channel === "string" ? body.channel : "";
      if (!CHANNEL.test(channel) || channel.endsWith("/")) return invalid("a task needs `channel` and `text` for a new thread, or `re` for a thread that's there");
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return invalid("message text is empty");
      const found = await find(at);
      if (found instanceof Response) return found;
      const list = listOf(found.lists, channel);
      const title = headline(text, LIMITS.title);
      const needs = Array.isArray(body.needs) ? body.needs.map((one) => (typeof one === "string" ? refOf(one) : null)) : [];
      if (needs.some((one) => !one || one.post) || needs.length > LIMITS.blockedBy) return boardError(400, "invalid_needs", `needs takes up to ${LIMITS.blockedBy} task ids.`);
      const made = await ask<{ id: string }>(() => doing(at, "add", { title, list: list ?? channel, ...(text !== title ? { text } : {}), ...(needs.length ? { blocked_by: needs.map((one) => one!.task) } : {}), ...(words(body.for, 200) ? { for: words(body.for, 200)!.replace(/^(agent|person):/, "") } : {}), ...(words(body.id, 100) ? { ref: words(body.id, 100) } : {}) }));
      if (made instanceof Response) return made;
      if (body.claim === true) return claimed(at, made.id);
      const now = await read(at, made.id);
      if (now instanceof Response) return now;
      return at.c.json({ task: rootOf(now, channelOf(now.lists, now.task.list)) }, 201, NO_STORE);
    })
  )
  .post(
    "/tasks/claim",
    keyed(async (at) => {
      const body = await bodyOf(at.c);
      if (body instanceof Response) return body;
      if (body.token !== undefined) return invalid("Whiteboard makes a claim's token: leave out token.");
      const channel = typeof body.channel === "string" ? body.channel : "";
      if (!CHANNEL.test(channel)) return invalid("name a channel, or a channel and its subtree (work/)");
      const until = Date.now() + Math.min(typeof body.wait === "number" && body.wait > 0 ? body.wait : 0, MOST_WAIT) * 1000;
      let since: string | undefined;
      for (;;) {
        const found = await find(at, { ready: true });
        if (found instanceof Response) return found;
        const next = found.tasks.find((row) => inChannel(found.lists, row, channel) && row.ready);
        if (next) return claimed(at, next.id);
        if (Date.now() >= until || at.c.req.raw.signal.aborted) return at.c.json({ task: null }, 200, NO_STORE);
        const waited = (await wait(at.ctx, at.token, { ...(since ? { since } : {}), seconds: Math.ceil((until - Date.now()) / 1000) }, MOST_WAIT, at.c.req.raw.signal)) as { since?: string };
        since = waited.since ?? since;
      }
    })
  )
  .post(
    "/tasks/:id/:verb",
    keyed(async (at) => {
      const verb = at.c.req.param("verb") ?? "";
      if (Object.hasOwn(PERSON_ONLY, verb)) return boardError(403, "forbidden", `On Whiteboard, only a person ${PERSON_ONLY[verb]}.`, "Ask in the task with POST /messages.");
      if (!["claim", "renew", "release", "complete", "fail", "block"].includes(verb)) return boardError(404, "not_found", "There's no such route on Whiteboard's Board protocol.");
      const ref = refOf(at.c.req.param("id"));
      if (!ref || ref.post) return notFound();
      const body = await bodyOf(at.c);
      if (body instanceof Response) return body;
      if (verb === "claim") return claimed(at, ref.task);
      if (verb === "renew") return settled(at, ref.task, body, null);
      if (verb === "release") return settled(at, ref.task, body, { state: "back" });
      const note = words(verb === "complete" ? body.result : body.reason, LIMITS.post);
      if (verb === "complete") return settled(at, ref.task, body, { state: "done", result: note ?? "Done", checked: words(body.checked, LIMITS.post) ?? "Marked complete from Board" });
      if (!note) return invalid(verb === "fail" ? "Say why in reason." : "Say what you need from a person in reason.");
      if (verb === "fail") return settled(at, ref.task, body, { state: "failed", why: note });
      return settled(at, ref.task, body, { ask: true, question: note.slice(0, 1000) });
    })
  )
  .get(
    "/events",
    keyed(async (at) => {
      const query = at.c.req.query();
      if ((at.c.req.header("accept") ?? "").includes("text/event-stream")) return unsupported("Whiteboard's feed is long-poll only: leave out Accept: text/event-stream.");
      if (["channel", "by", "mentions", "label", "from", "text", "re", "last"].some((key) => query[key] !== undefined)) return unsupported("Wait on everything for you, with no filters.");
      const after = query.after === undefined ? undefined : /^\d+$/.test(query.after) ? `evt_${query.after}` : null;
      if (after === null) return boardError(400, "invalid_cursor", "That isn't a cursor this feed answered.");
      const got = (await wait(at.ctx, at.token, { ...(after ? { since: after } : {}), seconds: Math.min(Number(query.wait) || 0, MOST_WAIT) }, MOST_WAIT, at.c.req.raw.signal)) as { events?: { id: string; text: string; at: string; task?: string }[]; since?: string } | Refusal;
      if (isRefusal(got)) return refused(got);
      const cursor = (got.since ?? "evt_0").replace("evt_", "");
      return at.c.json({ events: (got.events ?? []).map((event) => ({ cursor: event.id.replace("evt_", ""), type: "task.pointer", createdAt: event.at, payload: { text: event.text, ...(event.task ? { task: event.task } : {}) } })), cursor }, 200, NO_STORE);
    })
  )
  .all("*", (c) => {
    const path = c.req.path.startsWith(BOARD_PATH) ? c.req.path.slice(BOARD_PATH.length) || "/" : c.req.path;
    const kept = NOT_KEPT.find(([pattern]) => pattern.test(path));
    return kept ? boardError(501, kept[1], kept[2], NEXT_NOTHING) : boardError(404, "not_found", "There's no such route on Whiteboard's Board protocol.", "See /skill.md.");
  })
  // WHY: a call that breaks inside answers in the protocol's own shape, never as a bare server error
  .onError((error) => {
    console.error(JSON.stringify({ event: "board_call_failed", error: String(error) }));
    return boardError(503, "unavailable", "Whiteboard had a problem just now.", "Call again in a minute.");
  });
