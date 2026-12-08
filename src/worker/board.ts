import { DurableObject } from "cloudflare:workers";
import { FILE_TYPES, KEY_PREFIX, KEY_SHAPE, LIMITS, PEOPLE, PEOPLE_WORDS, TINTS, UNNAMED, headline, typeOfName, type FileRef, isClosed, personToken, type BoardView, type Decision, type Kind, type ListRow, type MemberRow, type Need, type Post, type PostKind, type Priority, type Refusal, type Role, type State, type TaskDetail, type TaskRow, type Tint, type Where, type Who } from "../shared/contract.ts";
import { appOf, isMark } from "../shared/agents.ts";
import { LOOK_TINTS, lookFor, randomLook, validLook, type Look } from "../shared/look.ts";
import { hash, joinCode, memberId, secret, shortId, taskId } from "./ids.ts";
import { Refused, count, flag, isRecord, oneLine, plain, refusal, refuse, strings, text, type Args } from "./input.ts";
import { migrate, type MigrationStep } from "./migrate.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LEASE = LIMITS.leaseSeconds * 1000;
const GENERAL = "general";
const LIVE_MS = 90_000;
const KEPT_EVENTS = 5000;

const steps: MigrationStep[] = [
  (sql) =>
    void sql.exec(`
      CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 1), board TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, opened_at INTEGER, active_at INTEGER NOT NULL, paused INTEGER NOT NULL DEFAULT 0, review INTEGER NOT NULL DEFAULT 1, claim_hash TEXT, task_seq INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE members (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, token_hash TEXT UNIQUE, lists TEXT, place TEXT, host TEXT, created_at INTEGER NOT NULL, seen_at INTEGER);
      CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, tint TEXT NOT NULL, pos INTEGER NOT NULL);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, n INTEGER NOT NULL, title TEXT NOT NULL, list TEXT NOT NULL, state TEXT NOT NULL, for_ TEXT, holder TEXT, epoch INTEGER NOT NULL DEFAULT 0, lease_until INTEGER, parent TEXT, done_when TEXT, due TEXT, priority TEXT, added_by TEXT NOT NULL, ok_by TEXT, need TEXT, ask TEXT, asked_by TEXT, asked_at INTEGER, result TEXT, checked TEXT, version INTEGER NOT NULL DEFAULT 0, result_by TEXT, result_at INTEGER, why TEXT, approved_by TEXT, approved_version INTEGER, approved_at INTEGER, note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER);
      CREATE INDEX tasks_parent ON tasks (parent);
      CREATE TABLE deps (task TEXT NOT NULL, on_ TEXT NOT NULL, PRIMARY KEY (task, on_));
      CREATE TABLE posts (seq INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT NOT NULL, by TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, mentions TEXT, ref TEXT, at INTEGER NOT NULL);
      CREATE INDEX posts_task ON posts (task, seq);
      CREATE UNIQUE INDEX posts_ref ON posts (task, by, ref) WHERE ref IS NOT NULL;
      CREATE TABLE refs (member TEXT NOT NULL, ref TEXT NOT NULL, task TEXT NOT NULL, PRIMARY KEY (member, ref));
      CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, task TEXT, kind TEXT NOT NULL, to_ TEXT, list TEXT, text TEXT NOT NULL);
      CREATE TABLE seen (member TEXT NOT NULL, task TEXT NOT NULL, post INTEGER NOT NULL, PRIMARY KEY (member, task));
      CREATE TABLE invites (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, role TEXT, lists TEXT, place TEXT, expires_at INTEGER, used_by TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
    `),
  (sql) => void sql.exec("ALTER TABLE members ADD COLUMN look TEXT; ALTER TABLE members ADD COLUMN client TEXT;"),
  (sql) => void sql.exec("ALTER TABLE members ADD COLUMN mark TEXT;"),
  (sql) => void sql.exec("ALTER TABLE tasks ADD COLUMN summary TEXT; CREATE TABLE files (id TEXT PRIMARY KEY, task TEXT NOT NULL, post INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, by TEXT, at INTEGER NOT NULL); CREATE INDEX files_task ON files (task, post);")
];

// WHY: a socket can close between being listed and being written to; a failed notice must never fail the call that caused it
function send(socket: WebSocket, message: string) {
  try {
    socket.send(message);
  } catch {
    return;
  }
}

function shut(socket: WebSocket, why: string) {
  try {
    socket.close(1000, why);
  } catch {
    return;
  }
}

function bytesOf(file: Args): Uint8Array | null {
  if (typeof file.text === "string") return new TextEncoder().encode(file.text);
  if (typeof file.base64 !== "string") return null;
  try {
    const raw = atob(file.base64.replace(/^data:[^,]*,/, "").replace(/\s+/g, ""));
    const out = new Uint8Array(raw.length);
    for (let at = 0; at < raw.length; at++) out[at] = raw.charCodeAt(at);
    return out;
  } catch {
    return null;
  }
}

type Stored = Exclude<State, "blocked">;

type Meta = { board: string; title: string; created_at: number; opened_at: number | null; active_at: number; paused: number; review: number; claim_hash: string | null; task_seq: number };
type MemberDb = { id: string; kind: Kind; name: string; role: Role; status: "active" | "pending" | "removed"; token_hash: string | null; lists: string | null; place: Where | null; host: string | null; created_at: number; seen_at: number | null; look: string | null; client: string | null; mark: string | null };
type Member = Omit<MemberDb, "lists"> & { lists: string[] | null };
type ListDb = { id: string; name: string; tint: Tint; pos: number };
type TaskDb = { id: string; n: number; title: string; list: string; state: Stored; for_: string | null; holder: string | null; epoch: number; lease_until: number | null; parent: string | null; done_when: string | null; due: string | null; priority: Priority | null; added_by: string; ok_by: string | null; need: "review" | "answer" | null; ask: string | null; asked_by: string | null; asked_at: number | null; result: string | null; checked: string | null; version: number; result_by: string | null; result_at: number | null; why: string | null; approved_by: string | null; approved_version: number | null; approved_at: number | null; note: string | null; summary: string | null; created_at: number; updated_at: number; closed_at: number | null };
type PostDb = { seq: number; task: string; by: string | null; kind: PostKind; text: string; mentions: string | null; ref: string | null; at: number };
type EventDb = { seq: number; at: number; task: string | null; kind: string; to_: string | null; list: string | null; text: string };
type Socket = { member: string; kind: Kind; lists: string[] | null };

interface Spare {
  code: string;
  codeHash: string;
  join: string;
  joinHash: string;
  key: string;
  keyHash: string;
}

interface Op {
  write?: true;
  person?: true;
  role?: Role;
  mints?: true;
  starts?: true;
  grows?: true;
  run: (board: Board, me: Member, args: Args, spare: Spare) => unknown;
}

const NO_SPARE: Spare = { code: "", codeHash: "", join: "", joinHash: "", key: "", keyHash: "" };

const ROLES: readonly Role[] = ["view", "do", "manage"];
const atLeast = (role: Role, least: Role) => ROLES.indexOf(role) >= ROLES.indexOf(least);
export interface Preview {
  title: string;
  by?: Who;
  members: Who[];
  tasks: number;
  questions: number;
}

const NOBODY: Look = { tint: "stone", eyes: "dot", mouth: "flat" };
const quote = (title: string) => `"${title.replaceAll('"', "'")}"`;
const parse = (lists: string | null): string[] | null => (lists ? (JSON.parse(lists) as string[]) : null);

export class Board extends DurableObject<Env> {
  #calls = new Map<string, { all: number[]; writes: number[] }>();
  #changed = false;
  #pointers = new Set<string>();
  #whos = new Map<string, Who>();
  #erase = false;
  #made: boolean;
  #joins: number[] = [];
  #tickets = new Map<string, { member: string; until: number }>();

  // WHY: anyone can ask about any board id, so an id nobody made a board at must store nothing; tables appear only when a board is made
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#made = ctx.storage.sql.exec("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta'").toArray().length > 0;
    if (this.#made) migrate(ctx.storage, steps);
  }

  private one<T extends Record<string, SqlStorageValue>>(query: string, ...binds: unknown[]): T | undefined {
    return this.ctx.storage.sql.exec<T>(query, ...binds).toArray()[0];
  }

  private all<T extends Record<string, SqlStorageValue>>(query: string, ...binds: unknown[]): T[] {
    return this.ctx.storage.sql.exec<T>(query, ...binds).toArray();
  }

  private exec(query: string, ...binds: unknown[]) {
    this.ctx.storage.sql.exec(query, ...binds);
  }

  private meta(): Meta | undefined {
    return this.#made ? this.one<Meta>("SELECT * FROM meta WHERE id = 1") : undefined;
  }

  private run<T>(work: () => T): T | Refusal {
    this.#changed = false;
    this.#pointers.clear();
    this.#whos.clear();
    try {
      const result = this.ctx.storage.transactionSync(work);
      this.flush();
      return result;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      this.#changed = false;
      this.#pointers.clear();
      if (error.after) {
        this.ctx.storage.transactionSync(error.after);
        this.flush();
      }
      return refusal(error.code, error.message, error.next, error.retryAfter);
    }
  }

  private flush() {
    if (this.#changed) for (const socket of this.ctx.getWebSockets("person")) send(socket, '{"type":"changed"}');
    if (!this.#pointers.size) return;
    for (const socket of this.ctx.getWebSockets("agent")) {
      const held = socket.deserializeAttachment() as Socket;
      const hit = [...this.#pointers].some((target) => target === "*" || target === held.member || (target.startsWith("list:") && (!held.lists || held.lists.includes(target.slice(5)))));
      if (hit) send(socket, '{"type":"pointer"}');
    }
    this.#changed = false;
    this.#pointers.clear();
  }

  async create(input: { board: string; title: string; by: Kind; name?: string; look?: unknown; agent?: unknown }): Promise<{ secret: string; claim?: string } | Refusal> {
    const now = Date.now();
    const own = secret();
    const claim = input.by === "agent" ? secret() : undefined;
    const [tokenHash, claimHash] = await Promise.all([hash(input.by === "agent" ? `${KEY_PREFIX}${input.board}_${own}` : personToken(input.board, own)), claim ? hash(claim) : null]);
    if (!this.#made) migrate(this.ctx.storage, steps);
    this.#made = true;
    const made = this.run(() => {
      if (this.meta()) refuse("invalid", "That board id is taken.", "Try again.");
      this.exec("INSERT INTO meta (id, board, title, created_at, opened_at, active_at, claim_hash) VALUES (1, ?, ?, ?, ?, ?, ?)", input.board, oneLine(input.title, LIMITS.boardTitle) || "Untitled board", now, input.by === "person" ? now : null, now, claimHash);
      this.exec("INSERT INTO lists (id, name, tint, pos) VALUES (?, 'General', 'sea', 0)", GENERAL);
      this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, place, created_at, seen_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)", memberId(input.by), input.by, plain(input.name, LIMITS.name) || (input.by === "agent" ? (appOf(input.agent)?.name ?? "Agent") : "Owner"), input.by === "agent" ? "do" : "manage", tokenHash, input.by === "agent" ? "terminal" : null, now, now);
      this.dress(input.look);
      if (input.by === "agent") this.identify(this.one<{ id: string }>("SELECT id FROM members")!.id, input.agent);
      return { secret: own, ...(claim ? { claim } : {}) };
    });
    if (!("error" in made)) await this.ctx.storage.setAlarm(now + (input.by === "agent" ? LIMITS.unopenedDays : LIMITS.idleDays) * DAY);
    return made;
  }

  // WHY: whoever opens a claim or invite link sees what they are joining before they press anything: who made or shared the board, who is on it and what waits for them
  async preview(kind: "claim" | "invite", code: string): Promise<Preview | Refusal> {
    const meta = this.meta();
    if (!meta) return refusal("board_gone", "This board was deleted.", "Stop.");
    const codeHash = await hash(code);
    const invite = kind === "invite" ? this.one<{ created_by: string }>("SELECT created_by FROM invites WHERE hash = ? AND kind = 'person' AND used_by IS NULL AND (expires_at IS NULL OR expires_at > ?)", codeHash, Date.now()) : undefined;
    if (kind === "claim" ? meta.claim_hash !== codeHash : !invite) return refusal("not_allowed", "That link was already used, or it ran out.", "Ask whoever sent it for a new one.");
    this.#whos.clear();
    const members = this.all<{ id: string }>("SELECT id FROM members WHERE status = 'active' ORDER BY kind DESC, created_at LIMIT 8").map((row) => this.who(row.id));
    const by = kind === "claim" ? this.one<{ id: string }>("SELECT id FROM members WHERE kind = 'agent' ORDER BY created_at") : invite;
    const tally = (where: string) => this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE ${where}`)!.n;
    return {
      title: meta.title,
      ...(by ? { by: this.who("id" in by ? by.id : by.created_by) } : {}),
      members,
      tasks: tally("closed_at IS NULL AND id NOT IN (SELECT DISTINCT parent FROM tasks WHERE parent IS NOT NULL)"),
      questions: tally("state = 'needs-person' AND need = 'answer'")
    };
  }

  async claim(code: string, name?: string, look?: unknown): Promise<{ secret: string } | Refusal> {
    const board = this.meta()?.board;
    if (!board) return refusal("board_gone", "This board was deleted.", "Stop.");
    const own = secret();
    const [codeHash, tokenHash] = await Promise.all([hash(code), hash(personToken(board, own))]);
    return this.run(() => {
      if (this.meta()?.claim_hash !== codeHash) refuse("not_allowed", "That claim link was already used.", "Whoever opened it first owns the board. Ask them to share it with you.");
      const now = Date.now();
      this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, created_at, seen_at) VALUES (?, 'person', ?, 'manage', 'active', ?, ?, ?)", memberId("person"), this.unique(plain(name, LIMITS.name) || "Owner"), tokenHash, now, now);
      this.dress(look);
      this.exec("UPDATE meta SET claim_hash = NULL, opened_at = ?, active_at = ? WHERE id = 1", now, now);
      this.#changed = true;
      return { secret: own };
    });
  }

  async join(code: string, name?: string, host?: string, agent?: unknown): Promise<{ key: string; board: string } | Refusal> {
    const meta = this.meta();
    if (!meta) return refusal("board_gone", "This board was deleted.", "Stop.");
    const key = `${KEY_PREFIX}${meta.board}_${secret()}`;
    const [codeHash, keyHash] = await Promise.all([hash(code), hash(key)]);
    const now = Date.now();
    while (this.#joins.length && this.#joins[0]! <= now - MINUTE) this.#joins.shift();
    if (this.#joins.length >= LIMITS.joinTriesPerMinute) return refusal("too_many", "Too many tries to join this board.", "Wait a minute, then try once with the code exactly as written.", 60);
    if (!this.one("SELECT id FROM invites WHERE hash = ? AND kind = 'agent' AND used_by IS NULL AND expires_at > ?", codeHash, now)) {
      // WHY: a wrong code costs the guesser a try and the board nothing: no write, and nobody else's code is burned
      this.#joins.push(now);
      return refusal("not_allowed", `That code isn't good: it was used, it ran out after ${LIMITS.joinMinutes} minutes, or it was mistyped.`, "Ask your person for a new message from Connect an agent on the board.");
    }
    return this.run(() => {
      const invite = this.one<{ id: string; lists: string | null; place: string | null }>("SELECT id, lists, place FROM invites WHERE hash = ? AND used_by IS NULL", codeHash);
      if (!invite) refuse("not_allowed", "That code was just used.", "Ask your person for a new message from Connect an agent on the board.");
      this.room("agent");
      const id = memberId("agent");
      this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, host, created_at) VALUES (?, 'agent', ?, 'do', 'pending', ?, ?, ?, ?, ?)", id, this.unique(plain(name, LIMITS.name) || appOf(agent)?.name || "Agent"), keyHash, invite.lists, invite.place ?? "terminal", oneLine(host, 40) || null, now);
      this.exec("UPDATE invites SET used_by = ? WHERE id = ?", id, invite.id);
      this.dress();
      this.identify(id, agent);
      this.#changed = true;
      return { key, board: meta.title };
    });
  }

  async invited(code: string, name?: string, look?: unknown): Promise<{ secret: string } | Refusal> {
    const board = this.meta()?.board;
    if (!board) return refusal("board_gone", "This board was deleted.", "Stop.");
    const own = secret();
    const [codeHash, tokenHash] = await Promise.all([hash(code), hash(personToken(board, own))]);
    return this.run(() => {
      const now = Date.now();
      const invite = this.one<{ id: string; role: Role }>("SELECT id, role FROM invites WHERE hash = ? AND kind = 'person' AND used_by IS NULL AND (expires_at IS NULL OR expires_at > ?)", codeHash, now);
      if (!invite) refuse("not_allowed", "That link was already used, or it ran out.", "Ask whoever sent it for a new one.");
      this.room("person");
      const id = memberId("person");
      this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, created_at, seen_at) VALUES (?, 'person', ?, ?, 'active', ?, ?, ?)", id, this.unique(plain(name, LIMITS.name) || "Guest"), invite.role, tokenHash, now, now);
      this.exec("UPDATE invites SET used_by = ? WHERE id = ?", id, invite.id);
      this.dress(look);
      this.#changed = true;
      return { secret: own };
    });
  }

  async call(token: string, op: string, input?: unknown): Promise<unknown> {
    const handler = OPS[op];
    const [tokenHash, leaked, spare] = await Promise.all([hash(token), Promise.all((JSON.stringify(input ?? null).match(KEY_SHAPE) ?? []).map((key) => hash(key))), handler?.mints ? this.spare() : NO_SPARE]);
    const result = this.run(() => {
      const me = this.actor(tokenHash, op === "since");
      if (!handler) refuse("invalid", `There's no call named ${op}.`, "Read the guide at /skill.md.");
      this.throttle(me, Boolean(handler.write));
      const meta = this.meta()!;
      if (handler.write && leaked.length) {
        refuse("invalid", "That contains a key, so nothing was posted and the key no longer works.", "Never put a key in a task. Ask your person to connect you again.", undefined, () => {
          for (const one of leaked) {
            const member = this.one<{ id: string }>("SELECT id FROM members WHERE token_hash = ? AND kind = 'agent'", one);
            if (member) this.drop(member.id);
          }
        });
      }
      if (handler.person && me.kind !== "person") refuse("not_allowed", "Only a person can do that.", "Ask your person in the task's thread, or with wb_task_ask.");
      if (handler.role && !atLeast(me.role, handler.role)) refuse("not_allowed", handler.role === "manage" ? "Only someone who can manage this board can do that." : "You can view this board, not change it.", "Ask the board's owner.");
      if (handler.starts && me.kind === "agent" && meta.paused) refuse("not_allowed", "A person paused all agents on this board.", "Start nothing new. Finish or hand back what you hold, then wait: wb_task_wait tells you when stop is over.");
      if (handler.grows && this.ctx.storage.sql.databaseSize > LIMITS.boardBytes) refuse("full", "This board is full.", "Ask its owner to remove old tasks.");
      const now = Date.now();
      if (now - meta.active_at > HOUR) this.exec("UPDATE meta SET active_at = ? WHERE id = 1", now);
      if (!meta.paused) this.sweep(now);
      return handler.run(this, me, isRecord(input) ? input : {}, spare);
    });
    if (this.#erase) await this.erase();
    return result;
  }

  private async spare(): Promise<Spare> {
    const board = this.meta()?.board ?? "";
    const code = secret();
    const join = `${board}-${joinCode()}`;
    const key = `${KEY_PREFIX}${board}_${secret()}`;
    const [codeHash, joinHash, keyHash] = await Promise.all([hash(code), hash(join), hash(key)]);
    return { code, codeHash, join, joinHash, key, keyHash };
  }

  async fetch(request: Request): Promise<Response> {
    const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
    const held0 = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    const row = held0 && held0.until >= Date.now() ? this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", held0.member) : undefined;
    if (!row) return Response.json(refusal("not_allowed", "That ticket isn't good.", "Ask for a new one."), { status: 401 });
    const me: Member = { ...row, lists: parse(row.lists) };
    const pair = new WebSocketPair();
    const held: Socket = { member: me.id, kind: me.kind, lists: me.lists };
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.ctx.acceptWebSocket(pair[1], [me.kind, me.id]);
    pair[1].serializeAttachment(held);
    if (me.kind === "person") for (const socket of this.ctx.getWebSockets("person")) if (socket !== pair[1]) send(socket, '{"type":"changed"}');
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage() {}

  webSocketClose(socket: WebSocket) {
    const held = socket.deserializeAttachment() as Socket | null;
    shut(socket, "bye");
    if (held?.kind === "person") for (const other of this.ctx.getWebSockets("person")) if (other !== socket) send(other, '{"type":"changed"}');
  }

  async alarm() {
    const meta = this.meta();
    if (!meta) return;
    const now = Date.now();
    const unopened = !meta.opened_at && now - meta.created_at >= LIMITS.unopenedDays * DAY;
    if (unopened || now - meta.active_at >= LIMITS.idleDays * DAY) return this.erase();
    await this.ctx.storage.setAlarm(meta.opened_at ? meta.active_at + LIMITS.idleDays * DAY : meta.created_at + LIMITS.unopenedDays * DAY);
  }

  private async erase() {
    this.#erase = false;
    for (const socket of this.ctx.getWebSockets()) shut(socket, "board gone");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#made = false;
  }

  private actor(tokenHash: string, pendingOk = false): Member {
    const meta = this.meta();
    if (!meta) refuse("board_gone", "This board was deleted.", "Stop.");
    const row = this.one<MemberDb>("SELECT * FROM members WHERE token_hash = ?", tokenHash);
    if (!row || row.status === "removed") refuse("key_revoked", "That key no longer works on this board.", "Stop and tell your person.");
    if (row.status === "pending" && !pendingOk) refuse("not_allowed", "No person has allowed you on this board yet.", "Reply to your person, then call wb_task_wait: it answers as soon as they allow you.");
    const now = Date.now();
    if (!row.seen_at || now - row.seen_at > 30_000) this.exec("UPDATE members SET seen_at = ? WHERE id = ?", now, row.id);
    if (row.kind === "person" && !meta.opened_at) this.exec("UPDATE meta SET opened_at = ?, active_at = ? WHERE id = 1", now, now);
    return { ...row, lists: parse(row.lists) };
  }

  private throttle(me: Member, write: boolean) {
    const scale = me.kind === "agent" ? 1 : 5;
    const now = Date.now();
    const calls = this.#calls.get(me.id) ?? { all: [], writes: [] };
    this.#calls.set(me.id, calls);
    const check = (times: number[], most: number, what: string) => {
      while (times.length && times[0]! <= now - MINUTE) times.shift();
      if (times.length >= most) refuse("too_many", `You're calling too fast: ${most} ${what} a minute is the most.`, "Wait the seconds in retry_after, then call again.", Math.max(1, Math.ceil((times[0]! + MINUTE - now) / 1000)));
    };
    check(calls.all, LIMITS.callsPerMinute * scale, "calls");
    if (write) check(calls.writes, LIMITS.writesPerMinute * scale, "writes");
    calls.all.push(now);
    if (write) calls.writes.push(now);
  }

  private sweep(now: number) {
    for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'working' AND lease_until IS NOT NULL AND lease_until < ?", now)) {
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      this.line(task.id, `${this.who(task.holder).name}'s hold lapsed`);
      this.ready({ ...task, state: "open", holder: null });
    }
  }

  private who(id: string | null): Who {
    if (!id) return { id: "", kind: "person", name: "Someone", look: NOBODY };
    const known = this.#whos.get(id);
    if (known) return known;
    if (id === PEOPLE) {
      const owner = this.one<{ id: string }>("SELECT id FROM members WHERE kind = 'person' AND status = 'active' AND role = 'manage' ORDER BY created_at");
      const base = owner ? this.who(owner.id) : null;
      const people: Who = { id: PEOPLE, kind: "person", name: base?.name ?? UNNAMED, look: base?.look ?? NOBODY };
      this.#whos.set(id, people);
      return people;
    }
    const row = this.one<{ id: string; kind: Kind; name: string; look: string | null; mark: string | null }>("SELECT id, kind, name, look, mark FROM members WHERE id = ?", id);
    const who: Who = row ? { id: row.id, kind: row.kind, name: row.name, look: this.lookOf(row), ...(isMark(row.mark) ? { mark: row.mark } : {}) } : { id, kind: "person", name: "Someone", look: NOBODY };
    this.#whos.set(id, who);
    return who;
  }

  private lookOf(row: { id: string; look: string | null }): Look {
    return (row.look ? validLook(JSON.parse(row.look)) : null) ?? lookFor(row.id);
  }

  // WHY: whoever just arrived gets a face, in the tint the board has used least, so the people and agents on one board are easy to tell apart
  private dress(wanted?: unknown) {
    for (const row of this.all<{ id: string }>("SELECT id FROM members WHERE look IS NULL AND status != 'removed'")) {
      const used = this.all<{ look: string }>("SELECT look FROM members WHERE look IS NOT NULL AND status != 'removed'").map((one) => validLook(JSON.parse(one.look))?.tint);
      const tint = [...LOOK_TINTS].sort((a, b) => used.filter((one) => one === a).length - used.filter((one) => one === b).length)[0]!;
      this.exec("UPDATE members SET look = ? WHERE id = ?", JSON.stringify(validLook(wanted) ?? randomLook(tint)), row.id);
    }
  }

  // WHY: what an agent says it is picks its name on the board and its app's mark, unless a person chose a face for it instead
  private identify(id: string, said: unknown) {
    const app = appOf(said);
    if (!app) return;
    this.exec("UPDATE members SET client = ?, mark = CASE WHEN mark = 'off' THEN 'off' ELSE ? END WHERE id = ? AND kind = 'agent'", app.name, app.mark ?? null, id);
    this.#changed = true;
  }

  private unique(name: string): string {
    const taken = new Set(this.all<{ name: string }>("SELECT name FROM members WHERE status != 'removed'").map((row) => row.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const next = `${name.slice(0, LIMITS.name - String(n).length - 1)} ${n}`;
      if (!taken.has(next.toLowerCase())) return next;
    }
  }

  private room(kind: Kind) {
    const have = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE kind = ? AND status != 'removed'", kind)!.n;
    const most = kind === "agent" ? LIMITS.agents : LIMITS.people;
    if (have >= most) refuse("full", `This board already has ${most} ${kind === "agent" ? "agents" : "people"}.`, "Ask the board's owner to remove one first.");
  }

  private line(task: string, words: string, by: string | null = null, kind: PostKind = "line", mentions: string[] = [], ref: string | null = null): number {
    this.exec("INSERT INTO posts (task, by, kind, text, mentions, ref, at) VALUES (?, ?, ?, ?, ?, ?, ?)", task, by, kind, words, mentions.length ? JSON.stringify(mentions) : null, ref, Date.now());
    this.#changed = true;
    return this.one<{ seq: number }>("SELECT last_insert_rowid() AS seq")!.seq;
  }

  private event(kind: string, task: TaskDb | null, to: string | null, words: string, list: string | null = null) {
    this.exec("INSERT INTO events (at, task, kind, to_, list, text) VALUES (?, ?, ?, ?, ?, ?)", Date.now(), task?.id ?? null, kind, to, list, words);
    const seq = this.cursor();
    if (seq % 500 === 0) this.exec("DELETE FROM events WHERE seq <= ?", seq - KEPT_EVENTS);
    this.#pointers.add(to ?? (list ? `list:${list}` : "*"));
  }

  private ready(task: TaskDb) {
    if (task.state !== "open" || this.blockers(task.id).length || this.kids(task.id)) return;
    if (!this.okd(task) && task.for_ !== task.added_by) return;
    if (task.for_ === PEOPLE) return;
    if (task.for_) return this.event("given", task, task.for_, `${task.id} ${quote(task.title)} is yours to take.`);
    this.event("ready", task, null, `${task.id} ${quote(task.title)} is ready to take.`, task.list);
  }

  // WHY: an agent that leaves a decision for its person is waiting on it, so what the person says there comes back to that agent
  private leftFor(me: Member, task: TaskDb): boolean {
    return me.kind === "person" && task.for_ === PEOPLE && this.who(task.added_by).kind === "agent";
  }

  private okd(task: TaskDb): boolean {
    return Boolean(task.ok_by) || this.who(task.added_by).kind === "person";
  }

  private blockers(id: string): string[] {
    return this.all<{ on_: string }>("SELECT d.on_ FROM deps d JOIN tasks t ON t.id = d.on_ WHERE (d.task = ? OR d.task = (SELECT parent FROM tasks WHERE id = ?)) AND t.state != 'done'", id, id).map((row) => row.on_);
  }

  private kids(id: string): number {
    return this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE parent = ?", id)!.n;
  }

  private sees(me: Member, task: TaskDb): boolean {
    return me.kind === "person" || !me.lists || me.lists.includes(task.list) || task.for_ === me.id || task.holder === me.id || task.added_by === me.id;
  }

  private takeable(me: Member, task: TaskDb, blocked: boolean): boolean {
    if (task.state !== "open" || blocked) return false;
    if (task.for_ === PEOPLE) return me.kind === "person";
    if (task.for_ && task.for_ !== me.id) return false;
    if (me.kind === "agent" && me.lists && !me.lists.includes(task.list) && task.for_ !== me.id) return false;
    return me.kind === "person" || task.added_by === me.id || this.okd(task);
  }

  private rows(me: Member, tasks: TaskDb[]): TaskRow[] {
    const open = new Map<string, string[]>();
    for (const dep of this.all<{ task: string; on_: string }>("SELECT d.task, d.on_ FROM deps d JOIN tasks t ON t.id = d.on_ WHERE t.state != 'done'")) open.set(dep.task, [...(open.get(dep.task) ?? []), dep.on_]);
    const plans = new Map(this.all<{ parent: string; total: number; done: number }>("SELECT parent, COUNT(*) AS total, SUM(state = 'done') AS done FROM tasks WHERE parent IS NOT NULL GROUP BY parent").map((plan) => [plan.parent, { done: plan.done, total: plan.total }]));
    const settled = new Set(this.all<TaskDb>("SELECT * FROM tasks WHERE id IN (SELECT DISTINCT parent FROM tasks WHERE parent IS NOT NULL)").filter((plan) => this.okd(plan)).map((plan) => plan.id));
    return tasks.map((task) => ({ ...this.shape(me, task, [...(open.get(task.id) ?? []), ...(task.parent ? (open.get(task.parent) ?? []) : [])], plans.get(task.id), !task.parent || settled.has(task.parent)), ...(task.note ? { note: task.note } : {}) }));
  }

  private shape(me: Member, task: TaskDb, blockedBy: string[], plan: { done: number; total: number } | undefined, planOkd: boolean): TaskRow {
    const closed = isClosed(task.state);
    const waitsOk = !closed && planOkd && !task.ok_by && this.who(task.added_by).kind === "agent" && task.for_ !== PEOPLE && (plan ? true : task.state === "open" && task.for_ !== task.added_by);
    const need: Need | undefined = task.state === "needs-person" ? (task.need ?? "review") : waitsOk ? "ok" : undefined;
    const ask = task.ask ? (JSON.parse(task.ask) as { question: string }) : undefined;
    return {
      id: task.id,
      n: task.n,
      title: task.title,
      list: task.list,
      state: task.state === "open" && blockedBy.length ? "blocked" : task.state,
      ...(need ? { need } : {}),
      ...(task.for_ ? { for: this.who(task.for_) } : {}),
      ...(task.holder ? { holder: this.who(task.holder) } : {}),
      addedBy: this.who(task.added_by),
      ...(task.ok_by ? { okBy: this.who(task.ok_by) } : {}),
      ...(task.lease_until ? { leaseUntil: task.lease_until } : {}),
      ...(me.kind === "agent" && task.holder === me.id && (task.state === "working" || task.state === "needs-person") ? { epoch: task.epoch } : {}),
      ...(task.parent ? { parent: task.parent } : {}),
      ...(plan ? { plan } : {}),
      blockedBy,
      ...(task.due ? { due: task.due } : {}),
      ...(task.priority ? { priority: task.priority } : {}),
      ...(need === "answer" && ask ? { question: ask.question } : {}),
      ...(task.result ? { result: task.summary ?? headline(task.result), version: task.version } : {}),
      ...(task.why ? { why: headline(task.why) } : {}),
      ...(me.kind === "agent" && !plan && this.takeable(me, task, blockedBy.length > 0) ? { ready: true } : {}),
      updatedAt: task.updated_at,
      ...(task.closed_at ? { closedAt: task.closed_at } : {})
    };
  }

  private task(me: Member, id: unknown): TaskDb {
    const task = typeof id === "string" ? this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id.trim()) : undefined;
    if (!task || !this.sees(me, task)) refuse("not_found", `No task has the id ${typeof id === "string" ? id : "you sent"} on this board.`, "Find tasks with wb_tasks_find.");
    return task;
  }

  private member(me: Member, name: string): Who {
    if (name.toLowerCase() === "me") return this.who(me.id);
    if (PEOPLE_WORDS.includes(name.toLowerCase())) return this.who(PEOPLE);
    const active = this.all<{ id: string; name: string }>("SELECT id, name FROM members WHERE status = 'active'");
    const found = active.find((row) => row.id === name) ?? active.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (!found) refuse("invalid", `No one on this board is called ${quote(name)}.`, `Use one of: ${active.map((row) => row.name).join(", ")}.`);
    return this.who(found.id);
  }

  private list(name: string | undefined): ListDb {
    const lists = this.all<ListDb>("SELECT * FROM lists ORDER BY pos");
    const found = name ? (lists.find((row) => row.id === name) ?? lists.find((row) => row.name.toLowerCase() === name.toLowerCase())) : lists.find((row) => row.id === GENERAL);
    if (!found) refuse("invalid", `This board has no list called ${quote(name ?? "")}.`, `Use one of: ${lists.map((row) => row.name).join(", ")}.`);
    return found;
  }

  private memberRow(me: Member, row: MemberDb, live: Set<string>): MemberRow {
    const now = Date.now();
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      look: this.lookOf(row),
      ...(isMark(row.mark) ? { mark: row.mark } : {}),
      role: row.role,
      status: row.status === "pending" ? "pending" : "active",
      lists: parse(row.lists),
      ...(row.place ? { where: row.place } : {}),
      ...(row.host ? { host: row.host } : {}),
      ...(row.client ? { client: row.client } : {}),
      live: live.has(row.id) || (row.kind === "agent" && row.seen_at !== null && now - row.seen_at < LIVE_MS),
      ...(row.seen_at ? { seenAt: row.seen_at } : {}),
      ...(row.status === "pending" ? { askedAt: row.created_at } : {}),
      ...(row.id === me.id ? { you: true as const } : {})
    };
  }

  view(me: Member): BoardView {
    const meta = this.meta()!;
    const since = Date.now() - DAY;
    const tasks = this.all<TaskDb>("SELECT * FROM tasks WHERE closed_at IS NULL OR closed_at > ? ORDER BY n", since).filter((task) => this.sees(me, task));
    const live = new Set(this.ctx.getWebSockets().map((socket) => (socket.deserializeAttachment() as Socket).member));
    const members = this.all<MemberDb>("SELECT * FROM members WHERE status != 'removed' ORDER BY kind DESC, created_at").map((row) => this.memberRow(me, row, live));
    const counts = new Map(this.all<{ list: string; n: number }>("SELECT list, COUNT(*) AS n FROM tasks WHERE closed_at IS NULL AND parent IS NULL GROUP BY list").map((row) => [row.list, row.n]));
    const lists: ListRow[] = this.all<ListDb>("SELECT * FROM lists ORDER BY pos").map((row) => ({ id: row.id, name: row.name, tint: row.tint, open: counts.get(row.id) ?? 0 }));
    const closed = { done: 0, failed: 0, stopped: 0 };
    for (const task of tasks) if (!task.parent && (task.state === "done" || task.state === "failed" || task.state === "stopped")) closed[task.state]++;
    return { id: meta.board, title: meta.title, paused: Boolean(meta.paused), review: Boolean(meta.review), claimed: !meta.claim_hash, me: members.find((row) => row.id === me.id)!, members, lists, tasks: this.rows(me, tasks), closed, invites: me.role === "manage" ? this.one<{ n: number }>("SELECT COUNT(*) AS n FROM invites WHERE kind = 'person' AND used_by IS NULL AND expires_at > ?", Date.now())!.n : 0, cursor: this.cursor() };
  }

  private names(): Record<string, string> {
    return Object.fromEntries(this.all<ListDb>("SELECT * FROM lists").map((row) => [row.id, row.name]));
  }

  private cursor(): number {
    return this.one<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM events")?.seq ?? 0;
  }

  find(me: Member, args: Args) {
    const states = strings(args, "state", 7);
    const list = text(args, "list", LIMITS.listName);
    const words = text(args, "text", 200)?.toLowerCase();
    const after = count(args, "page") ?? (typeof args.since === "string" && /^\d+$/.test(args.since) ? Number(args.since) : 0);
    const listId = list ? this.list(list).id : undefined;
    const mentioned = flag(args, "mentions") ? new Set(this.all<{ task: string }>("SELECT DISTINCT task FROM posts WHERE mentions LIKE ?", `%"${me.id}"%`).map((row) => row.task)) : undefined;
    const rows = this.rows(
      me,
      this.all<TaskDb>("SELECT * FROM tasks WHERE n > ? ORDER BY n", after).filter((task) => this.sees(me, task))
    ).filter((row) => {
      if (listId && row.list !== listId) return false;
      if (words && !row.title.toLowerCase().includes(words)) return false;
      if (flag(args, "mine") && row.for?.id !== me.id && row.holder?.id !== me.id) return false;
      if (mentioned && !mentioned.has(row.id)) return false;
      if (flag(args, "ready") && !("ready" in row)) return false;
      return states.length ? states.includes(row.state) : !isClosed(row.state);
    });
    const page = rows.slice(0, LIMITS.find);
    return { tasks: page, ...(rows.length > page.length ? { next_page: String(page.at(-1)!.n) } : {}), lists: this.names(), cursor: this.cursor() };
  }

  read(me: Member, args: Args): TaskDetail & { lists: Record<string, string> } {
    const task = this.task(me, args.id);
    if (me.kind === "agent" && task.holder === me.id && task.state === "working" && task.lease_until) {
      task.lease_until = Date.now() + LEASE;
      this.exec("UPDATE tasks SET lease_until = ? WHERE id = ?", task.lease_until, task.id);
    }
    const from = typeof args.posts_since === "string" ? args.posts_since : args.since;
    const since = typeof from === "string" ? Number(from.replace(/^pst_/, "")) || 0 : 0;
    const files = new Map<number, FileRef[]>();
    for (const file of this.all<{ id: string; post: number; name: string; type: string; size: number }>("SELECT id, post, name, type, size FROM files WHERE task = ? ORDER BY at", task.id)) files.set(file.post, [...(files.get(file.post) ?? []), { id: file.id, name: file.name, type: file.type, size: file.size }]);
    const lastResult = this.one<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM posts WHERE task = ? AND kind = 'result'", task.id)?.seq ?? 0;
    const posts = this.all<PostDb>("SELECT * FROM posts WHERE task = ? AND seq > ? ORDER BY seq", task.id, since);
    const last = this.one<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM posts WHERE task = ?", task.id)?.seq ?? 0;
    this.exec("INSERT INTO seen (member, task, post) VALUES (?, ?, ?) ON CONFLICT(member, task) DO UPDATE SET post = excluded.post", me.id, task.id, last);
    const children = this.all<TaskDb>("SELECT * FROM tasks WHERE parent = ? ORDER BY n", task.id).filter((child) => this.sees(me, child));
    const ask = task.ask ? (JSON.parse(task.ask) as { question: string; choices: string[]; recommend?: string }) : undefined;
    const [row] = this.rows(me, [task]);
    return {
      task: row!,
      ...(task.done_when ? { doneWhen: task.done_when } : {}),
      children: this.rows(me, children),
      blockers: this.all<TaskDb>("SELECT t.* FROM deps d JOIN tasks t ON t.id = d.on_ WHERE d.task = ? OR d.task = ? ORDER BY t.n", task.id, task.parent).map((one) => ({ id: one.id, title: this.sees(me, one) ? one.title : "A task on a list you don't work on", state: one.state })),
      ...(task.result ? { result: { text: task.result, ...(task.checked ? { checked: task.checked } : {}), version: task.version, ...(task.result_by ? { by: this.who(task.result_by) } : {}), at: task.result_at ?? task.updated_at, ...(files.get(lastResult) ? { files: files.get(lastResult)! } : {}) } } : {}),
      ...(task.state === "needs-person" && task.need === "answer" && ask ? { ask: { ...ask, ...(task.asked_by ? { by: this.who(task.asked_by) } : {}), at: task.asked_at ?? task.updated_at } } : {}),
      ...(task.approved_by ? { approval: { by: this.who(task.approved_by), version: task.approved_version ?? task.version, at: task.approved_at ?? task.updated_at } } : {}),
      posts: posts.map((post): Post => ({ id: `pst_${post.seq}`, ...(post.by ? { by: this.who(post.by) } : {}), kind: post.kind, text: post.text, at: post.at, ...(post.mentions ? { mentions: (JSON.parse(post.mentions) as string[]).map((id) => this.who(id)) } : {}), ...(files.get(post.seq) ? { files: files.get(post.seq)! } : {}) })),
      cursor: `pst_${last}`,
      lists: this.names()
    };
  }

  take(me: Member, args: Args) {
    const now = Date.now();
    let task: TaskDb;
    if (typeof args.id === "string" && args.id) task = this.task(me, args.id);
    else {
      const list = this.list(text(args, "list", LIMITS.listName, true));
      const open = this.all<TaskDb>("SELECT * FROM tasks WHERE list = ? AND state = 'open' ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'low' THEN 2 ELSE 1 END, due IS NULL, due, n", list.id);
      const next = open.find((one) => !this.kids(one.id) && this.takeable(me, one, this.blockers(one.id).length > 0));
      if (!next) refuse("not_found", `Nothing on ${list.name} is ready for you.`, "Wait with wb_task_wait, or look at another list.");
      task = next;
    }
    if (this.kids(task.id)) refuse("not_allowed", "That task is a plan. Its steps are the work.", "Read it with wb_task_read and take one of its steps.");
    if (task.holder === me.id && task.state === "working") {
      if (me.kind === "agent") this.exec("UPDATE tasks SET lease_until = ? WHERE id = ?", now + LEASE, task.id);
      return this.lease(me, { ...task, lease_until: now + LEASE });
    }
    if (task.state === "working") refuse("taken", `${this.who(task.holder).name} holds it${task.lease_until ? ` until ${new Date(task.lease_until).toISOString()}` : ""}.`, `Take another, or mention ${this.who(task.holder).name} in it.`);
    if (task.state === "needs-person") refuse("not_allowed", "It's waiting on a person.", "Take another.");
    if (isClosed(task.state)) refuse("not_allowed", `It's ${task.state}.`, "Take another. Only a person reopens a closed task.");
    const waits = this.blockers(task.id);
    if (waits.length) refuse("not_allowed", `It waits on ${waits.join(", ")}.`, "Take another, or wait for those to be done.");
    if (task.for_ === PEOPLE && me.kind === "agent") refuse("not_allowed", "That task is for your person.", "Take another, or wait with wb_task_wait for what they decide.");
    if (task.for_ && task.for_ !== PEOPLE && task.for_ !== me.id) refuse("not_allowed", `That task is for ${this.who(task.for_).name}.`, "Take another.");
    if (me.kind === "agent" && me.lists && !me.lists.includes(task.list) && task.for_ !== me.id) refuse("not_allowed", "That task is on a list you don't work on.", "Take one from your own lists.");
    if (!this.takeable(me, task, false)) refuse("not_allowed", `${this.who(task.added_by).name} added this and no person has OK'd it yet.`, "Take another. A person OKs it on the board.");
    const lease = me.kind === "agent" ? now + LEASE : null;
    this.exec("UPDATE tasks SET state = 'working', holder = ?, epoch = epoch + 1, lease_until = ?, updated_at = ? WHERE id = ?", me.id, lease, now, task.id);
    const seq = this.line(task.id, `${me.name} took it`);
    this.exec("INSERT INTO seen (member, task, post) VALUES (?, ?, ?) ON CONFLICT(member, task) DO UPDATE SET post = excluded.post", me.id, task.id, seq);
    this.parent(task.parent);
    return this.lease(me, { ...task, epoch: task.epoch + 1, lease_until: lease });
  }

  private lease(me: Member, task: TaskDb) {
    return { id: task.id, title: task.title, ...(task.done_when ? { done_when: task.done_when } : {}), ...(me.kind === "agent" && task.lease_until ? { lease: { epoch: task.epoch, seconds_left: Math.max(0, Math.round((task.lease_until - Date.now()) / 1000)), until: new Date(task.lease_until).toISOString() } } : { lease: { epoch: task.epoch } }) };
  }

  add(me: Member, args: Args) {
    const ref = text(args, "ref", 100);
    const before = ref ? this.one<{ task: string }>("SELECT task FROM refs WHERE member = ? AND ref = ?", me.id, ref) : undefined;
    if (before) return { id: before.task, ok: true, again: true };
    const plan = Array.isArray(args.plan) ? args.plan : [];
    if (plan.length > LIMITS.plan) refuse("invalid", `A plan takes up to ${LIMITS.plan} steps; yours has ${plan.length}.`, "Split it into two plans.");
    const open = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE closed_at IS NULL")!.n;
    if (open + 1 + plan.length > LIMITS.openTasks) refuse("full", `This board holds ${LIMITS.openTasks} open tasks and has ${open}.`, "Settle something first.");
    if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks")!.n + 1 + plan.length > LIMITS.tasks) refuse("full", `This board holds ${LIMITS.tasks} tasks, counting closed ones.`, "Ask a person to remove old ones.");
    const under = typeof args.step_of === "string" && args.step_of ? this.task(me, args.step_of) : null;
    if (under) {
      if (plan.length) refuse("invalid", "A step can't carry a plan of its own.", "Send step_of or plan, not both.");
      if (under.parent) refuse("invalid", "That task is already a step, and steps don't have steps.", `Add it to the plan instead: step_of ${under.parent}.`);
      if (isClosed(under.state)) refuse("not_allowed", `That task is ${under.state}.`, "A person can reopen it first.");
      if (!this.kids(under.id) && under.state !== "open") refuse("not_allowed", "Someone holds that task, so it can't be split into steps now.", "Post in it, or add a task of its own.");
    }
    const named = text(args, "list", LIMITS.listName);
    const list = under && !named ? this.list(under.list) : this.listOrNew(me, named);
    if (me.kind === "agent" && me.lists && !me.lists.includes(list.id)) refuse("not_allowed", `You don't work on ${list.name}.`, `Add it to one of your lists: ${me.lists.map((id) => this.list(id).name).join(", ")}.`);
    const blockedBy = strings(args, "blocked_by", LIMITS.blockedBy).map((id) => this.task(me, id).id);
    const id = this.insert(me, args, list.id, under?.id ?? null);
    for (const on of blockedBy) this.exec("INSERT OR IGNORE INTO deps (task, on_) VALUES (?, ?)", id, on);
    const first = text(args, "text", LIMITS.post);
    if (first) this.line(id, first, me.id, "post");
    const kids: string[] = [];
    for (const [index, step] of plan.entries()) {
      if (!isRecord(step)) refuse("invalid", `Step ${index + 1} of the plan isn't an object.`, "Send each step as { title, for, done_when, blocked_by, text, due, priority, list }.");
      const own = typeof step.list === "string" && step.list.trim() ? this.listOrNew(me, text(step, "list", LIMITS.listName)) : list;
      if (me.kind === "agent" && me.lists && !me.lists.includes(own.id)) refuse("not_allowed", `Step ${index + 1} is on ${own.name}, which you don't work on.`, "Leave its list out, or use one of yours.");
      const kid = this.insert(me, step, own.id, id);
      const said = text(step, "text", LIMITS.post);
      if (said) this.line(kid, said, me.id, "post");
      kids.push(kid);
    }
    for (const [index, step] of plan.entries()) {
      for (const number of Array.isArray((step as Args).blocked_by) ? ((step as Args).blocked_by as unknown[]) : []) {
        const on = typeof number === "number" && Number.isInteger(number) ? kids[number - 1] : undefined;
        if (!on) refuse("invalid", `Step ${index + 1} is blocked by step ${String(number)}, which isn't in the plan.`, `Use step numbers from 1 to ${plan.length}.`);
        if ((number as number) - 1 >= index) refuse("cycle", `Step ${index + 1} can only wait on a step before it.`, "Order the steps so each waits on earlier ones.");
        this.exec("INSERT OR IGNORE INTO deps (task, on_) VALUES (?, ?)", kids[index]!, on);
      }
    }
    if (ref) this.exec("INSERT INTO refs (member, ref, task) VALUES (?, ?, ?)", me.id, ref, id);
    this.parent(under?.id ?? null);
    for (const one of [id, ...kids]) this.ready(this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", one)!);
    const task = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id)!;
    const forPerson = me.kind === "agent" && task.for_ === PEOPLE;
    const waits = me.kind === "agent" && !this.okd(task) && !forPerson && (plan.length > 0 || task.for_ !== me.id);
    return { id, ok: true, list: list.name, ...(kids.length ? { steps: kids } : {}), ...(forPerson ? { now: "It waits for your person under Needs you, and no agent can take it. What they decide comes to you through wb_task_wait." } : waits ? { needs_ok: true, now: "Waiting for a person's OK before another agent can take it. You can take it yourself." } : {}) };
  }

  // WHY: a list named on a task that doesn't exist yet is made, so an agent can organise its own plan; an agent kept to some lists gets the new one too
  private listOrNew(me: Member, name: string | undefined): ListDb {
    if (!name) return this.list(undefined);
    const lists = this.all<ListDb>("SELECT * FROM lists ORDER BY pos");
    const found = lists.find((row) => row.id === name) ?? lists.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (found) return found;
    if (lists.length >= LIMITS.lists) refuse("full", `This board has ${LIMITS.lists} lists, the most it holds.`, `Use one of: ${lists.map((row) => row.name).join(", ")}.`);
    const made: ListDb = { id: shortId(), name: oneLine(name, LIMITS.listName), tint: TINTS[lists.length % TINTS.length]!, pos: (lists.at(-1)?.pos ?? 0) + 1 };
    this.exec("INSERT INTO lists (id, name, tint, pos) VALUES (?, ?, ?, ?)", made.id, made.name, made.tint, made.pos);
    if (me.kind === "agent" && me.lists) {
      me.lists = [...me.lists, made.id];
      this.exec("UPDATE members SET lists = ? WHERE id = ?", JSON.stringify(me.lists), me.id);
    }
    this.#changed = true;
    return made;
  }

  private insert(me: Member, args: Args, list: string, parent: string | null): string {
    const title = oneLine(text(args, "title", LIMITS.title, true), LIMITS.title);
    const doneWhen = text(args, "done_when", LIMITS.doneWhen);
    const due = text(args, "due", 10);
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) refuse("invalid", "due takes a date like 2026-12-31.", "Send due as YYYY-MM-DD.");
    const priority = text(args, "priority", 10);
    if (priority && priority !== "high" && priority !== "low" && priority !== "normal") refuse("invalid", "priority takes high or low.", "Leave priority out for a normal task.");
    const owner = text(args, "for", LIMITS.name + 10);
    const forId = owner ? this.member(me, owner).id : null;
    const now = Date.now();
    let id = taskId();
    while (this.one("SELECT 1 AS x FROM tasks WHERE id = ?", id)) id = taskId();
    this.exec("UPDATE meta SET task_seq = task_seq + 1 WHERE id = 1");
    this.exec("INSERT INTO tasks (id, n, title, list, state, for_, parent, done_when, due, priority, added_by, ok_by, created_at, updated_at) VALUES (?, (SELECT task_seq FROM meta), ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)", id, title, list, forId, parent, doneWhen ?? null, due ?? null, priority === "high" || priority === "low" ? priority : null, me.id, me.kind === "person" ? me.id : null, now, now);
    this.#changed = true;
    return id;
  }

  private drop(id: string) {
    const now = Date.now();
    this.exec("UPDATE members SET status = 'removed', token_hash = NULL WHERE id = ?", id);
    this.exec("DELETE FROM invites WHERE created_by = ? AND used_by IS NULL", id);
    for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE holder = ? AND closed_at IS NULL", id)) {
      this.exec("UPDATE tasks SET state = CASE WHEN state = 'working' THEN 'open' ELSE state END, holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      if (task.state === "working") this.ready({ ...task, state: "open", holder: null });
    }
    this.exec("UPDATE tasks SET for_ = NULL WHERE for_ = ? AND closed_at IS NULL", id);
    // WHY: the screen hears it was removed before its connection closes, since a close isn't always passed on by everything between the board and the browser
    for (const socket of this.ctx.getWebSockets(id)) {
      send(socket, '{"type":"removed"}');
      shut(socket, "removed");
    }
    this.#changed = true;
  }

  private fresh(me: Member, task: TaskDb) {
    if (me.kind !== "agent") return;
    const seen = this.one<{ post: number }>("SELECT post FROM seen WHERE member = ? AND task = ?", me.id, task.id)?.post ?? 0;
    const newer = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM posts WHERE task = ? AND seq > ? AND by IS NOT NULL AND by != ?", task.id, seen, me.id)!.n;
    if (newer) refuse("moved_on", `${newer} newer ${newer === 1 ? "post" : "posts"} landed since you read it.`, `Read it again with wb_task_read { "id": "${task.id}", "posts_since": "pst_${seen}" }, then decide again.`);
  }

  private touch(me: Member, task: TaskDb, seq: number) {
    this.exec("INSERT INTO seen (member, task, post) VALUES (?, ?, ?) ON CONFLICT(member, task) DO UPDATE SET post = excluded.post", me.id, task.id, seq);
    if (me.kind === "agent" && task.holder === me.id && task.state === "working") this.exec("UPDATE tasks SET lease_until = ? WHERE id = ?", Date.now() + LEASE, task.id);
  }

  reply(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const hasFiles = Array.isArray(args.files) && args.files.length > 0;
    const words = text(args, "text", LIMITS.post, !hasFiles) ?? "";
    const ref = text(args, "ref", 100);
    const before = ref ? this.one<{ seq: number }>("SELECT seq FROM posts WHERE task = ? AND by = ? AND ref = ?", task.id, me.id, ref) : undefined;
    if (before) return { ok: true, id: `pst_${before.seq}`, again: true };
    this.fresh(me, task);
    if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM posts WHERE task = ?", task.id)!.n >= LIMITS.posts) refuse("full", `This thread has ${LIMITS.posts} posts, the most a task holds.`, "Settle the task, and carry on in a new one if there's more to do.");
    const mentions = strings(args, "mention", 10).map((name) => this.member(me, name));
    const seq = this.line(task.id, words, me.id, "post", mentions.map((who) => who.id), ref ?? null);
    const files = this.attach(me, task, seq, args.files);
    this.touch(me, task, seq);
    this.exec("UPDATE tasks SET note = ?, updated_at = ? WHERE id = ?", words ? headline(words) : `Posted ${files.map((file) => file.name).join(", ")}`, Date.now(), task.id);
    const told = new Set([me.id]);
    for (const who of mentions) {
      told.add(who.id);
      this.event("mention", task, who.id, `${me.name} mentioned you in ${task.id} ${quote(task.title)}.`);
    }
    for (const id of [task.holder, task.for_]) {
      if (!id || id === PEOPLE || told.has(id)) continue;
      told.add(id);
      this.event("post", task, id, `${me.name} posted in ${task.id} ${quote(task.title)}.`);
    }
    if (this.leftFor(me, task)) this.event("post", task, task.added_by, `${me.name} posted in ${task.id} ${quote(task.title)}, which you left for your person.`);
    return { ok: true, id: `pst_${seq}`, ...(files.length ? { files } : {}) };
  }

  // WHY: files live with the post that carried them, inside the board, readable only with a key or link to this board
  private attach(me: Member, task: TaskDb, seq: number, given: unknown): FileRef[] {
    if (given === undefined || given === null) return [];
    if (!Array.isArray(given)) refuse("invalid", "files takes a list.", 'Send files as [{ "name": "notes.md", "text": "..." }], or with "base64" for images and PDFs.');
    if (given.length > LIMITS.filesPerPost) refuse("invalid", `A post takes up to ${LIMITS.filesPerPost} files; yours has ${given.length}.`, "Send the rest in another post.");
    let used = this.one<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM files")!.n;
    const kinds = Object.values(FILE_TYPES).join(", ");
    return given.map((file, index): FileRef => {
      if (!isRecord(file)) refuse("invalid", `File ${index + 1} isn't an object.`, 'Send { "name", "text" } or { "name", "base64" }.');
      const name = oneLine(file.name, 80).replace(/[\\/]/g, "-");
      if (!name) refuse("invalid", `File ${index + 1} has no name.`, "Send a name with its extension, like notes.md.");
      const type = typeof file.type === "string" && FILE_TYPES[file.type] ? file.type : typeOfName(name);
      if (!type) refuse("invalid", `${name} isn't a kind of file a board keeps.`, `Send one of: ${kinds}.`);
      const bytes = bytesOf(file);
      if (!bytes) refuse("invalid", `${name} has no content.`, type.startsWith("text/") || type === "application/json" ? "Send its content as text." : "Send its content as base64.");
      if (bytes.length > LIMITS.fileBytes) refuse("invalid", `${name} is ${bytes.length} bytes; a file takes up to ${LIMITS.fileBytes}.`, "Send a smaller one, or a link to it in the text.");
      used += bytes.length;
      if (used > LIMITS.boardFileBytes) refuse("full", "This board's files are at their limit.", "Ask a person to remove old tasks with files.");
      const id = `fil_${shortId()}`;
      this.exec("INSERT INTO files (id, task, post, name, type, size, data, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, task.id, seq, name, type, bytes.length, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), me.id, Date.now());
      return { id, name, type, size: bytes.length };
    });
  }

  file(me: Member, args: Args): { name: string; type: string; size: number; data: ArrayBuffer } {
    const task = this.task(me, args.id);
    const row = this.one<{ name: string; type: string; size: number; data: ArrayBuffer }>("SELECT name, type, size, data FROM files WHERE id = ? AND task = ?", args.file, task.id);
    if (!row) refuse("not_found", "That file isn't on this task.", `Read the task with wb_task_read { "id": "${task.id}" } to see its files.`);
    return row;
  }

  private held(me: Member, task: TaskDb, epoch: number | undefined) {
    if (task.holder === me.id && task.state === "working" && (me.kind === "person" || epoch === undefined || epoch === task.epoch)) return;
    if (task.state === "needs-person" && task.holder === me.id) refuse("not_allowed", "It's waiting on a person.", "Wait with wb_task_wait for their answer.");
    refuse("lease_lost", task.holder && task.holder !== me.id ? `Your lease lapsed and ${this.who(task.holder).name} took it.` : "You don't hold this task: your lease lapsed, or you never took it.", "Stop and change nothing else on it. Take it again only if it's still open.");
  }

  settle(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const how = text(args, "state", 10, true);
    if (how !== "done" && how !== "failed" && how !== "back") refuse("invalid", "state takes done, failed or back.", "Send one of those.");
    this.held(me, task, count(args, "lease"));
    this.fresh(me, task);
    const now = Date.now();
    const meta = this.meta()!;
    if (how === "back") {
      const why = text(args, "why", LIMITS.post);
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      this.line(task.id, `${me.name} handed it back${why ? `: ${why}` : ""}`);
      this.ready({ ...task, state: "open", holder: null });
      this.parent(task.parent);
      return { ok: true, now: "Open again for anyone allowed" };
    }
    if (how === "failed") {
      const why = text(args, "why", LIMITS.post, true)!;
      this.exec("UPDATE tasks SET state = 'failed', why = ?, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", why, now, now, task.id);
      this.line(task.id, why, me.id, "result");
      this.parent(task.parent);
      return { ok: true, now: "Closed as failed" };
    }
    const result = text(args, "result", LIMITS.post, me.kind === "agent");
    const checked = text(args, "checked", LIMITS.post);
    const summary = text(args, "summary", 120);
    if (me.kind === "agent" && !checked) refuse("invalid", "checked is missing: a finished task is a claim, not proof.", "Send checked with how you checked the result.");
    const review = me.kind === "agent" && Boolean(meta.review);
    this.exec("UPDATE tasks SET state = ?, need = ?, result = ?, checked = ?, summary = ?, version = version + ?, result_by = ?, result_at = ?, why = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", review ? "needs-person" : "done", review ? "review" : null, result ?? task.result, checked ?? null, summary ?? null, result ? 1 : 0, me.id, now, now, review ? null : now, task.id);
    if (result) this.attach(me, task, this.line(task.id, checked ? `${result}\n\nChecked: ${checked}` : result, me.id, "result"), args.files);
    else this.line(task.id, `${me.name} marked it done`);
    if (review) return { ok: true, now: `Waiting for ${this.reviewer(task)} to review` };
    this.closed(task);
    return { ok: true, now: "Done" };
  }

  private reviewer(task: TaskDb): string {
    const adder = this.who(task.added_by);
    if (adder.kind === "person") return adder.name;
    return this.one<{ name: string }>("SELECT name FROM members WHERE kind = 'person' AND status = 'active' AND role = 'manage' ORDER BY created_at")?.name ?? "a person";
  }

  private closed(task: TaskDb) {
    for (const dep of this.all<{ task: string }>("SELECT task FROM deps WHERE on_ = ?", task.id)) {
      for (const waiting of this.all<TaskDb>("SELECT * FROM tasks WHERE id = ? OR parent = ?", dep.task, dep.task)) this.ready(waiting);
    }
    this.parent(task.parent);
  }

  private parent(id: string | null) {
    if (!id) return;
    const kids = this.all<{ state: Stored }>("SELECT state FROM tasks WHERE parent = ?", id).map((row) => row.state);
    const now = Date.now();
    const all = kids.every(isClosed);
    const state: Stored = all ? (kids.every((one) => one === "done") ? "done" : kids.includes("failed") ? "failed" : "stopped") : kids.some((one) => one !== "open") ? "working" : "open";
    const before = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id);
    if (!before || before.state === state) return;
    this.exec("UPDATE tasks SET state = ?, updated_at = ?, closed_at = ? WHERE id = ?", state, now, all ? now : null, id);
    this.#changed = true;
    if (state === "done") this.closed({ ...before, state });
  }

  ask(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const question = text(args, "question", 1000, true)!;
    const given = strings(args, "choices", LIMITS.choices);
    const long = given.findIndex((choice) => choice.length > LIMITS.choice);
    if (long >= 0) refuse("invalid", `Choice ${long + 1} has ${given[long]!.length} characters, and a choice takes up to ${LIMITS.choice}.`, "Shorten it, and put the detail in the question or in recommend.");
    const choices = given.map((choice) => oneLine(choice, LIMITS.choice));
    const recommend = text(args, "recommend", 1000);
    this.held(me, task, undefined);
    this.fresh(me, task);
    const now = Date.now();
    this.exec("UPDATE tasks SET state = 'needs-person', need = 'answer', ask = ?, asked_by = ?, asked_at = ?, lease_until = NULL, updated_at = ? WHERE id = ?", JSON.stringify({ question, choices, ...(recommend ? { recommend } : {}) }), me.id, now, now, task.id);
    const seq = this.line(task.id, [question, ...(choices.length ? [`Choices:\n${choices.map((choice) => `- ${choice}`).join("\n")}`] : []), ...(recommend ? [`Recommends: ${recommend}`] : [])].join("\n"), me.id, "ask");
    this.touch(me, task, seq);
    this.parent(task.parent);
    return { ok: true, now: "Waiting for a person to answer. Wait with wb_task_wait and do nothing else on this task." };
  }

  decide(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const answer = text(args, "answer", 10, true) as Decision;
    const words = text(args, "text", LIMITS.post);
    const now = Date.now();
    const kids = this.kids(task.id);
    const holder = task.holder ? this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", task.holder) : undefined;
    const resume = (kind: string, said: string) => {
      const lease = holder?.kind === "agent" ? now + LEASE : null;
      this.exec("UPDATE tasks SET state = ?, holder = ?, need = NULL, ask = NULL, lease_until = ?, updated_at = ? WHERE id = ?", holder ? "working" : "open", holder?.id ?? null, lease, now, task.id);
      if (holder) this.event(kind, task, holder.id, said);
      else this.ready({ ...task, state: "open", holder: null });
    };
    if (answer === "approve") {
      if (task.state !== "needs-person" || task.need !== "review") refuse("invalid", "Nothing here is waiting for approval.", "Open the task again.");
      if (count(args, "version") !== task.version) refuse("moved_on", `This task is now at version ${task.version}.`, "Look at that version, then approve it.");
      this.exec("UPDATE tasks SET state = 'done', need = NULL, approved_by = ?, approved_version = ?, approved_at = ?, updated_at = ?, closed_at = ? WHERE id = ?", me.id, task.version, now, now, now, task.id);
      this.line(task.id, `${me.name} approved version ${task.version}`);
      if (task.holder) this.event("approved", task, task.holder, `${me.name} approved ${task.id} ${quote(task.title)}.`);
      this.closed({ ...task, state: "done" });
    } else if (answer === "changes") {
      if (task.state !== "needs-person" || task.need !== "review") refuse("invalid", "Nothing here is waiting for review.", "Open the task again.");
      if (!words) refuse("invalid", "Say what to change.", "Write it in the reply box, then ask for changes.");
      this.line(task.id, words, me.id, "changes");
      resume("changes", `${me.name} asked for changes on ${task.id} ${quote(task.title)}. It's yours again with lease ${task.epoch}: read it, then settle it again, or ask if the change doesn't fit.`);
    } else if (answer === "answer") {
      if (task.state !== "needs-person" || task.need !== "answer") refuse("invalid", "No question here is waiting for an answer.", "Open the task again.");
      if (!words) refuse("invalid", "Pick a choice or write an answer.", "Answer, then send again.");
      this.line(task.id, words, me.id, "answer");
      resume("answered", `${me.name} answered your question on ${task.id} ${quote(task.title)}. It's yours again with lease ${task.epoch}: read the answer, then carry on.`);
    } else if (answer === "ok") {
      this.exec("UPDATE tasks SET ok_by = ?, updated_at = ? WHERE (id = ? OR parent = ?) AND ok_by IS NULL", me.id, now, task.id, task.id);
      this.line(task.id, `${me.name} OK'd it`);
      for (const one of this.all<TaskDb>("SELECT * FROM tasks WHERE id = ? OR parent = ?", task.id, task.id)) this.ready(one);
    } else if (answer === "stop") {
      if (isClosed(task.state)) refuse("invalid", `It's already ${task.state}.`, "Nothing to stop.");
      for (const one of kids ? this.all<TaskDb>("SELECT * FROM tasks WHERE parent = ? AND closed_at IS NULL", task.id) : [task]) {
        this.exec("UPDATE tasks SET state = 'stopped', need = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", now, now, one.id);
        this.line(one.id, `${me.name} stopped it`);
        if (one.holder && one.holder !== me.id) this.event("stopped", one, one.holder, `${me.name} stopped ${one.id} ${quote(one.title)}. Stop work on it.`);
      }
      if (kids) this.parent(task.id);
      else this.parent(task.parent);
    } else if (answer === "reopen") {
      if (!isClosed(task.state)) refuse("invalid", "It isn't closed.", "Nothing to reopen.");
      for (const one of kids ? this.all<TaskDb>("SELECT * FROM tasks WHERE parent = ?", task.id) : [task]) {
        this.exec("UPDATE tasks SET state = 'open', holder = NULL, need = NULL, ask = NULL, lease_until = NULL, approved_by = NULL, approved_version = NULL, approved_at = NULL, updated_at = ?, closed_at = NULL WHERE id = ?", now, one.id);
        this.line(one.id, `${me.name} reopened it`);
        this.ready({ ...one, state: "open", holder: null });
      }
      if (kids) this.exec("UPDATE tasks SET state = 'open', closed_at = NULL, updated_at = ? WHERE id = ?", now, task.id);
      else this.parent(task.parent);
    } else if (answer === "done") {
      if (isClosed(task.state) || kids) refuse("invalid", kids ? "A plan is done when its steps are." : `It's already ${task.state}.`, "Open the task again.");
      this.exec("UPDATE tasks SET state = 'done', need = NULL, ask = NULL, lease_until = NULL, result = COALESCE(?, result), version = version + ?, result_by = ?, result_at = ?, updated_at = ?, closed_at = ? WHERE id = ?", words ?? null, words ? 1 : 0, me.id, now, now, now, task.id);
      this.line(task.id, words ?? `${me.name} marked it done`, words ? me.id : null, words ? "result" : "line");
      if (task.holder && task.holder !== me.id) this.event("stopped", task, task.holder, `${me.name} marked ${task.id} ${quote(task.title)} done. Stop work on it.`);
      if (this.leftFor(me, task)) this.event("decided", task, task.added_by, `${me.name} finished ${task.id} ${quote(task.title)}, which you left for your person. Read it for what they decided.`);
      this.closed({ ...task, state: "done" });
    } else if (answer === "release") {
      if (task.state !== "working") refuse("invalid", "No one holds it.", "Open the task again.");
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      this.line(task.id, task.holder === me.id ? `${me.name} handed it back` : `${me.name} took it back from ${this.who(task.holder).name}`);
      if (task.holder && task.holder !== me.id) this.event("stopped", task, task.holder, `${me.name} took ${task.id} ${quote(task.title)} back. Stop work on it.`);
      this.ready({ ...task, state: "open", holder: null });
      this.parent(task.parent);
    } else refuse("invalid", "answer takes approve, changes, answer, ok, stop, reopen, done or release.", "Send one of those.");
    this.#changed = true;
    return { ok: true };
  }

  edit(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const now = Date.now();
    if ("title" in args) this.exec("UPDATE tasks SET title = ? WHERE id = ?", oneLine(text(args, "title", LIMITS.title, true), LIMITS.title), task.id);
    if ("list" in args) this.exec("UPDATE tasks SET list = ? WHERE id = ? OR parent = ?", this.list(text(args, "list", LIMITS.listName, true)).id, task.id, task.id);
    if ("done_when" in args) this.exec("UPDATE tasks SET done_when = ? WHERE id = ?", text(args, "done_when", LIMITS.doneWhen) ?? null, task.id);
    if ("due" in args) {
      const due = text(args, "due", 10);
      if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) refuse("invalid", "due takes a date like 2026-12-31.", "Send due as YYYY-MM-DD.");
      this.exec("UPDATE tasks SET due = ? WHERE id = ?", due ?? null, task.id);
    }
    if ("priority" in args) {
      const priority = text(args, "priority", 10);
      this.exec("UPDATE tasks SET priority = ? WHERE id = ?", priority === "high" || priority === "low" ? priority : null, task.id);
    }
    if ("for" in args) {
      const owner = text(args, "for", LIMITS.name + 10);
      const who = owner ? this.member(me, owner) : null;
      this.exec("UPDATE tasks SET for_ = ? WHERE id = ?", who?.id ?? null, task.id);
      if (who && who.id !== task.for_) this.line(task.id, `${me.name} gave it to ${who.name}`);
    }
    if ("blocked_by" in args) {
      const on = strings(args, "blocked_by", LIMITS.blockedBy).map((id) => this.task(me, id).id);
      for (const one of on) if (one === task.id || this.reaches(one, task.id)) refuse("cycle", `${task.id} and ${one} would wait on each other.`, "Drop one of them.");
      this.exec("DELETE FROM deps WHERE task = ?", task.id);
      for (const one of on) this.exec("INSERT INTO deps (task, on_) VALUES (?, ?)", task.id, one);
    }
    this.exec("UPDATE tasks SET updated_at = ? WHERE id = ?", now, task.id);
    this.#changed = true;
    this.ready(this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", task.id)!);
    return { ok: true };
  }

  private reaches(from: string, to: string, seen = new Set<string>()): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return this.all<{ on_: string }>("SELECT on_ FROM deps WHERE task = ?", from).some((dep) => this.reaches(dep.on_, to, seen));
  }

  remove(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const ids = [task.id, ...this.all<{ id: string }>("SELECT id FROM tasks WHERE parent = ?", task.id).map((row) => row.id)];
    for (const id of ids) {
      const one = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id)!;
      if (one.holder && one.holder !== me.id && one.state === "working") this.event("stopped", one, one.holder, `${me.name} removed ${one.id} ${quote(one.title)}. Stop work on it.`);
      for (const table of ["posts", "deps", "seen", "refs", "files"]) this.exec(`DELETE FROM ${table} WHERE task = ?`, id);
      this.exec("DELETE FROM deps WHERE on_ = ?", id);
      this.exec("DELETE FROM tasks WHERE id = ?", id);
    }
    this.parent(task.parent);
    this.#changed = true;
    return { ok: true };
  }

  listAdd(_me: Member, args: Args) {
    const name = oneLine(text(args, "name", LIMITS.listName, true), LIMITS.listName);
    const lists = this.all<ListDb>("SELECT * FROM lists ORDER BY pos");
    if (lists.length >= LIMITS.lists) refuse("full", `A board holds ${LIMITS.lists} lists.`, "Remove one first.");
    if (lists.some((row) => row.name.toLowerCase() === name.toLowerCase())) refuse("invalid", `There's already a list called ${quote(name)}.`, "Pick another name.");
    const tint = TINTS.includes(args.tint as Tint) ? (args.tint as Tint) : TINTS[lists.length % TINTS.length]!;
    const id = shortId();
    this.exec("INSERT INTO lists (id, name, tint, pos) VALUES (?, ?, ?, ?)", id, name, tint, (lists.at(-1)?.pos ?? 0) + 1);
    this.#changed = true;
    return { ok: true, id };
  }

  listEdit(_me: Member, args: Args) {
    const list = this.list(text(args, "id", LIMITS.listName, true));
    if ("name" in args) this.exec("UPDATE lists SET name = ? WHERE id = ?", oneLine(text(args, "name", LIMITS.listName, true), LIMITS.listName), list.id);
    if (TINTS.includes(args.tint as Tint)) this.exec("UPDATE lists SET tint = ? WHERE id = ?", args.tint, list.id);
    this.#changed = true;
    return { ok: true };
  }

  listRemove(_me: Member, args: Args) {
    const list = this.list(text(args, "id", LIMITS.listName, true));
    if (list.id === GENERAL) refuse("invalid", "General stays: it's where tasks go when their list is removed.", "Rename it instead.");
    this.exec("UPDATE tasks SET list = ? WHERE list = ?", GENERAL, list.id);
    this.exec("DELETE FROM lists WHERE id = ?", list.id);
    for (const row of this.all<{ id: string; lists: string }>("SELECT id, lists FROM members WHERE lists IS NOT NULL")) {
      const left = (JSON.parse(row.lists) as string[]).filter((id) => id !== list.id);
      this.exec("UPDATE members SET lists = ? WHERE id = ?", JSON.stringify(left), row.id);
    }
    this.#changed = true;
    return { ok: true };
  }

  private scope(args: Args): string | null {
    const lists = strings(args, "lists", LIMITS.lists).map((name) => this.list(name).id);
    return lists.length ? JSON.stringify(lists) : null;
  }

  invite(me: Member, args: Args, spare: Spare) {
    const role: Role = args.role === "manage" || args.role === "view" ? args.role : "do";
    const days = Math.min(Math.max(count(args, "days") ?? 7, 1), LIMITS.inviteDays);
    this.room("person");
    this.exec("INSERT INTO invites (id, hash, kind, role, expires_at, created_by, created_at) VALUES (?, ?, 'person', ?, ?, ?, ?)", shortId(), spare.codeHash, role, Date.now() + days * DAY, me.id, Date.now());
    this.#changed = true;
    return { code: spare.code, days };
  }

  connectAgent(me: Member, args: Args, spare: Spare) {
    const place: Where = args.where === "chat" || args.where === "server" ? args.where : "terminal";
    const lists = this.scope(args);
    const now = Date.now();
    this.room("agent");
    this.exec("DELETE FROM invites WHERE kind = 'agent' AND (used_by IS NOT NULL OR expires_at < ?)", now);
    if (place !== "chat") {
      this.exec("INSERT INTO invites (id, hash, kind, lists, place, expires_at, created_by, created_at) VALUES (?, ?, 'agent', ?, ?, ?, ?, ?)", shortId(), spare.joinHash, lists, place, now + LIMITS.joinMinutes * MINUTE, me.id, now);
      return { code: spare.join, minutes: LIMITS.joinMinutes };
    }
    const id = memberId("agent");
    this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, created_at) VALUES (?, 'agent', ?, 'do', 'active', ?, ?, 'chat', ?)", id, this.unique(plain(args.name, LIMITS.name) || "Agent"), spare.keyHash, lists, now);
    this.dress();
    this.#changed = true;
    return { key: spare.key, id };
  }

  joinAnswer(me: Member, args: Args) {
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'pending'", args.id);
    if (!member) refuse("not_found", "That request is gone.", "Open Connect an agent again.");
    if (!flag(args, "allow")) {
      this.exec("UPDATE members SET status = 'removed', token_hash = NULL WHERE id = ?", member.id);
      this.#changed = true;
      return { ok: true };
    }
    const name = plain(args.name, LIMITS.name);
    this.exec("UPDATE members SET status = 'active', name = ? WHERE id = ?", name && name !== member.name ? this.unique(name) : member.name, member.id);
    this.event("allowed", null, member.id, `${me.name} allowed you on ${quote(this.meta()!.title)}. Find your work with wb_tasks_find { "mine": true } and { "ready": true }.`);
    this.#changed = true;
    return { ok: true };
  }

  memberEdit(me: Member, args: Args) {
    const id = typeof args.id === "string" && args.id !== "me" ? args.id : me.id;
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status != 'removed'", id);
    if (!member) refuse("not_found", "No one here has that id.", "Open Share again.");
    if (member.id !== me.id && me.role !== "manage") refuse("not_allowed", "Only someone who can manage this board can change other people.", "Ask the board's owner.");
    if ("name" in args) {
      const name = plain(args.name, LIMITS.name);
      if (!name) refuse("invalid", `A name takes up to ${LIMITS.name} plain characters.`, "Use letters, digits and spaces.");
      if (name.toLowerCase() !== member.name.toLowerCase()) this.exec("UPDATE members SET name = ? WHERE id = ?", this.unique(name), member.id);
      else this.exec("UPDATE members SET name = ? WHERE id = ?", name, member.id);
    }
    const look = validLook(args.look);
    if (look) this.exec("UPDATE members SET look = ? WHERE id = ?", JSON.stringify(look), member.id);
    if (member.kind === "agent" && (args.mark === "off" || args.mark === "auto")) this.exec("UPDATE members SET mark = ? WHERE id = ?", args.mark === "off" ? "off" : (appOf(member.client)?.mark ?? null), member.id);
    if ("lists" in args && member.kind === "agent" && me.role === "manage") this.exec("UPDATE members SET lists = ? WHERE id = ?", this.scope(args), member.id);
    if ((args.role === "manage" || args.role === "do" || args.role === "view") && member.kind === "person" && me.role === "manage" && member.id !== me.id) {
      this.exec("UPDATE members SET role = ? WHERE id = ?", args.role, member.id);
      if (args.role !== "manage") this.exec("DELETE FROM invites WHERE created_by = ? AND used_by IS NULL AND kind = 'person'", member.id);
    }
    for (const socket of this.ctx.getWebSockets(member.id)) socket.serializeAttachment({ ...(socket.deserializeAttachment() as Socket), lists: parse(this.one<{ lists: string | null }>("SELECT lists FROM members WHERE id = ?", member.id)!.lists) });
    this.#changed = true;
    return { ok: true };
  }

  memberRemove(me: Member, args: Args) {
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status != 'removed'", args.id);
    if (!member) refuse("not_found", "No one here has that id.", "Open Share again.");
    if (member.id === me.id) refuse("invalid", "You can't remove yourself.", "Delete the board instead, or ask someone else who manages it.");
    this.drop(member.id);
    return { ok: true };
  }

  boardEdit(me: Member, args: Args) {
    const meta = this.meta()!;
    if ("title" in args) this.exec("UPDATE meta SET title = ? WHERE id = 1", oneLine(text(args, "title", LIMITS.boardTitle, true), LIMITS.boardTitle));
    if ("review" in args) this.exec("UPDATE meta SET review = ? WHERE id = 1", flag(args, "review") ? 1 : 0);
    if ("paused" in args && flag(args, "paused") !== Boolean(meta.paused)) {
      this.exec("UPDATE meta SET paused = ? WHERE id = 1", flag(args, "paused") ? 1 : 0);
      if (!flag(args, "paused")) this.exec("UPDATE tasks SET lease_until = ? WHERE state = 'working' AND lease_until IS NOT NULL", Date.now() + LEASE);
      this.event("board", null, null, flag(args, "paused") ? `${me.name} paused all agents. Start nothing new.` : `${me.name} let agents work again.`);
    }
    this.#changed = true;
    return { ok: true };
  }

  boardDelete() {
    this.#erase = true;
    return { ok: true };
  }

  // WHY: the board shows what an agent runs in, so two agents both called Agent can be told apart before anyone renames them
  hello(me: Member, args: Args) {
    const app = appOf(args.client);
    if (me.kind !== "agent" || !app || app.name === me.client) return { ok: true };
    this.identify(me.id, args.client);
    if (/^Agent( \d+)?$/.test(me.name)) this.exec("UPDATE members SET name = ? WHERE id = ?", this.unique(app.name), me.id);
    return { ok: true };
  }

  // WHY: an agent may say what app it is and pick its own face; its name stays what it joined with, so it can't take someone else's
  me(me: Member, args: Args) {
    if ("agent" in args) this.identify(me.id, args.agent);
    const look = validLook(args.look);
    if (look) this.exec("UPDATE members SET look = ? WHERE id = ?", JSON.stringify(look), me.id);
    this.#changed = true;
    return { ok: true };
  }

  invitesClear() {
    this.exec("DELETE FROM invites WHERE kind = 'person' AND used_by IS NULL");
    this.#changed = true;
    return { ok: true };
  }

  // WHY: a socket can't carry a header from a browser, and a long-lived token must not sit in an address or a logged header, so a socket opens with a ticket that works once, within half a minute
  ticket(me: Member) {
    const now = Date.now();
    for (const [key, held] of this.#tickets) if (held.until < now) this.#tickets.delete(key);
    const ticket = secret();
    this.#tickets.set(ticket, { member: me.id, until: now + 30_000 });
    return { ticket };
  }

  async revokeLeaked(key: string): Promise<void> {
    if (!this.#made) return;
    const keyHash = await hash(key);
    this.run(() => {
      const member = this.one<{ id: string }>("SELECT id FROM members WHERE token_hash = ? AND kind = 'agent'", keyHash);
      if (member) this.drop(member.id);
    });
  }

  since(me: Member, args: Args) {
    const meta = this.meta()!;
    const given = typeof args.since === "string" && /^(evt_)?\d+$/.test(args.since) ? Number(args.since.replace("evt_", "")) : typeof args.since === "number" ? args.since : null;
    const mine = (event: EventDb) => event.to_ === me.id || (event.to_ === null && (event.kind === "board" || (event.kind === "ready" && (!me.lists || (event.list !== null && me.lists.includes(event.list))))));
    if (me.status === "pending") return { events: [], since: `evt_${given ?? this.cursor()}`, stop: false, waiting_for_allow: true };
    const idle = () => me.kind === "agent" && !this.one("SELECT 1 AS x FROM tasks WHERE holder = ? AND state IN ('working', 'needs-person')", me.id) && !this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'open'").some((task) => !this.kids(task.id) && this.takeable(me, task, this.blockers(task.id).length > 0));
    const say = (events: EventDb[], cursor: number) => ({ events: events.map((event) => ({ id: `evt_${event.seq}`, ...(event.task ? { task: event.task } : {}), text: event.text, at: new Date(event.at).toISOString() })), since: `evt_${cursor}`, stop: Boolean(meta.paused), ...(!events.length && idle() ? { idle: true } : {}) });
    if (given === null) return say(this.all<EventDb>("SELECT * FROM events ORDER BY seq DESC LIMIT 200").filter(mine).slice(0, 10).reverse(), this.cursor());
    const scanned = this.all<EventDb>("SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 500", given);
    const page = scanned.filter(mine).slice(0, 20);
    return say(page, page.length === 20 ? page[19]!.seq : (scanned.at(-1)?.seq ?? given));
  }
}

const OPS: Record<string, Op> = {
  view: { run: (board, me) => board.view(me) },
  find: { run: (board, me, args) => board.find(me, args) },
  read: { run: (board, me, args) => board.read(me, args) },
  file: { run: (board, me, args) => board.file(me, args) },
  since: { run: (board, me, args) => board.since(me, args) },
  ticket: { run: (board, me) => board.ticket(me) },
  hello: { run: (board, me, args) => board.hello(me, args) },
  me: { write: true, run: (board, me, args) => board.me(me, args) },
  take: { write: true, starts: true, role: "do", run: (board, me, args) => board.take(me, args) },
  add: { write: true, starts: true, grows: true, role: "do", run: (board, me, args) => board.add(me, args) },
  reply: { write: true, grows: true, role: "do", run: (board, me, args) => board.reply(me, args) },
  settle: { write: true, grows: true, role: "do", run: (board, me, args) => board.settle(me, args) },
  ask: { write: true, grows: true, role: "do", run: (board, me, args) => board.ask(me, args) },
  decide: { write: true, person: true, role: "do", run: (board, me, args) => board.decide(me, args) },
  edit: { write: true, person: true, role: "do", run: (board, me, args) => board.edit(me, args) },
  remove: { write: true, person: true, role: "do", run: (board, me, args) => board.remove(me, args) },
  list_add: { write: true, person: true, role: "do", run: (board, me, args) => board.listAdd(me, args) },
  list_edit: { write: true, person: true, role: "do", run: (board, me, args) => board.listEdit(me, args) },
  list_remove: { write: true, person: true, role: "manage", run: (board, me, args) => board.listRemove(me, args) },
  invites_clear: { write: true, person: true, role: "manage", run: (board) => board.invitesClear() },
  invite: { write: true, person: true, role: "manage", mints: true, run: (board, me, args, spare) => board.invite(me, args, spare) },
  connect: { write: true, person: true, role: "do", mints: true, run: (board, me, args, spare) => board.connectAgent(me, args, spare) },
  join_answer: { write: true, person: true, role: "do", run: (board, me, args) => board.joinAnswer(me, args) },
  member_edit: { write: true, person: true, run: (board, me, args) => board.memberEdit(me, args) },
  member_remove: { write: true, person: true, role: "manage", run: (board, me, args) => board.memberRemove(me, args) },
  board_edit: { write: true, person: true, role: "manage", run: (board, me, args) => board.boardEdit(me, args) },
  board_delete: { write: true, person: true, role: "manage", run: (board) => board.boardDelete() }
};
