import { DurableObject } from "cloudflare:workers";
import { FILE_TYPES, KEY_PREFIX, KEY_SHAPE, PERSON_SHAPE, LANE_KEY, LIMITS, POINTER_SAID, STATE_LANES, isRefusal, PEOPLE, PEOPLE_WORDS, TINTS, UNNAMED, cut, headline, typeOfName, type FileRef, isClosed, personToken, type BoardView, type Data, type Decision, FIELD_TYPES, LEVELS, atLevel, decidesTask, type Level, type ListField, type AskField, type FieldType, type Kind, type ListRow, type Show, type MemberRow, type Need, type Place, type Post, type PostKind, type Priority, type Refusal, type Role, type State, type TaskDetail, type TaskRow, type Tint, type Where, type Who } from "../shared/contract.ts";
import { appOf, isMark } from "../shared/agents.ts";
import { LOOK_TINTS, lookFor, randomLook, validLook, type Look } from "../shared/look.ts";
import { hash, joinCode, memberId, secret, shortId, taskId } from "./ids.ts";
import { Refused, bool, count, flag, isRecord, oneLine, plain, refusal, refuse, secretsIn, strings, text, type Args } from "./input.ts";
import { routineBrief } from "../shared/guide.ts";
import { HOOK_EVENT, Hooks, SUB_LEAST_MS, SUB_MOST_MS, SUB_USUAL_MS, hookSecret, hookUrl, isHookSecret, isRoutine, isRoutineToken, verifyHook, type HookRow } from "./hooks.ts";
import { migrate, type MigrationStep } from "./migrate.ts";
import { seal, unseal } from "./seal.ts";
import { challengeOf } from "./oauth.ts";
import { push, subscriptionOf } from "./push.ts";
import { CHECK_MS, CHECKS_MOST, CLOUD_NAMES, CLOUD_SERVICES, CloudError, FIRST_CHECK_MS, RUN_MS, SERVICES, keptOf, type CloudService, type Kept } from "./cloud.ts";
import { cloudBrief } from "../shared/guide.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LEASE = LIMITS.leaseSeconds * 1000;
const GENERAL = "general";
const LIVE_MS = 90_000;
const KEPT_EVENTS = 5000;
const FILE_NAME = 80;
const QUIET_MS = 2 * HOUR;
const STATE_NAMES = ["open", "blocked", "working", "needs-person", "done", "failed", "stopped"];

export const steps: MigrationStep[] = [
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
  (sql) => void sql.exec("ALTER TABLE tasks ADD COLUMN summary TEXT; CREATE TABLE files (id TEXT PRIMARY KEY, task TEXT NOT NULL, post INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, by TEXT, at INTEGER NOT NULL); CREATE INDEX files_task ON files (task, post);"),
  (sql) =>
    void sql.exec(
      "ALTER TABLE members ADD COLUMN hook_url TEXT; ALTER TABLE members ADD COLUMN hook_secret TEXT; ALTER TABLE members ADD COLUMN hook_sub TEXT; ALTER TABLE members ADD COLUMN hook_until INTEGER; ALTER TABLE members ADD COLUMN hook_fails INTEGER NOT NULL DEFAULT 0; ALTER TABLE members ADD COLUMN hook_failed_at INTEGER; ALTER TABLE members ADD COLUMN hook_ok_at INTEGER; ALTER TABLE tasks ADD COLUMN nudged_at INTEGER;"
    ),
  (sql) =>
    void sql.exec(
      "ALTER TABLE tasks ADD COLUMN show TEXT; ALTER TABLE tasks ADD COLUMN next_step TEXT; ALTER TABLE tasks ADD COLUMN chain TEXT; ALTER TABLE tasks ADD COLUMN check_ INTEGER NOT NULL DEFAULT 0; ALTER TABLE tasks ADD COLUMN fixes TEXT; ALTER TABLE tasks ADD COLUMN offer_at INTEGER; ALTER TABLE posts ADD COLUMN data TEXT; ALTER TABLE lists ADD COLUMN review INTEGER NOT NULL DEFAULT 0;"
    ),
  (sql) =>
    void sql.exec(
      "CREATE TABLE grants (list TEXT NOT NULL, member TEXT NOT NULL, level TEXT NOT NULL, PRIMARY KEY (list, member)); ALTER TABLE lists ADD COLUMN private_ INTEGER NOT NULL DEFAULT 0; ALTER TABLE lists ADD COLUMN fields TEXT; ALTER TABLE tasks ADD COLUMN owner TEXT; ALTER TABLE tasks ADD COLUMN private_ INTEGER NOT NULL DEFAULT 0; ALTER TABLE tasks ADD COLUMN fields TEXT; ALTER TABLE members ADD COLUMN sponsor TEXT;"
    ),
  (sql) =>
    void sql.exec(
      "ALTER TABLE invites ADD COLUMN member TEXT; ALTER TABLE members ADD COLUMN cloud TEXT; CREATE TABLE runs (task TEXT PRIMARY KEY, member TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, until INTEGER NOT NULL, run TEXT, link TEXT, checks INTEGER NOT NULL DEFAULT 0, next_at INTEGER, ended_at INTEGER, started_at INTEGER NOT NULL); CREATE TABLE oauth (code_hash TEXT PRIMARY KEY, member TEXT NOT NULL, challenge TEXT NOT NULL, redirect TEXT NOT NULL, client TEXT NOT NULL, until INTEGER NOT NULL);"
    ),
  (sql) => void sql.exec("ALTER TABLE members ADD COLUMN push TEXT; CREATE TABLE notices (token_hash TEXT PRIMARY KEY, member TEXT NOT NULL, task TEXT NOT NULL, answer TEXT NOT NULL, extra TEXT, until INTEGER NOT NULL);"),
  (sql) => void sql.exec("ALTER TABLE tasks ADD COLUMN place TEXT;"),
  (sql) => void sql.exec("CREATE TABLE frames (lane TEXT PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL);"),
  // WHY: when a routine's wake is skipped because its agent was still calling, when that was, so the alarm can wake it once it's quiet
  (sql) => void sql.exec("ALTER TABLE members ADD COLUMN wake_at INTEGER;"),
  // WHY: the agents that handed a task back, as a JSON list, so it isn't offered to them again until a person does something with it, and two agents can't pass it between them forever
  (sql) => void sql.exec("ALTER TABLE tasks ADD COLUMN backed TEXT;"),
  // WHY: whether this board asks a person to confirm a task an agent adds before other agents start it, and each agent's one line on what it's for. A board made before this kept confirming (its people expected it); a new board runs this before its meta row exists, so it starts off
  (sql) => void sql.exec("ALTER TABLE meta ADD COLUMN confirm INTEGER NOT NULL DEFAULT 0; ALTER TABLE members ADD COLUMN about TEXT; UPDATE meta SET confirm = 1;")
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

// WHY: an image is handed back to an agent's model as the type it was stored as, and a model refuses one that isn't, which breaks the session of whoever reads it
function isWhatItSays(type: string, bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (type === "image/png") return head.startsWith("\x89PNG\r\n\x1a\n");
  if (type === "image/jpeg") return head.startsWith("\xff\xd8\xff");
  if (type === "image/gif") return head.startsWith("GIF87a") || head.startsWith("GIF89a");
  if (type === "image/webp") return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
  // WHY: readers find a PDF's header anywhere in its first 1024 bytes, so a real one with a few bytes before it is kept
  if (type === "application/pdf") return head.includes("%PDF-");
  return true;
}

// WHY: a file's kind is read from its extension, so shortening a long name keeps the extension and cuts the part before it
function fileName(given: unknown): string {
  const whole = oneLine(given, 400).replace(/[\\/]/g, "-");
  if (whole.length <= FILE_NAME) return whole;
  const dot = whole.lastIndexOf(".");
  const ext = dot > 0 && whole.length - dot <= 6 ? whole.slice(dot) : "";
  return `${cut(whole.slice(0, whole.length - ext.length), FILE_NAME - ext.length).trimEnd()}${ext}`;
}

type Stored = Exclude<State, "blocked">;

type Meta = { board: string; title: string; created_at: number; opened_at: number | null; active_at: number; paused: number; review: number; confirm: number; claim_hash: string | null; task_seq: number };
type MemberDb = { id: string; kind: Kind; name: string; role: Role; status: "active" | "pending" | "removed"; token_hash: string | null; lists: string | null; place: Where | null; host: string | null; created_at: number; seen_at: number | null; look: string | null; client: string | null; mark: string | null } & HookRow & { hook_ok_at: number | null; sponsor: string | null; cloud: string | null; push: string | null; wake_at: number | null; about: string | null };
type Member = Omit<MemberDb, "lists"> & { lists: string[] | null; levels?: Map<string, Level>; only?: string };
type CloudDb = { service: CloudService; sealed: string | null; origin: string } & Omit<Kept, "key">;
type RunDb = { task: string; member: string; token_hash: string; until: number; run: string | null; link: string | null; checks: number; next_at: number | null; ended_at: number | null; started_at: number };
type Notice = { member: string; task: string; title: string; body: string; actions: { action: string; title: string; answer: string; extra?: Args }[] };
type PushDb = { e: string; s: string; o: string }[];

// WHY: a key a cloud session got for one task can read, post in and settle that task, and nothing else
const RUN_OPS = new Set(["read", "reply", "settle", "ask", "file", "ping", "hello", "since"]);
type ListDb = { id: string; name: string; tint: Tint; pos: number; review: number; private_: number; fields: string | null };
type TaskDb = { id: string; n: number; title: string; list: string; state: Stored; for_: string | null; holder: string | null; epoch: number; lease_until: number | null; parent: string | null; done_when: string | null; due: string | null; priority: Priority | null; added_by: string; ok_by: string | null; need: "review" | "answer" | "stuck" | null; ask: string | null; asked_by: string | null; asked_at: number | null; result: string | null; checked: string | null; version: number; result_by: string | null; result_at: number | null; why: string | null; approved_by: string | null; approved_version: number | null; approved_at: number | null; note: string | null; summary: string | null; created_at: number; updated_at: number; closed_at: number | null; nudged_at: number | null; show: string | null; next_step: string | null; chain: string | null; check_: number; fixes: string | null; offer_at: number | null; owner: string | null; private_: number; fields: string | null; place: string | null; backed: string | null };
type PostDb = { seq: number; task: string; by: string | null; kind: PostKind; text: string; mentions: string | null; ref: string | null; at: number; data: string | null };
type AskDb = { question: string; choices: string[]; multi?: true; fields?: AskField[]; recommend?: string; board?: true; why?: string };

// WHY: a note's place on the canvas is a frame's name and a spot inside it, in whole pixels, small enough that nothing can be parked out of reach
function placeOf(given: unknown): string | null {
  if (given === undefined || given === null || given === "") return null;
  if (!isRecord(given)) refuse("invalid", "place takes an object.", "Send place as { lane, x, y }, or null to clear it.");
  const lane = typeof given.lane === "string" ? given.lane : "";
  if (!LANE_KEY.test(lane)) refuse("invalid", "place.lane names a frame, like state:working.", "Send lane as state:, who: or list: followed by the frame's id.");
  const spot = [given.x, given.y].map((value) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= LIMITS.placeMost ? value : refuse("invalid", `place.x and place.y take whole numbers from 0 to ${LIMITS.placeMost}.`, "Send both as whole numbers.")));
  return JSON.stringify({ lane, x: spot[0], y: spot[1], ...(given.gap === true ? { gap: true } : {}) });
}

// WHY: a table an agent posts must stay small and flat enough to draw, so it's checked once here and stored as written
function dataOf(given: unknown): string | null {
  if (given === undefined || given === null) return null;
  const rows = Array.isArray(given) ? given : [given];
  if (!rows.length || rows.some((row) => !isRecord(row))) refuse("invalid", "data takes an object, or a list of objects with the same keys.", 'Send data like [{ "plan": "Team", "price": 12 }].');
  if (rows.length > LIMITS.dataRows) refuse("invalid", `data takes up to ${LIMITS.dataRows} rows; yours has ${rows.length}.`, "Send the first rows and attach the rest as a CSV file.");
  const raw = JSON.stringify(given);
  if (raw.length > LIMITS.dataChars) refuse("invalid", `data takes up to ${LIMITS.dataChars.toLocaleString("en-US")} characters as JSON.`, "Attach it as a file instead.");
  return raw;
}

// WHY: a question's form says what a person fills in; each field has a plain name and one of five kinds
function fieldsOf(given: unknown): AskField[] {
  if (given === undefined) return [];
  if (!Array.isArray(given) || given.length > LIMITS.fields) refuse("invalid", `fields takes a list of up to ${LIMITS.fields} fields.`, 'Send fields like [{ "name": "Budget", "type": "number" }].');
  const named = new Set<string>();
  return given.map((field, index) => {
    if (!isRecord(field)) refuse("invalid", `Field ${index + 1} isn't an object.`, "Send each field as { name, type, options, required }.");
    const name = oneLine(text(field, "name", 40, true), 40);
    // WHY: values are kept by a field's name, so two fields with one name would share one value
    if (named.has(name.toLowerCase())) refuse("invalid", `Two fields are called ${quote(name)}.`, "Give each field a name of its own.");
    named.add(name.toLowerCase());
    const type = (FIELD_TYPES as readonly string[]).includes(String(field.type)) ? (field.type as FieldType) : refuse("invalid", `Field ${index + 1} has type ${quote(String(field.type))}.`, `Use one of: ${FIELD_TYPES.join(", ")}.`);
    const options = type === "choice" ? strings(field, "options", LIMITS.choices).map((one) => oneLine(one, LIMITS.choice)) : [];
    if (type === "choice" && options.length < 2) refuse("invalid", `Field ${quote(name)} is a choice with fewer than 2 options.`, "Send options with 2 or more.");
    return { name, type, ...(options.length ? { options } : {}), ...(flag(field, "required") ? { required: true as const } : {}) };
  });
}
type EventDb = { seq: number; at: number; task: string | null; kind: string; to_: string | null; list: string | null; text: string };
type Socket = { member: string; kind: Kind; lists: string[] | null; sees?: true };

interface Spare {
  code: string;
  codeHash: string;
  join: string;
  joinHash: string;
  key: string;
  keyHash: string;
  hook?: { member: string; secret: string | null; sealed: string };
  cloud?: { member: string; sealed: string | null };
  push?: { member: string; sealed: string; endpoint: string };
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

// WHY: frozen, and copied for each call, so a webhook, push device or cloud key set during one call can never ride into the next
const NO_SPARE: Spare = Object.freeze({ code: "", codeHash: "", join: "", joinHash: "", key: "", keyHash: "" });
// WHY: a mark a person picked for an agent is kept as "set:<app>" so the agent's own word, said again on every connect, never replaces it
const markOf = (stored: string | null) => {
  const mark = stored?.startsWith("set:") ? stored.slice(4) : stored;
  return isMark(mark) ? { mark } : {};
};

const ROLES: readonly Role[] = ["view", "do", "manage"];
const atLeast = (role: Role, least: Role) => ROLES.indexOf(role) >= ROLES.indexOf(least);
export interface Preview {
  title: string;
  by?: Who;
  members: Who[];
  everyone: number;
  tasks: number;
  questions: number;
}

const NOBODY: Look = { tint: "stone", eyes: "dot", mouth: "flat" };
const quote = (title: string) => `"${title.replaceAll('"', "'")}"`;
type Teammate = { name: string; kind: Kind; about?: string; app?: string; lists?: string[]; awake?: boolean };

const parse = (lists: string | null): string[] | null => (lists ? (JSON.parse(lists) as string[]) : null);

// WHY: what an agent is for is one plain line; a line holding a key, a person's token or a link with its secret is never kept, and the join message's own placeholder, sent as it is, says nothing
const aboutOf = (value: unknown): string | false | undefined => {
  const line = oneLine(value, LIMITS.about);
  if (!line || /^<.*>$/.test(line)) return undefined;
  return secretsIn(line, KEY_SHAPE).length || secretsIn(line, PERSON_SHAPE).length ? false : line;
};

export class Board extends DurableObject<Env> {
  #calls = new Map<string, { all: number[]; writes: number[] }>();
  #changed = false;
  #pointers = new Set<string>();
  #whos = new Map<string, Who>();
  #erase = false;
  #made: boolean;
  #joins: number[] = [];
  #tickets = new Map<string, { member: string; until: number }>();
  #pointed = new Map<string, number>();
  #renewed = new Map<string, number>();
  #mind = false;
  #notices: Notice[] = [];
  // WHY: pointers that mean work for an agent, so a routine, which starts a paid session, isn't fired for an approval, a stop or a pause
  #wakes = new Set<string>();
  // WHY: whoever is calling, and the work their own call made that isn't a task they just handed back, so their act wakes their own webhook or routine only for new work, never for what they let go
  #caller: string | null = null;
  #handed = new Set<string>();
  #callerWakes = new Set<string>();
  #hooks = new Hooks({
    board: () => this.meta()?.board ?? "",
    local: this.local,
    row: (member) => this.one<HookRow & Record<string, SqlStorageValue>>("SELECT hook_url, hook_secret, hook_sub, hook_until, hook_fails, hook_failed_at FROM members WHERE id = ? AND status != 'removed'", member),
    open: (member, sealed) => unseal(this.env.WB_SECRET, `hook:${member}`, sealed),
    result: (member, url, ok) =>
      ok
        ? this.exec("UPDATE members SET hook_ok_at = ?, hook_fails = 0, hook_failed_at = NULL WHERE id = ? AND hook_url = ?", Date.now(), member, url)
        : this.exec("UPDATE members SET hook_fails = hook_fails + 1, hook_failed_at = ? WHERE id = ? AND hook_url = ?", Date.now(), member, url),
    expired: (member, url) => this.exec("UPDATE members SET hook_url = NULL, hook_secret = NULL, hook_sub = NULL, hook_until = NULL WHERE id = ? AND hook_url = ?", member, url),
    later: (work) => this.ctx.waitUntil(work),
    awake: (member) => {
      const seen = this.one<{ seen_at: number | null }>("SELECT seen_at FROM members WHERE id = ?", member)?.seen_at;
      return this.ctx.getWebSockets(member).length > 0 || (seen != null && Date.now() - seen < LIVE_MS);
    },
    skipped: (member) => {
      this.exec("UPDATE members SET wake_at = ? WHERE id = ?", Date.now(), member);
      this.ctx.waitUntil(this.schedule());
    },
    brief: () => routineBrief(this.meta()?.board ?? "")
  });

  private get local(): boolean {
    return this.env.ENVIRONMENT === "development" || this.env.ENVIRONMENT === "test";
  }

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
    this.#wakes.clear();
    this.#caller = null;
    this.#handed.clear();
    this.#callerWakes.clear();
    this.#whos.clear();
    this.#notices = [];
    try {
      const result = this.ctx.storage.transactionSync(work);
      this.flush();
      if (this.#notices.length) this.ctx.waitUntil(this.sendNotices(this.#notices.splice(0)).catch(() => undefined));
      return result;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      this.#changed = false;
      this.#pointers.clear();
      this.#wakes.clear();
      this.#handed.clear();
      this.#callerWakes.clear();
      this.#notices = [];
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
    // WHY: a list's pointer reaches only an agent that may work there, as its wait would read it, so a list it can't see never wakes it
    const reaches = (targets: Set<string>, member: string) => [...targets].some((target) => target === "*" || target === member || (target.startsWith("list:") && this.hears(member, target.slice(5))));
    for (const socket of this.ctx.getWebSockets("agent")) {
      const held = socket.deserializeAttachment() as Socket;
      if (reaches(this.#pointers, held.member)) send(socket, '{"type":"pointer"}');
    }
    if (this.#made) {
      const cursor = this.cursor();
      for (const row of this.all<{ id: string; hook_url: string }>("SELECT id, hook_url FROM members WHERE kind = 'agent' AND status = 'active' AND hook_url IS NOT NULL")) if (reaches(row.id === this.#caller ? this.#callerWakes : isRoutine(row.hook_url) ? this.#wakes : this.#pointers, row.id)) this.#hooks.send(row.id, cursor);
    }
    this.#changed = false;
    this.#pointers.clear();
    this.#wakes.clear();
    this.#handed.clear();
    this.#callerWakes.clear();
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
      everyone: this.one<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE status = 'active'")!.n,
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

  async join(code: string, name?: string, host?: string, agent?: unknown, about?: unknown): Promise<{ key: string; board: string } | Refusal> {
    const meta = this.meta();
    if (!meta) return refusal("board_gone", "This board was deleted.", "Stop.");
    const said = aboutOf(about);
    if (said === false) return refusal("invalid", "about can't hold a key, a token or a link with a secret.", "Say in one line what you do, like \"Writes and tests the site's code\".");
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
      const invite = this.one<{ id: string; lists: string | null; place: string | null; member: string | null; created_by: string }>("SELECT id, lists, place, member, created_by FROM invites WHERE hash = ? AND used_by IS NULL", codeHash);
      if (!invite) refuse("not_allowed", "That code was just used.", "Ask your person for a new message from Connect an agent on the board.");
      if (invite.member) {
        const same = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", invite.member);
        if (!same) refuse("not_allowed", "The agent this code reconnects was removed.", "Ask your person for a new message from Connect an agent on the board.");
        this.exec("UPDATE members SET token_hash = ?, host = COALESCE(?, host), about = COALESCE(?, about), seen_at = ? WHERE id = ?", keyHash, oneLine(host, 40) || null, said ?? null, now, same.id);
        this.exec("UPDATE invites SET used_by = ? WHERE id = ?", same.id, invite.id);
        // WHY: the old key is gone, so what it set up goes too: its waits and a wake-up it subscribed itself
        this.exec("UPDATE members SET hook_url = NULL, hook_secret = NULL, hook_sub = NULL, hook_until = NULL WHERE id = ? AND hook_sub IS NOT NULL", same.id);
        for (const socket of this.ctx.getWebSockets(same.id)) shut(socket, "new key");
        this.identify(same.id, agent);
        this.event("allowed", null, same.id, `You're back on ${quote(meta.title)} as ${same.name}, with your lists and tasks. Find your work with wb_tasks_find { "mine": true, "mentions": true, "ready": true }.`);
        this.#changed = true;
        return { key, board: meta.title };
      }
      this.room("agent");
      const id = memberId("agent");
      this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, host, created_at, about) VALUES (?, 'agent', ?, 'do', 'pending', ?, ?, ?, ?, ?, ?)", id, this.unique(plain(name, LIMITS.name) || appOf(agent)?.name || "Agent"), keyHash, invite.lists, invite.place ?? "terminal", oneLine(host, 40) || null, now, said ?? null);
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
    const [tokenHash, leaked, spare] = await Promise.all([hash(token), Promise.all(secretsIn(input, KEY_SHAPE).map((key) => hash(key))), handler?.mints ? this.spare() : { ...NO_SPARE }]);
    const hook = op === "member_edit" ? await this.hookFor(input).catch(() => null) : undefined;
    if (hook === null) return refusal("unavailable", "Whiteboard can't keep a webhook's secret just now.", "Try again later.");
    if (hook) spare.hook = hook;
    if (op === "push_add") {
      const who = this.#made ? this.one<{ id: string }>("SELECT id FROM members WHERE token_hash = ? AND kind = 'person'", tokenHash) : undefined;
      const sub = subscriptionOf(isRecord(input) ? input.subscription : null);
      if (who && sub) {
        const sealed = await seal(this.env.WB_SECRET, `push:${who.id}`, JSON.stringify(sub)).catch(() => null);
        if (!sealed) return refusal("unavailable", "Whiteboard can't keep this device's notifications just now.", "Try again later.");
        spare.push = { member: who.id, sealed, endpoint: await hash(sub.endpoint) };
      }
    }
    if (op === "cloud_add") {
      const cloud = await this.cloudFor(input).catch(() => null);
      if (!cloud) return refusal("unavailable", "Whiteboard can't keep a cloud agent's key just now.", "Try again later.");
      spare.cloud = cloud;
    }
    const result = this.run(() => {
      const me = this.actor(tokenHash, op === "since" || op === "ping");
      this.#caller = me.id;
      if (!handler) refuse("invalid", `There's no call named ${op}.`, "Read the guide at /skill.md.");
      if (me.only && !RUN_OPS.has(op)) refuse("not_allowed", "This key works only on the task it came with.", `Read, post in and settle ${me.only}.`);
      this.throttle(me, Boolean(handler.write));
      const meta = this.meta()!;
      if (handler.write && leaked.length) {
        refuse("invalid", "That contains a key, so nothing was posted. If it was a real key, it no longer works.", "Never put a key in a task. If it was your own, ask your person to connect you again.", undefined, () => {
          for (const one of leaked) this.revoke(one);
        });
      }
      // WHY: a person's own token or link opens the board as them, so it's refused before it's stored; it isn't revoked, since that would lock them out
      if (handler.write && secretsIn(input, PERSON_SHAPE).length) refuse("invalid", "That contains someone's own link or token, so nothing was posted.", "Leave it out. A task's address works without the part after #, and people join with an invite from Share.");
      if (handler.person && me.kind !== "person") refuse("not_allowed", "Only a person can do that.", "Ask your person in the task's thread, or with wb_task_ask.");
      if (handler.role && !atLeast(me.role, handler.role)) refuse("not_allowed", handler.role === "manage" ? "Only someone who can manage this board can do that." : "You can view this board, not change it.", "Ask the board's owner.");
      if (handler.starts && me.kind === "agent" && meta.paused) refuse("not_allowed", "A person paused all agents on this board.", "Start nothing new. Finish or hand back what you hold, then end your loop, or wait: wb_task_wait answers as soon as a person lets agents work again.");
      if (handler.grows && this.ctx.storage.sql.databaseSize > LIMITS.boardBytes) refuse("full", "This board is full.", "Ask its owner to remove old tasks.");
      const now = Date.now();
      if (now - meta.active_at > HOUR) this.exec("UPDATE meta SET active_at = ? WHERE id = 1", now);
      if (!meta.paused) this.sweep(now);
      return handler.run(this, me, isRecord(input) ? input : {}, spare);
    });
    if (this.#erase) await this.erase();
    if (this.#mind) await this.schedule();
    this.runs();
    return result;
  }

  private async cloudFor(input: unknown): Promise<Spare["cloud"]> {
    const member = memberId("agent");
    const key = isRecord(input) && typeof input.key === "string" ? input.key.trim() : "";
    return { member, sealed: key ? await seal(this.env.WB_SECRET, `cloud:${member}`, key) : null };
  }

  // WHY: a person hears about what waits on them even with no tab open, on each device they turned it on for; what they can answer in one press comes as buttons
  private notice(to: string | null, task: TaskDb, title: string, body: string, actions: Notice["actions"] = []) {
    if (!to || to === PEOPLE) return;
    const row = this.one<{ kind: Kind; push: string | null }>("SELECT kind, push FROM members WHERE id = ? AND status = 'active'", to);
    if (row?.kind !== "person" || !row.push) return;
    this.#notices.push({ member: to, task: task.id, title, body, actions });
  }

  private async sendNotices(list: Notice[]) {
    const meta = this.meta();
    if (!meta || !this.env.VAPID_PUBLIC || !this.env.VAPID_PRIVATE) return;
    for (const notice of list) {
      const devices = JSON.parse(this.one<{ push: string | null }>("SELECT push FROM members WHERE id = ?", notice.member)?.push ?? "[]") as PushDb;
      if (!devices.length) continue;
      const tokens = await Promise.all(notice.actions.map(async (action) => {
        const token = `${meta.board}.${secret()}`;
        return { action, token, tokenHash: await hash(token) };
      }));
      this.ctx.storage.transactionSync(() => {
        for (const one of tokens) this.exec("INSERT INTO notices (token_hash, member, task, answer, extra, until) VALUES (?, ?, ?, ?, ?, ?)", one.tokenHash, notice.member, notice.task, one.action.answer, one.action.extra ? JSON.stringify(one.action.extra) : null, Date.now() + 3 * DAY);
      });
      const gone: string[] = [];
      for (const device of devices) {
        const sub = await unseal(this.env.WB_SECRET, `push:${notice.member}`, device.s).then((opened) => JSON.parse(opened) as Parameters<typeof push>[0]).catch(() => null);
        if (!sub) continue;
        const message = { title: notice.title, body: notice.body, url: `${device.o}/b/${meta.board}/t/${notice.task}`, tag: notice.task, actions: tokens.map((one) => ({ action: one.action.action, title: one.action.title })), act: Object.fromEntries(tokens.map((one) => [one.action.action, one.token])) };
        if ((await push(sub, message, { publicKey: this.env.VAPID_PUBLIC, privateKey: this.env.VAPID_PRIVATE })) === "gone") gone.push(device.e);
      }
      // WHY: devices are read again as they're written, so one added while these pushes went out is kept
      if (gone.length)
        this.ctx.storage.transactionSync(() => {
          const now = JSON.parse(this.one<{ push: string | null }>("SELECT push FROM members WHERE id = ?", notice.member)?.push ?? "[]") as PushDb;
          this.exec("UPDATE members SET push = ? WHERE id = ?", JSON.stringify(now.filter((device) => !gone.includes(device.e))), notice.member);
        });
    }
  }

  pushAdd(me: Member, args: Args, spare: Spare) {
    if (!spare.push || spare.push.member !== me.id) refuse("invalid", "That isn't a push subscription this board can use.", "Turn notifications on again.");
    const origin = text(args, "origin", 200, true)!;
    const devices = (JSON.parse(me.push ?? "[]") as PushDb).filter((device) => device.e !== spare.push!.endpoint);
    const kept = [...devices, { e: spare.push.endpoint, s: spare.push.sealed, o: origin }].slice(-5);
    this.exec("UPDATE members SET push = ? WHERE id = ?", JSON.stringify(kept), me.id);
    return { ok: true };
  }

  async noticeAct(token: string): Promise<{ ok: true } | Refusal> {
    if (!this.meta()) return refusal("board_gone", "This board was deleted.", "Stop.");
    const tokenHash = await hash(token);
    const done = this.run(() => {
      const row = this.one<{ member: string; task: string; answer: string; extra: string | null; until: number }>("SELECT * FROM notices WHERE token_hash = ?", tokenHash);
      if (!row) return refusal("not_allowed", "That button was already used.", "Open the task on the board.");
      this.exec("DELETE FROM notices WHERE member = ? AND task = ?", row.member, row.task);
      if (row.until < Date.now()) return refusal("not_allowed", "That notification is too old to answer from.", "Open the task on the board.");
      const member = this.memberOf(row.member);
      if (member.status !== "active") return refusal("key_revoked", "You're no longer on this board.", "Stop.");
      this.decide(member, { id: row.task, answer: row.answer, ...(row.extra ? (JSON.parse(row.extra) as Args) : {}) });
      return { ok: true as const };
    });
    this.runs();
    return done;
  }

  // WHY: a routine's wake skipped while its agent was still calling is worth a session only if work still waits for it once it's quiet: a task given to it or ready for it, a mention it hasn't read, or a task handed back to it since it last called
  private wakeQuiet(now: number) {
    if (this.meta()?.paused) return;
    for (const row of this.all<MemberDb>("SELECT * FROM members WHERE wake_at IS NOT NULL AND wake_at <= ?", now - LIVE_MS)) {
      this.exec("UPDATE members SET wake_at = NULL WHERE id = ?", row.id);
      const member: Member = { ...row, lists: parse(row.lists) };
      if (row.status !== "active") continue;
      const handed = this.one("SELECT 1 AS x FROM tasks WHERE holder = ? AND state = 'working' AND updated_at > ?", row.id, row.seen_at ?? 0);
      const ready = () => this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'open'").some((task) => !this.kids(task.id) && this.takeable(member, task, this.blockers(task.id).length > 0));
      if (this.pending(member) > 0 || handed || ready()) this.#hooks.send(row.id, this.cursor());
    }
  }

  // WHY: a person adds a cloud agent once, with the vendor's key; it's sealed to that agent and never comes back to a browser
  cloudAdd(me: Member, args: Args, spare: Spare) {
    const service = text(args, "service", 20, true) as CloudService;
    if (!CLOUD_SERVICES.includes(service)) refuse("invalid", `service takes ${CLOUD_SERVICES.join(", ")}.`, "Pick one of those.");
    const kept = keptOf(service, args, this.local);
    if (typeof kept === "string") refuse("invalid", kept, "Check it and add the agent again.");
    if (!spare.cloud) refuse("unavailable", "Whiteboard couldn't keep the key.", "Try again.");
    const origin = text(args, "origin", 200, true)!;
    this.room("agent");
    const cloud: CloudDb = { service, sealed: spare.cloud.sealed, origin, ...(kept.url ? { url: kept.url } : {}), ...(kept.org ? { org: kept.org } : {}), ...(kept.repo ? { repo: kept.repo } : {}), ...(kept.branch ? { branch: kept.branch } : {}) };
    this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, created_at, sponsor, client, cloud) VALUES (?, 'agent', ?, 'do', 'active', NULL, ?, 'cloud', ?, ?, ?, ?)", spare.cloud.member, this.unique(plain(args.name, LIMITS.name) || CLOUD_NAMES[service]), this.scope(args), Date.now(), me.id, CLOUD_NAMES[service], JSON.stringify(cloud));
    this.dress();
    this.#changed = true;
    return { ok: true, id: spare.cloud.member };
  }

  // WHY: after every change, a task given to a cloud agent that is ready and has no session starts one; sessions whose task moved on end
  private runs() {
    if (!this.#made || !this.meta()) return;
    const now = Date.now();
    this.ctx.storage.sql.exec("UPDATE runs SET ended_at = ? WHERE ended_at IS NULL AND (until < ? OR task NOT IN (SELECT id FROM tasks WHERE state = 'working' AND holder = runs.member))", now, now);
    // WHY: a session ends when its task leaves its hands; when a person's answer or change request hands the task back, a fresh session picks it up
    const due = this.all<TaskDb & { cloud_member: string }>("SELECT t.*, m.id AS cloud_member FROM tasks t JOIN members m ON m.id = COALESCE(t.holder, t.for_) WHERE m.cloud IS NOT NULL AND m.status = 'active' AND ((t.state = 'open' AND t.for_ = m.id) OR (t.state = 'working' AND t.holder = m.id)) AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task = t.id AND r.ended_at IS NULL)");
    const meta = this.meta();
    if (!meta || meta.paused) return;
    for (const task of due) {
      const member = this.memberOf(task.cloud_member);
      if (this.kids(task.id) || (task.state === "open" && !this.takeable(member, task, this.blockers(task.id).length > 0))) continue;
      this.ctx.waitUntil(this.startRun(task.id, member.id).catch(() => undefined));
    }
  }

  private async startRun(runTask: string, runMember: string) {
    const meta = this.meta()!;
    const token = `${KEY_PREFIX}${meta.board}_${secret()}`;
    const tokenHash = await hash(token);
    const started = this.run(() => {
      const task = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ? AND ((state = 'open' AND for_ = ?) OR (state = 'working' AND holder = ?))", runTask, runMember, runMember);
      if (!task || this.one("SELECT 1 AS x FROM runs WHERE task = ? AND ended_at IS NULL", runTask)) refuse("invalid", "Already started.", "Nothing to do.");
      const now = Date.now();
      const resumed = task.state === "working";
      this.exec("UPDATE tasks SET state = 'working', holder = ?, epoch = epoch + ?, lease_until = ?, updated_at = ? WHERE id = ?", runMember, resumed ? 0 : 1, now + RUN_MS, now, task.id);
      this.exec("INSERT INTO runs (task, member, token_hash, until, started_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(task) DO UPDATE SET member = excluded.member, token_hash = excluded.token_hash, until = excluded.until, run = NULL, link = NULL, checks = 0, next_at = NULL, ended_at = NULL, started_at = excluded.started_at", task.id, runMember, tokenHash, now + RUN_MS, now);
      // WHY: a fresh session gets the task's first words, and one resumed after a person asked for changes or answered gets what they said, so it starts on the right thing
      const first = resumed
        ? this.one<{ text: string; by: string; seq: number }>("SELECT text, by, seq FROM posts WHERE task = ? AND kind IN ('changes', 'answer') AND by IS NOT NULL ORDER BY seq DESC LIMIT 1", task.id)
        : this.one<{ text: string; by: string; seq: number }>("SELECT text, by, seq FROM posts WHERE task = ? AND kind = 'post' AND by IS NOT NULL ORDER BY seq LIMIT 1", task.id);
      const words = first && this.who(first.by).kind === "person" ? first.text : undefined;
      // WHY: a fresh session has read the words in its brief, so its first post isn't refused for them; a resumed one reads the thread first, since more may have been said
      if (!resumed && first && words) this.touch(this.memberOf(runMember), task, first.seq);
      const asker = this.who(task.owner ?? task.added_by);
      return { task: { ...task, epoch: task.epoch + (resumed ? 0 : 1) }, asker: asker.name, words, resumed };
    });
    if (isRefusal(started)) return;
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", runMember)!;
    const cloud = JSON.parse(member.cloud!) as CloudDb;
    const service = SERVICES[cloud.service];
    const brief = cloudBrief({ origin: cloud.origin, board: meta.board, id: started.task.id, title: started.task.title, asker: started.asker, resumed: started.resumed, ...(started.task.done_when ? { doneWhen: started.task.done_when } : {}), ...(started.words ? { words: started.words } : {}), token, secret: cloud.service === "devin", lease: started.task.epoch });
    try {
      const key = cloud.sealed ? await unseal(this.env.WB_SECRET, `cloud:${member.id}`, cloud.sealed) : undefined;
      const made = await service.start({ ...cloud, ...(key ? { key } : {}) }, brief, { id: started.task.id, title: started.task.title }, token);
      this.run(() => {
        this.exec("UPDATE runs SET run = ?, link = ?, next_at = ? WHERE task = ? AND token_hash = ?", made.run ? JSON.stringify(made.run) : null, made.link ?? null, service.check && made.run ? Date.now() + FIRST_CHECK_MS : null, started.task.id, tokenHash);
        this.line(started.task.id, `${member.name} started working on this in the cloud${made.link ? `: ${made.link}` : ""}`);
        if (made.link) this.exec("UPDATE tasks SET show = COALESCE(show, ?) WHERE id = ?", JSON.stringify({ url: made.link }), started.task.id);
      });
      await this.schedule();
    } catch (error) {
      const why = error instanceof CloudError ? error.message : "couldn't be started";
      this.run(() => this.handBack(started.task.id, member, `${CLOUD_NAMES[cloud.service]} ${why}`));
    }
  }

  // WHY: a cloud session that can't start, or ends without settling, hands its task back to Up next with the reason, so nothing waits on a session that isn't there
  private handBack(runTask: string, member: MemberDb, why: string) {
    const now = Date.now();
    this.exec("UPDATE runs SET ended_at = ? WHERE task = ? AND ended_at IS NULL", now, runTask);
    const task = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", runTask);
    if (!task || task.holder !== member.id || isClosed(task.state)) return;
    this.exec("UPDATE tasks SET state = 'open', holder = NULL, for_ = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, runTask);
    this.line(runTask, `${member.name} couldn't finish this (${why}), so it's back in Up next`);
    this.ready({ ...task, state: "open", holder: null, for_: null });
    this.parent(task.parent);
  }

  // WHY: a vendor that reports how its session went is asked 5 minutes after the start, then every 10, and what it says settles the task when the agent itself didn't
  private async checkRuns(now: number) {
    for (const run of this.all<RunDb>("SELECT * FROM runs WHERE ended_at IS NULL AND next_at IS NOT NULL AND next_at <= ?", now)) {
      const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", run.member);
      const cloud = member?.cloud ? (JSON.parse(member.cloud) as CloudDb) : null;
      const check = cloud ? SERVICES[cloud.service].check : undefined;
      if (!member || !cloud || !check || !run.run) continue;
      const ran = await (async () => {
        const key = cloud.sealed ? await unseal(this.env.WB_SECRET, `cloud:${member.id}`, cloud.sealed) : undefined;
        return check({ ...cloud, ...(key ? { key } : {}) }, JSON.parse(run.run!) as Record<string, string>);
      })().catch(() => ({ state: "running" as const }));
      this.run(() => {
        const at = Date.now();
        const task = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", run.task);
        if (!task || task.holder !== member.id || task.state !== "working") return void this.exec("UPDATE runs SET ended_at = ? WHERE task = ?", at, run.task);
        if (ran.state === "done") {
          const result = ran.result ?? (ran.link ? `Finished: ${ran.link}` : `${member.name} finished its session.`);
          // WHY: a session's result is an agent's result like any other, so it waits for review where the board or its list asks, or while a required field is empty
          const review = Boolean(this.meta()!.review) || Boolean(this.list(task.list).review) || this.missing(task).length > 0;
          this.exec("UPDATE tasks SET state = ?, need = ?, result = ?, version = version + 1, result_by = ?, result_at = ?, show = COALESCE(?, show), why = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", review ? "needs-person" : "done", review ? "review" : null, result, member.id, at, ran.link ? JSON.stringify({ url: ran.link }) : null, at, review ? null : at, task.id);
          this.line(task.id, result, member.id, "result");
          this.exec("UPDATE runs SET ended_at = ? WHERE task = ?", at, task.id);
          if (review) this.notice(this.answerable(task), task, `${member.name} finished ${task.title}`, headline(result), [{ action: "approve", title: "Approve", answer: "approve", extra: { version: task.version + 1 } }]);
          else this.closed({ ...task, state: "done" });
        } else if (ran.state === "failed") {
          const why = ran.result ?? "The session failed.";
          this.exec("UPDATE runs SET ended_at = ? WHERE task = ?", at, task.id);
          // WHY: a failed check sends the work back to be fixed, as it does when an agent settles it as failed
          if (!(task.check_ && this.fix(task, this.memberOf(member.id), why))) {
            this.exec("UPDATE tasks SET state = 'failed', why = ?, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", why, at, at, task.id);
            this.line(task.id, why, member.id, "result");
            this.closed({ ...task, state: "failed" });
          }
        } else if (run.checks + 1 >= CHECKS_MOST) this.handBack(task.id, member, "ran out of time");
        else this.exec("UPDATE runs SET checks = checks + 1, next_at = ? WHERE task = ?", at + CHECK_MS, task.id);
      });
    }
  }

  // WHY: a hook's secret is made and sealed before the transaction, since sealing waits on crypto; it's used only if the edit sets a hook on that same agent
  private async hookFor(input: unknown): Promise<Spare["hook"] | undefined> {
    if (!isRecord(input) || typeof input.hook !== "string" || !input.hook.trim() || typeof input.id !== "string") return undefined;
    if (isRoutine(input.hook.trim())) return isRoutineToken(input.token) ? { member: input.id, secret: null, sealed: await seal(this.env.WB_SECRET, `hook:${input.id}`, input.token) } : undefined;
    const made = hookSecret();
    return { member: input.id, secret: made, sealed: await seal(this.env.WB_SECRET, `hook:${input.id}`, made) };
  }

  // WHY: one alarm serves both the board's deletion date and the minder, so it's set to whichever comes first
  private async schedule() {
    this.#mind = false;
    const meta = this.meta();
    if (!meta) return;
    const at = this.nextAlarm(meta, Date.now());
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(at);
  }

  private nextAlarm(meta: Meta, now: number): number {
    const deletion = meta.opened_at ? meta.active_at + LIMITS.idleDays * DAY : meta.created_at + LIMITS.unopenedDays * DAY;
    const quiet = this.one<{ at: number | null }>("SELECT MIN(updated_at) AS at FROM tasks t WHERE state = 'working' AND next_step IS NULL AND (nudged_at IS NULL OR nudged_at < updated_at) AND EXISTS (SELECT 1 FROM members m WHERE m.id = t.holder AND m.kind = 'agent')")?.at;
    const check = this.one<{ at: number | null }>("SELECT MIN(next_at) AS at FROM runs WHERE ended_at IS NULL")?.at;
    // WHY: a lapsed hold goes back to Up next on time even on a board nobody is calling, and a routine skipped while its agent was busy is looked at once the agent is quiet; a paused board does neither, so it waits for both until agents may work again
    const lapse = meta.paused ? null : this.one<{ at: number | null }>("SELECT MIN(lease_until) AS at FROM tasks WHERE state = 'working' AND lease_until IS NOT NULL")?.at;
    const wake = meta.paused ? null : this.one<{ at: number | null }>("SELECT MIN(wake_at) AS at FROM members WHERE wake_at IS NOT NULL")?.at;
    return Math.max(now + 1000, Math.min(deletion, quiet ? quiet + QUIET_MS : deletion, check ?? deletion, lapse ?? deletion, wake ? wake + LIVE_MS : deletion));
  }

  // WHY: an agent that holds a task and goes quiet for 2 hours is asked how it's going, once, in the task and on its wait, so a stuck task shows before anyone has to look
  private mind(now: number) {
    this.run(() => {
      for (const task of this.all<TaskDb>("SELECT t.* FROM tasks t WHERE state = 'working' AND next_step IS NULL AND updated_at < ? AND (nudged_at IS NULL OR nudged_at < updated_at) AND EXISTS (SELECT 1 FROM members m WHERE m.id = t.holder AND m.kind = 'agent' AND m.status = 'active')", now - QUIET_MS)) {
        const holder = this.who(task.holder);
        this.exec("UPDATE tasks SET nudged_at = ? WHERE id = ?", now, task.id);
        this.line(task.id, `How is this going, ${holder.name}? It's been quiet for 2 hours`, null, "line", [holder.id]);
        this.event("mention", task, holder.id, `${task.id} ${quote(task.title)} has been quiet for 2 hours. Post where it stands, settle it, or hand it back.`);
      }
    });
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

  // WHY: a person's pointer goes to the other people who have the canvas in front of them and to nobody else: never an agent, and never a screen that hasn't said it is looking. It is a frame's name and two whole numbers, checked, and who sent it comes from the connection. Nothing is stored. A sender nobody is looking at is told so and stops, so one person alone on a board costs nothing
  webSocketMessage(socket: WebSocket, said: string | ArrayBuffer) {
    if (typeof said !== "string" || said.length > 80) return;
    const held = socket.deserializeAttachment() as Socket | null;
    if (held?.kind !== "person") return;
    const lookers = () => this.ctx.getWebSockets("person").filter((other) => other !== socket && (other.deserializeAttachment() as Socket).sees && (other.deserializeAttachment() as Socket).member !== held.member);
    if (said === "see" || said === "unsee") {
      socket.serializeAttachment({ member: held.member, kind: held.kind, lists: held.lists, ...(said === "see" ? { sees: true as const } : {}) });
      for (const other of lookers()) send(other, said === "see" ? '{"type":"look"}' : JSON.stringify({ type: "at", who: held.member }));
      return;
    }
    const at = said === "at" ? null : POINTER_SAID.exec(said);
    if (!held.sees || (said !== "at" && !at)) return;
    const now = Date.now();
    if (now - (this.#pointed.get(held.member) ?? 0) < 50) return;
    this.#pointed.set(held.member, now);
    // WHY: a private list's frame is never named to someone who may not have the list
    if (at?.[1]?.startsWith("list:") && this.one<{ private_: number }>("SELECT private_ FROM lists WHERE id = ?", at[1].slice(5))?.private_ !== 0) return;
    const others = lookers();
    if (!others.length) return send(socket, '{"type":"alone"}');
    const note = JSON.stringify(at ? { type: "at", who: held.member, lane: at[1], x: Number(at[2]), y: Number(at[3]) } : { type: "at", who: held.member });
    for (const other of others) send(other, note);
  }

  webSocketClose(socket: WebSocket) {
    const held = socket.deserializeAttachment() as Socket | null;
    shut(socket, "bye");
    if (held?.kind !== "person") return;
    for (const other of this.ctx.getWebSockets("person")) {
      if (other === socket) continue;
      send(other, '{"type":"changed"}');
      if (held.sees && (other.deserializeAttachment() as Socket).sees) send(other, JSON.stringify({ type: "at", who: held.member }));
    }
  }

  async alarm() {
    const meta = this.meta();
    if (!meta) return;
    const now = Date.now();
    const unopened = !meta.opened_at && now - meta.created_at >= LIMITS.unopenedDays * DAY;
    if (unopened || now - meta.active_at >= LIMITS.idleDays * DAY) return this.erase();
    if (!meta.paused) this.run(() => this.sweep(now));
    this.mind(now);
    this.wakeQuiet(now);
    await this.checkRuns(now);
    this.runs();
    await this.ctx.storage.setAlarm(this.nextAlarm(this.meta()!, Date.now()));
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
    const run = this.one<RunDb>("SELECT * FROM runs WHERE token_hash = ?", tokenHash);
    const row = run ? (run.ended_at === null && run.until > Date.now() ? this.one<MemberDb>("SELECT * FROM members WHERE id = ?", run.member) : undefined) : this.one<MemberDb>("SELECT * FROM members WHERE token_hash = ?", tokenHash);
    // WHY: a revoked key's hash is gone with its member, so the board can't tell one from a key it never gave out, and says only what is true of both
    if (!row || row.status === "removed") refuse("key_revoked", run ? "That key was for one session, which has ended." : "This board doesn't know that key: it was cut short or changed somewhere, or it was taken back.", run ? "Stop and tell your person." : "Send the whole key exactly as its file holds it. If it already is, stop and tell your person.");
    if (row.status === "pending" && !pendingOk) refuse("not_allowed", "No person has allowed you on this board yet.", "Reply to your person, then call wb_task_wait: it answers as soon as they allow you.");
    const now = Date.now();
    if (!row.seen_at || now - row.seen_at > 30_000) this.exec("UPDATE members SET seen_at = ? WHERE id = ?", now, row.id);
    // WHY: any call an agent makes shows it's alive, so it renews every hold it has that hasn't lapsed, at most every 30 seconds
    if (row.kind === "agent" && row.status === "active" && now - (this.#renewed.get(row.id) ?? 0) > 30_000) {
      this.#renewed.set(row.id, now);
      this.exec("UPDATE tasks SET lease_until = MAX(lease_until, ?) WHERE holder = ? AND state = 'working' AND lease_until IS NOT NULL AND lease_until >= ?", now + LEASE, row.id, now);
    }
    if (row.kind === "person" && !meta.opened_at) this.exec("UPDATE meta SET opened_at = ?, active_at = ? WHERE id = 1", now, now);
    return { ...row, lists: parse(row.lists), ...(run ? { only: run.task } : {}) };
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

  // WHY: an Allow on the sign-in page makes its agent before the app trades the code for a key, so one whose code ran out unused is taken away and doesn't count toward the board's agents
  private unclaimed(now: number) {
    for (const row of this.all<{ id: string }>("SELECT id FROM members m WHERE kind = 'agent' AND place = 'chat' AND cloud IS NULL AND token_hash IS NULL AND status = 'active' AND NOT EXISTS (SELECT 1 FROM oauth o WHERE o.member = m.id AND o.until > ?)", now)) this.drop(row.id);
  }

  private sweep(now: number) {
    this.unclaimed(now);
    for (const offer of this.all<{ id: string; added_by: string }>("SELECT id, added_by FROM tasks WHERE offer_at IS NOT NULL AND offer_at < ? AND ok_by IS NULL AND closed_at IS NULL", now - LIMITS.offerDays * DAY)) this.remove(this.memberOf(offer.added_by), { id: offer.id });
    for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'working' AND lease_until IS NOT NULL AND lease_until < ?", now)) {
      const holder = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", task.holder);
      // WHY: a cloud session that outlived its key is over, and its task goes back for anyone, or the board would start another paid session on it
      if (holder?.cloud) {
        this.handBack(task.id, holder, "ran out of time");
        continue;
      }
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      this.line(task.id, `${this.who(task.holder).name} stopped responding, so this is back in Up next`);
      this.ready({ ...task, state: "open", holder: null });
      this.parent(task.parent);
    }
  }

  private memberOf(id: string): Member {
    const row = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", id)!;
    return { ...row, lists: parse(row.lists) };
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
    const who: Who = row ? { id: row.id, kind: row.kind, name: row.name, look: this.lookOf(row), ...markOf(row.mark) } : { id, kind: "person", name: "Someone", look: NOBODY };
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
    this.exec("UPDATE members SET client = ?, mark = CASE WHEN mark = 'off' OR mark LIKE 'set:%' THEN mark ELSE ? END WHERE id = ? AND kind = 'agent'", app.name, app.mark ?? null, id);
    this.#changed = true;
  }

  private unique(name: string): string {
    const taken = new Set(this.all<{ name: string }>("SELECT name FROM members WHERE status != 'removed'").map((row) => row.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const room = LIMITS.name - String(n).length - 1;
      const short = name.length <= room ? name : cut(name, room).replace(/[\s._'-]+[^\s._'-]*$/, "") || cut(name, room);
      const next = `${short} ${n}`;
      if (!taken.has(next.toLowerCase())) return next;
    }
  }

  private room(kind: Kind) {
    const have = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE kind = ? AND status != 'removed'", kind)!.n;
    const most = kind === "agent" ? LIMITS.agents : LIMITS.people;
    if (have >= most) refuse("full", `This board already has ${most} ${kind === "agent" ? "agents" : "people"}.`, "Ask the board's owner to remove one first.");
  }

  private line(task: string, words: string, by: string | null = null, kind: PostKind = "line", mentions: string[] = [], ref: string | null = null, data: string | null = null): number {
    this.exec("INSERT INTO posts (task, by, kind, text, mentions, ref, at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", task, by, kind, words, mentions.length ? JSON.stringify(mentions) : null, ref, Date.now(), data);
    this.#changed = true;
    return this.one<{ seq: number }>("SELECT last_insert_rowid() AS seq")!.seq;
  }

  private event(kind: string, task: TaskDb | null, to: string | null, words: string, list: string | null = null) {
    this.exec("INSERT INTO events (at, task, kind, to_, list, text) VALUES (?, ?, ?, ?, ?, ?)", Date.now(), task?.id ?? null, kind, to, list, words);
    const seq = this.cursor();
    if (seq % 500 === 0) this.exec("DELETE FROM events WHERE seq <= ?", seq - KEPT_EVENTS);
    const target = to ?? (list ? `list:${list}` : "*");
    this.#pointers.add(target);
    if (kind !== "approved" && kind !== "stopped" && !(kind === "board" && this.meta()?.paused)) {
      this.#wakes.add(target);
      if (!task || !this.#handed.has(task.id)) this.#callerWakes.add(target);
    }
  }

  // WHY: the test a wait makes for a list's news, so a pointer never wakes an agent for a list it can't work
  private hears(id: string, list: string): boolean {
    const row = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", id);
    if (!row) return false;
    const member: Member = { ...row, lists: parse(row.lists) };
    return atLevel(this.level(member, list), "do") && (!member.lists || member.lists.includes(list));
  }

  private ready(task: TaskDb) {
    if (task.state !== "open" || this.blockers(task.id).length || this.kids(task.id)) return;
    if (!this.okd(task) && task.for_ !== task.added_by) return;
    if (task.for_ === PEOPLE) return;
    if (task.for_) return this.event("given", task, task.for_, `${task.id} ${quote(task.title)} is yours to take.`);
    // WHY: a private task shows only to those tied to it, so its title never goes out to the list
    if (task.private_) return;
    this.event("ready", task, null, `${task.id} ${quote(task.title)} is ready to take.`, task.list);
  }

  // WHY: an agent that leaves a decision for its person is waiting on it, so what the person says there comes back to that agent
  private leftFor(me: Member, task: TaskDb): boolean {
    return me.kind === "person" && task.for_ === PEOPLE && this.who(task.added_by).kind === "agent";
  }

  // WHY: an agent's task starts at once unless this board asks a person to confirm agents' tasks first
  private okd(task: TaskDb): boolean {
    return Boolean(task.ok_by) || this.who(task.added_by).kind === "person" || !this.meta()?.confirm;
  }

  private blockers(id: string): string[] {
    return this.all<{ on_: string }>("SELECT d.on_ FROM deps d JOIN tasks t ON t.id = d.on_ WHERE (d.task = ? OR d.task = (SELECT parent FROM tasks WHERE id = ?)) AND t.state != 'done'", id, id).map((row) => row.on_);
  }

  private kids(id: string): number {
    return this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE parent = ?", id)!.n;
  }

  // WHY: a list without a grant follows the board role; a private list shows only to the people given it and the board's managers; a grant wins, except over a person who manages the board, who manages every list so no list can be closed to them
  private level(me: Member, list: string): Level {
    me.levels ??= new Map();
    const known = me.levels.get(list);
    if (known) return known;
    const boss = me.kind === "person" && me.role === "manage";
    const grant = boss ? undefined : this.one<{ level: Level }>("SELECT level FROM grants WHERE list = ? AND member = ?", list, me.id)?.level;
    const row = this.one<{ private_: number }>("SELECT private_ FROM lists WHERE id = ?", list);
    const level: Level = boss ? "manage" : (grant ?? (row?.private_ ? "none" : me.role === "manage" ? "manage" : me.role === "do" ? "do" : "view"));
    me.levels.set(list, level);
    return level;
  }

  // WHY: what a task waits on is named only to someone who may see it, since it can sit on a private list
  private blocker(me: Member, id: string): { stuckOn?: string } {
    const on = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id);
    return on && this.sees(me, on) ? { stuckOn: on.title } : {};
  }

  // WHY: someone tied to a task always sees it; anyone else needs the list, and a private task shows only to whoever is tied to it
  private sees(me: Member, task: TaskDb): boolean {
    const tied = task.for_ === me.id || task.holder === me.id || task.added_by === me.id || task.owner === me.id;
    if (task.private_) return tied;
    if (tied) return true;
    if (!atLevel(this.level(me, task.list), "view")) return false;
    return me.kind === "person" || !me.lists || me.lists.includes(task.list);
  }

  private can(me: Member, task: TaskDb, least: Level, doing: string) {
    const tied = task.holder === me.id || task.for_ === me.id;
    // WHY: whoever holds or is given a task may post on it and work it with view on its list; managing still takes the list's own level
    if (tied && atLevel("do", least) && atLevel(this.level(me, task.list), "view")) return;
    if (!atLevel(this.level(me, task.list), least)) refuse("not_allowed", `You can't ${doing} on ${this.list(task.list).name}.`, "Ask someone who manages that list to share it with you.");
  }

  // WHY: only the task's own person, or someone who manages its list, approves, answers or confirms it
  // WHY: an agent that handed a task back doesn't get it again on its own, only once a person posts in it, changes it or gives it to that agent
  private backedBy(me: Member, task: TaskDb): boolean {
    return me.kind === "agent" && task.for_ !== me.id && Boolean(task.backed && (JSON.parse(task.backed) as string[]).includes(me.id));
  }

  // WHY: whatever a person does with a task is a fresh start for the agents that handed it back
  private unback(me: Member, task: TaskDb): boolean {
    if (me.kind !== "person" || !task.backed) return false;
    this.exec("UPDATE tasks SET backed = NULL WHERE id = ?", task.id);
    return true;
  }

  // WHY: an offer waits for its own person, so until it's taken on only someone who decides it changes, closes or turns it down; anyone else can read it and post in it
  private offerHeld(me: Member, task: TaskDb, doing: string) {
    if (task.offer_at && !task.ok_by && !this.decides(me, task)) refuse("not_allowed", `Only ${task.owner ? this.who(task.owner).name : "whoever added it"}, or someone who manages ${this.list(task.list).name}, ${doing}.`, "Post in it, or ask them on the board.");
  }

  private decides(me: Member, task: TaskDb): boolean {
    return decidesTask(me, me.kind === "person" ? this.level(me, task.list) : undefined, { owner: task.owner, addedBy: task.added_by, for: task.for_ });
  }

  // WHY: the same test take makes, so take with no id, ready flags and idle never count a task the caller would be refused
  private takeable(me: Member, task: TaskDb, blocked: boolean): boolean {
    if (task.state !== "open" || blocked || !atLeast(me.role, "do") || !this.sees(me, task)) return false;
    if (!atLevel(this.level(me, task.list), task.for_ === me.id ? "view" : "do")) return false;
    if (task.for_ === PEOPLE) return me.kind === "person";
    if (task.for_ && task.for_ !== me.id) return false;
    if (me.kind === "agent" && me.lists && !me.lists.includes(task.list) && task.for_ !== me.id) return false;
    if (this.backedBy(me, task)) return false;
    // WHY: a person starting on an offer takes it on, which only someone who decides it may do
    if (me.kind === "person") return !task.offer_at || Boolean(task.ok_by) || this.decides(me, task);
    return task.added_by === me.id || this.okd(task);
  }

  private rows(me: Member, tasks: TaskDb[]): TaskRow[] {
    const open = new Map<string, string[]>();
    for (const dep of this.all<{ task: string; on_: string }>("SELECT d.task, d.on_ FROM deps d JOIN tasks t ON t.id = d.on_ WHERE t.state != 'done'")) open.set(dep.task, [...(open.get(dep.task) ?? []), dep.on_]);
    const plans = new Map(this.all<{ parent: string; total: number; done: number }>("SELECT parent, COUNT(*) AS total, SUM(state = 'done') AS done FROM tasks WHERE parent IS NOT NULL GROUP BY parent").map((plan) => [plan.parent, { done: plan.done, total: plan.total }]));
    const settled = new Set(this.all<TaskDb>("SELECT * FROM tasks WHERE id IN (SELECT DISTINCT parent FROM tasks WHERE parent IS NOT NULL)").filter((plan) => this.okd(plan)).map((plan) => plan.id));
    // WHY: a task waiting on one that failed or was stopped will never start on its own, so a person is asked
    const failed = new Set(this.all<{ id: string }>("SELECT id FROM tasks WHERE state IN ('failed', 'stopped')").map((row) => row.id));
    return tasks.map((task) => {
      const blockedBy = [...(open.get(task.id) ?? []), ...(task.parent ? (open.get(task.parent) ?? []) : [])];
      return { ...this.shape(me, task, blockedBy, plans.get(task.id), !task.parent || settled.has(task.parent), blockedBy.find((id) => failed.has(id))), ...(task.note ? { note: task.note } : {}) };
    });
  }

  private shape(me: Member, task: TaskDb, blockedBy: string[], plan: { done: number; total: number } | undefined, planOkd: boolean, stuckOn?: string): TaskRow {
    const closed = isClosed(task.state);
    const waitsOk = !closed && planOkd && !this.okd(task) && !task.offer_at && task.for_ !== PEOPLE && (plan ? true : task.state === "open" && task.for_ !== task.added_by);
    // WHY: a task waiting on one that failed will never start on its own, so it rises to a person with what it waits on named
    const need: Need | undefined = task.state === "needs-person" ? (task.need ?? "review") : task.offer_at && task.state === "open" && !task.ok_by ? "offer" : stuckOn && task.state === "open" ? "stuck" : waitsOk ? "ok" : undefined;
    const ask = task.ask ? (JSON.parse(task.ask) as AskDb) : undefined;
    const show = task.show ? (JSON.parse(task.show) as Show) : undefined;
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
      ...(need === "answer" && ask ? { question: ask.question, ...(ask.choices.length && !ask.multi && !ask.fields?.length ? { choices: ask.choices } : {}) } : {}),
      ...(need === "stuck" && stuckOn ? this.blocker(me, stuckOn) : {}),
      ...(task.next_step && task.state === "working" ? { next: task.next_step } : {}),
      ...(show ? { show } : {}),
      ...(task.check_ ? { check: true as const } : {}),
      ...(task.owner ? { owner: this.who(task.owner) } : {}),
      ...(task.private_ ? { private: true as const } : {}),
      ...(task.fields ? { values: JSON.parse(task.fields) as Record<string, string | number | boolean> } : {}),
      ...(task.place && me.kind === "person" ? { place: JSON.parse(task.place) as Place } : {}),
      ...(task.result ? { result: task.summary ?? headline(task.result), version: task.version } : {}),
      ...(task.why ? { why: headline(task.why) } : {}),
      ...(me.kind === "agent" && !plan && this.takeable(me, task, blockedBy.length > 0) ? { ready: true } : {}),
      updatedAt: task.updated_at,
      ...(task.closed_at ? { closedAt: task.closed_at } : {})
    };
  }

  private task(me: Member, id: unknown): TaskDb {
    const task = typeof id === "string" && (!me.only || id.trim() === me.only) ? this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id.trim()) : undefined;
    if (!task || !this.sees(me, task)) refuse("not_found", `No task has the id ${typeof id === "string" ? id : "you sent"} on this board.`, "Find tasks with wb_tasks_find.");
    return task;
  }

  private member(me: Member, name: string): Who {
    if (name.toLowerCase() === "me") return this.who(me.id);
    if (PEOPLE_WORDS.includes(name.toLowerCase())) return this.who(PEOPLE);
    const active = this.all<{ id: string; name: string }>("SELECT id, name FROM members WHERE status = 'active'");
    const found = active.find((row) => row.id === name) ?? active.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (!found) refuse("invalid", `No one on this board is called ${quote(name)}.`, `Use ${[...active.map((row) => row.name), "me"].join(", ")}, or person for your person.`);
    return this.who(found.id);
  }

  // WHY: a task given to someone who can't see its list, or to an agent that may only offer tasks, could never be taken by them and would count as waiting for them forever
  private reach(forId: string | null, list: string, quiet = false): boolean {
    if (!forId || forId === PEOPLE) return true;
    const them = this.memberOf(forId);
    if (!(them.kind === "agent" && them.role === "view") && atLevel(this.level(them, list), "view")) return true;
    if (quiet) return false;
    const where = this.list(list).name;
    if (!atLevel(this.level(them, list), "view")) refuse("not_allowed", `${them.name} can't see ${where}, so the task can't be theirs.`, `Share ${where} with ${them.name} first, or give it to someone else.`);
    return refuse("not_allowed", `${them.name} can only offer tasks, so the task can't be theirs.`, "Give it to someone else.");
  }

  private list(name: string | undefined): ListDb {
    const lists = this.all<ListDb>("SELECT * FROM lists ORDER BY pos");
    const found = name ? (lists.find((row) => row.id === name) ?? lists.find((row) => row.name.toLowerCase() === name.toLowerCase())) : lists.find((row) => row.id === GENERAL);
    // WHY: a private list's name is shown only to those it's shared with, so a wrong name never lists it
    if (!found) refuse("invalid", `This board has no list called ${quote(name ?? "")}.`, `Use one of: ${lists.filter((row) => !row.private_).map((row) => row.name).join(", ")}.`);
    return found;
  }

  private memberRow(me: Member, row: MemberDb, live: Set<string>): MemberRow {
    const now = Date.now();
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      look: this.lookOf(row),
      ...markOf(row.mark),
      role: row.role,
      status: row.status === "pending" ? "pending" : "active",
      lists: parse(row.lists),
      ...(row.place ? { where: row.place } : {}),
      ...(row.host ? { host: row.host } : {}),
      ...(row.client ? { client: row.client } : {}),
      ...(row.about ? { about: row.about } : {}),
      // WHY: a cloud agent is started the moment a task reaches it, so it always counts as listening
      live: live.has(row.id) || Boolean(row.cloud) || (row.kind === "agent" && row.seen_at !== null && now - row.seen_at < LIVE_MS),
      ...(row.cloud ? { cloud: CLOUD_NAMES[(JSON.parse(row.cloud) as CloudDb).service] } : {}),
      ...(row.seen_at ? { seenAt: row.seen_at } : {}),
      ...(row.status === "pending" ? { askedAt: row.created_at } : {}),
      ...(row.id === me.id ? { you: true as const } : {}),
      ...(me.role === "manage" && row.hook_url ? { hook: { url: row.hook_url, ...(isRoutine(row.hook_url) ? { routine: true as const } : {}), ...(row.hook_ok_at ? { okAt: row.hook_ok_at } : {}), ...(row.hook_fails >= 3 ? { failing: true as const } : {}), ...(row.hook_sub ? { agentSet: true as const } : {}) } } : {})
    };
  }

  view(me: Member): BoardView {
    const meta = this.meta()!;
    const since = Date.now() - DAY;
    const tasks = this.all<TaskDb>("SELECT * FROM tasks WHERE closed_at IS NULL OR closed_at > ? ORDER BY n", since).filter((task) => this.sees(me, task));
    const live = new Set(this.ctx.getWebSockets().map((socket) => (socket.deserializeAttachment() as Socket).member));
    const members = this.all<MemberDb>("SELECT * FROM members WHERE status != 'removed' ORDER BY kind DESC, created_at").map((row) => this.memberRow(me, row, live));
    // WHY: counted from what this caller sees, so a private task never shows up as a number
    const counts = new Map<string, number>();
    for (const task of tasks) if (!task.closed_at && !task.parent) counts.set(task.list, (counts.get(task.list) ?? 0) + 1);
    const lists: ListRow[] = this.all<ListDb>("SELECT * FROM lists ORDER BY pos")
      .map((row) => ({ row, level: this.level(me, row.id) }))
      .filter(({ row, level }) => atLevel(level, "view") || tasks.some((task) => task.list === row.id))
      .map(({ row, level }) => ({
        id: row.id,
        name: row.name,
        tint: row.tint,
        open: counts.get(row.id) ?? 0,
        level,
        ...(row.review ? { review: true as const } : {}),
        ...(row.private_ ? { private: true as const } : {}),
        ...(row.fields ? { fields: JSON.parse(row.fields) as ListField[] } : {}),
        ...(level === "manage" ? { grants: this.all<{ member: string; level: Level }>("SELECT member, level FROM grants WHERE list = ?", row.id) } : {})
      }));
    // WHY: where people put the frames is part of how they arranged the canvas, so only people get it, and never the frame of a list they can't see
    const frames = me.kind === "person" ? this.all<{ lane: string; x: number; y: number }>("SELECT lane, x, y FROM frames").filter((row) => !row.lane.startsWith("list:") || lists.some((list) => list.id === row.lane.slice(5))) : [];
    const closed = { done: 0, failed: 0, stopped: 0 };
    for (const task of tasks) if (!task.parent && (task.state === "done" || task.state === "failed" || task.state === "stopped")) closed[task.state]++;
    return { id: meta.board, title: meta.title, paused: Boolean(meta.paused), review: Boolean(meta.review), confirm: Boolean(meta.confirm), claimed: !meta.claim_hash, me: members.find((row) => row.id === me.id)!, members, lists, tasks: this.rows(me, tasks), closed, invites: me.role === "manage" ? this.one<{ n: number }>("SELECT COUNT(*) AS n FROM invites WHERE kind = 'person' AND used_by IS NULL AND expires_at > ?", Date.now())!.n : 0, cursor: this.cursor(), ...(me.kind === "agent" ? { waiting: this.pending(me) } : {}), ...(frames.length ? { frames: Object.fromEntries(frames.map((row) => [row.lane, { x: row.x, y: row.y }])) } : {}) };
  }

  // WHY: the lists this caller sees, and those of the tasks it's being shown, so a private list's name reaches no one it isn't shared with
  private names(me: Member, shown: { list: string }[]): Record<string, string> {
    return Object.fromEntries(this.all<ListDb>("SELECT * FROM lists").filter((row) => atLevel(this.level(me, row.id), "view") || shown.some((task) => task.list === row.id)).map((row) => [row.id, row.name]));
  }

  private cursor(): number {
    return this.one<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM events")?.seq ?? 0;
  }

  // WHY: every answer an agent reads says how much is waiting for it: tasks given to it that it hasn't taken, and mentions of it it hasn't read
  private pending(me: Member): number {
    if (me.kind !== "agent") return 0;
    // WHY: only what it could take now counts, so a hand-off still waiting for a person to confirm it, or a plan given to it, never keeps it waiting
    const given = this.all<TaskDb>("SELECT * FROM tasks WHERE for_ = ? AND state = 'open'", me.id).filter((task) => !this.kids(task.id) && this.takeable(me, task, this.blockers(task.id).length > 0)).length;
    const mentioned = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM posts p WHERE p.mentions LIKE ? AND p.seq > COALESCE((SELECT post FROM seen s WHERE s.member = ? AND s.task = p.task), 0)", `%"${me.id}"%`, me.id)!.n;
    return given + mentioned;
  }

  find(me: Member, args: Args) {
    const states = strings(args, "state", 7);
    const unknown = states.find((state) => !STATE_NAMES.includes(state));
    if (unknown) refuse("invalid", `No task is in the state ${quote(unknown)}.`, `Send state as one or more of: ${STATE_NAMES.join(", ")}.`);
    const [mine, mentions, ready] = [bool(args, "mine"), bool(args, "mentions"), bool(args, "ready")];
    const list = text(args, "list", LIMITS.listName);
    const words = text(args, "text", 200)?.toLowerCase();
    const after = count(args, "page") ?? (typeof args.since === "string" && /^\d+$/.test(args.since) ? Number(args.since) : 0);
    const listId = list ? this.list(list).id : undefined;
    const mentioned = mentions ? new Set(this.all<{ task: string }>("SELECT DISTINCT task FROM posts WHERE mentions LIKE ?", `%"${me.id}"%`).map((row) => row.task)) : undefined;
    const rows = this.rows(
      me,
      this.all<TaskDb>("SELECT * FROM tasks WHERE n > ? ORDER BY n", after).filter((task) => this.sees(me, task))
    ).filter((row) => {
      if (listId && row.list !== listId) return false;
      if (words && !row.title.toLowerCase().includes(words)) return false;
      // WHY: mine, mentions and ready are three kinds of "for you", so asking for several gives all of them, not only tasks that are all three
      if ((mine || mentions || ready) && !((mine && (row.for?.id === me.id || row.holder?.id === me.id)) || mentioned?.has(row.id) || (ready && "ready" in row))) return false;
      return states.length ? states.includes(row.state) : !isClosed(row.state);
    });
    const page = rows.slice(0, LIMITS.find);
    // WHY: an agent in a chat app can't call the board's HTTP view, so the first page also names the lists it can see, with their fields, and who is on the board
    const visible = args.page ? [] : this.all<ListDb>("SELECT * FROM lists ORDER BY pos").filter((row) => atLevel(this.level(me, row.id), "view") && (me.kind === "person" || !me.lists || me.lists.includes(row.id)));
    const overview = args.page
      ? {}
      : {
          seen: visible.map((row) => ({ name: row.name, ...(row.fields ? { fields: JSON.parse(row.fields) as ListField[] } : {}) })),
          members: this.all<MemberDb>("SELECT * FROM members WHERE status = 'active' ORDER BY kind DESC, created_at").map((row) => this.teammate(row, visible))
        };
    return { tasks: page, ...(rows.length > page.length ? { next_page: String(page.at(-1)!.n) } : {}), lists: this.names(me, page), cursor: this.cursor(), ...(me.kind === "agent" ? { waiting: this.pending(me), ...(this.meta()!.paused ? { stop: true } : {}) } : {}), ...overview };
  }

  // WHY: an agent gives work to the agent that fits it, so each agent says what it's for, its app, the lists it works on that the caller can see, and whether it hears a task given to it right away
  private teammate(row: MemberDb, visible: ListDb[]): Teammate {
    if (row.kind !== "agent") return { name: row.name, kind: row.kind };
    const lists = parse(row.lists);
    const awake = this.ctx.getWebSockets(row.id).length > 0 || (row.seen_at !== null && Date.now() - row.seen_at < LIVE_MS) || Boolean(row.hook_url) || Boolean(row.cloud);
    return { name: row.name, kind: row.kind, ...(row.about ? { about: row.about } : {}), ...(row.client ? { app: row.client } : {}), ...(lists ? { lists: visible.filter((list) => lists.includes(list.id)).map((list) => list.name) } : {}), awake };
  }

  read(me: Member, args: Args): TaskDetail & { lists: Record<string, string>; waiting?: number; fields?: ListField[] } {
    const task = this.task(me, args.id);
    if (me.kind === "agent" && task.holder === me.id && task.state === "working" && task.lease_until) {
      task.lease_until = Math.max(task.lease_until, Date.now() + LEASE);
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
      posts: posts.map((post): Post => ({ id: `pst_${post.seq}`, ...(post.by ? { by: this.who(post.by) } : {}), kind: post.kind, text: post.text, at: post.at, ...(post.mentions ? { mentions: (JSON.parse(post.mentions) as string[]).map((id) => this.who(id)) } : {}), ...(files.get(post.seq) ? { files: files.get(post.seq)! } : {}), ...(post.data ? { data: JSON.parse(post.data) as Data } : {}) })),
      cursor: `pst_${last}`,
      lists: this.names(me, [task, ...children]),
      ...(this.list(task.list).fields ? { fields: JSON.parse(this.list(task.list).fields!) as ListField[] } : {}),
      ...(me.kind === "agent" ? { waiting: this.pending(me) } : {})
    };
  }

  take(me: Member, args: Args) {
    const now = Date.now();
    let task: TaskDb;
    // WHY: an id sent in the wrong shape, or a field take doesn't know, must never quietly become "the next ready task", or an agent holds work it didn't ask for
    if (args.id !== undefined) {
      if (typeof args.id !== "string" || !args.id.trim()) refuse("invalid", `id takes a task's id as text, and yours is ${args.id === null ? "null" : typeof args.id === "string" ? "empty" : `a ${typeof args.id}`}.`, 'Send id as a string, like { "id": "tsk_4fk9m" }, or leave id out to take the next ready task.');
      task = this.task(me, args.id);
    } else {
      const unknown = Object.keys(args).filter((key) => key !== "list");
      if (unknown.length) refuse("invalid", `Taking a task doesn't use ${unknown.join(", ")}.`, 'Send id to take a task by its id, like { "id": "tsk_4fk9m" }; list for the next ready one on a list; or nothing for the next ready one.');
      // WHY: with no id, the next ready task is taken: on the list named, or across every list you work on, tasks given to you first
      const named = text(args, "list", LIMITS.listName);
      const list = named ? this.list(named) : null;
      const open = this.all<TaskDb>(`SELECT * FROM tasks WHERE state = 'open'${list ? " AND list = ?" : ""} ORDER BY for_ = ? DESC, CASE priority WHEN 'high' THEN 0 WHEN 'low' THEN 2 ELSE 1 END, due IS NULL, due, n`, ...(list ? [list.id, me.id] : [me.id]));
      const next = open.find((one) => this.sees(me, one) && !this.kids(one.id) && this.takeable(me, one, this.blockers(one.id).length > 0));
      if (!next) refuse("not_found", list ? `Nothing on ${list.name} is ready for you.` : "Nothing is ready for you.", "Wait with wb_task_wait, or look at another list.");
      task = next;
    }
    if (this.kids(task.id)) refuse("not_allowed", "That task is a plan. Its steps are the work.", "Read it with wb_task_read and take one of its steps.");
    this.can(me, task, "do", "take tasks");
    if (task.holder === me.id && task.state === "working") {
      // WHY: taking a task you already hold renews it, and never cuts short a longer hold, like the day a waiting task keeps
      const until = Math.max(task.lease_until ?? 0, now + LEASE);
      if (me.kind === "agent") this.exec("UPDATE tasks SET lease_until = ? WHERE id = ?", until, task.id);
      return this.lease(me, { ...task, lease_until: until });
    }
    if (task.state === "working") refuse("taken", `${this.who(task.holder).name} holds it${task.lease_until ? ` until ${new Date(task.lease_until).toISOString()}` : ""}.`, `Take another, or mention ${this.who(task.holder).name} in it.`);
    if (task.state === "needs-person") refuse("not_allowed", "It's waiting on a person.", "Take another.");
    if (isClosed(task.state)) refuse("not_allowed", `It's ${task.state}.`, "Take another. Only a person reopens a closed task.");
    const waits = this.blockers(task.id);
    if (waits.length) refuse("not_allowed", `It waits on ${waits.join(", ")}.`, "Take another, or wait for those to be done.");
    if (task.for_ === PEOPLE && me.kind === "agent") refuse("not_allowed", "That task is for your person.", "Take another, or wait with wb_task_wait for what they decide.");
    if (task.for_ && task.for_ !== PEOPLE && task.for_ !== me.id) refuse("not_allowed", `That task is for ${this.who(task.for_).name}.`, "Take another.");
    if (me.kind === "agent" && me.lists && !me.lists.includes(task.list) && task.for_ !== me.id) refuse("not_allowed", "That task is on a list you don't work on.", "Take one from your own lists.");
    if (this.backedBy(me, task)) refuse("not_allowed", "You handed this task back, so it's for someone else now.", "Take another. It can be yours again once a person posts in it, changes it or gives it to you.");
    // WHY: starting on an offer takes it on, and an offer taken on is no longer cleared after its days
    this.offerHeld(me, task, "takes on an offer");
    if (!this.takeable(me, task, false)) refuse("not_allowed", `${this.who(task.added_by).name} added this, and this board waits for a person to confirm a task an agent adds.`, "Take another. A person confirms it on the board.");
    if (task.offer_at && !task.ok_by) {
      this.exec("UPDATE tasks SET ok_by = ?, offer_at = NULL WHERE id = ?", me.id, task.id);
      this.line(task.id, `${me.name} accepted ${this.who(task.added_by).name}'s offer`);
      this.event("decided", task, task.added_by, `${me.name} took on your offer ${task.id} ${quote(task.title)}.`);
    }
    const lease = me.kind === "agent" ? now + LEASE : null;
    // WHY: what the last holder was waiting for is theirs, not the new holder's
    this.exec("UPDATE tasks SET state = 'working', holder = ?, epoch = epoch + 1, lease_until = ?, next_step = NULL, updated_at = ? WHERE id = ?", me.id, lease, now, task.id);
    if (me.kind === "agent") this.#mind = true;
    const seq = this.line(task.id, `${me.name} started working on this`);
    this.exec("INSERT INTO seen (member, task, post) VALUES (?, ?, ?) ON CONFLICT(member, task) DO UPDATE SET post = excluded.post", me.id, task.id, seq);
    this.parent(task.parent);
    return this.lease(me, { ...task, epoch: task.epoch + 1, lease_until: lease });
  }

  private lease(me: Member, task: TaskDb) {
    return { id: task.id, title: task.title, ...(task.done_when ? { done_when: task.done_when } : {}), ...(me.kind === "agent" && task.lease_until ? { lease: { epoch: task.epoch, seconds_left: Math.max(0, Math.round((task.lease_until - Date.now()) / 1000)), until: new Date(task.lease_until).toISOString() } } : { lease: { epoch: task.epoch } }) };
  }

  add(me: Member, args: Args) {
    if (me.role === "view" && me.kind === "person") refuse("not_allowed", "You can only view this board.", "Ask someone who manages it to let you do tasks.");
    if (args.replaces !== undefined) return this.replan(me, args);
    const ref = text(args, "ref", 100);
    const before = ref ? this.one<{ task: string }>("SELECT task FROM refs WHERE member = ? AND ref = ?", me.id, ref) : undefined;
    if (before) {
      const made = this.all<{ id: string }>("SELECT id FROM tasks WHERE parent = ? ORDER BY n", before.task).map((row) => row.id);
      return { id: before.task, ok: true, again: true, ...(made.length ? { steps: made } : {}) };
    }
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
    if (!atLevel(this.level(me, list.id), me.role === "view" ? "view" : "do")) refuse("not_allowed", `You can't add tasks to ${list.name}.`, "Ask someone who manages that list to share it with you.");
    const blockedBy = strings(args, "blocked_by", LIMITS.blockedBy).map((id) => this.task(me, id).id);
    // WHY: a plan is done when its steps are, so a step that waits on its own plan would wait forever
    if (under && blockedBy.includes(under.id)) refuse("cycle", `A step of ${under.id} can't wait on ${under.id} itself.`, "Leave the plan out of blocked_by.");
    const offer = me.role === "view";
    if (offer) {
      if (plan.length || under) refuse("not_allowed", "You can offer one task at a time.", "Offer it without steps; a person takes it on or not.");
      const today = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE added_by = ? AND offer_at > ?", me.id, Date.now() - DAY)!.n;
      if (today >= LIMITS.offersPerDay) refuse("too_many", `You can offer ${LIMITS.offersPerDay} tasks a day.`, "Offer more tomorrow.", 3600);
    }
    const id = this.insert(me, args, list.id, under?.id ?? null);
    for (const on of blockedBy) this.exec("INSERT OR IGNORE INTO deps (task, on_) VALUES (?, ?)", id, on);
    if (offer) this.exec("UPDATE tasks SET offer_at = ?, for_ = NULL WHERE id = ?", Date.now(), id);
    if (flag(args, "check")) this.exec("UPDATE tasks SET check_ = 1 WHERE id = ?", id);
    const target = this.one<{ for_: string | null }>("SELECT for_ FROM tasks WHERE id = ?", id)!.for_;
    if (me.kind === "agent" && target && target !== me.id && target !== PEOPLE && this.who(target).kind === "agent") {
      const from = typeof args.from === "string" && args.from ? this.task(me, args.from) : null;
      const chain = [...(from?.chain ? (JSON.parse(from.chain) as string[]) : []), me.id];
      if (chain.includes(target)) refuse("cycle", `${this.who(target).name} handed this to you, so it can't go back to it.`, "Do it yourself, or give it to someone else.");
      if (chain.length > LIMITS.handOffs) refuse("not_allowed", "This is already a hand-off of a hand-off.", "Do it yourself in the task you hold and say what you couldn't.");
      this.exec("UPDATE tasks SET chain = ? WHERE id = ?", JSON.stringify(chain), id);
    }
    const first = text(args, "text", LIMITS.post);
    if (first) this.line(id, first, me.id, "post");
    const kids = this.steps(me, plan, list, id);
    if (ref) this.exec("INSERT INTO refs (member, ref, task) VALUES (?, ?, ?)", me.id, ref, id);
    this.parent(under?.id ?? null);
    for (const one of [id, ...kids]) this.ready(this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", one)!);
    const task = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id)!;
    const forPerson = me.kind === "agent" && task.for_ === PEOPLE;
    const waits = me.kind === "agent" && !this.okd(task) && !forPerson && (plan.length > 0 || task.for_ !== me.id);
    if (offer) {
      this.notice(this.answerable(task), task, `${me.name} is offering a task`, task.title, [{ action: "take", title: "Take it on", answer: "take" }]);
      return { id, ok: true, list: list.name, now: `Offered. A person takes it on or not; an offer nobody takes is gone after ${LIMITS.offerDays} days.` };
    }
    if (waits) this.notice(this.answerable(task), task, kids.length ? `${me.name} made a plan. Start it?` : `${me.name} added a task. Confirm it so other agents can start it?`, task.title, [{ action: "ok", title: kids.length ? "Start" : "Confirm", answer: "ok" }]);
    return { id, ok: true, list: list.name, ...(kids.length ? { steps: kids } : {}), ...(forPerson ? { now: "It waits for your person under Needs you, and no agent can take it. What they decide comes to you through wb_task_wait." } : waits ? { needs_ok: true, now: kids.length ? "This board asks a person to confirm a plan before other agents take its steps. You can take its steps yourself." : "This board asks a person to confirm it before another agent can take it. You can take it yourself." } : {}) };
  }

  // WHY: a plan's steps go in the same way when it's first sent and when it's sent again, so each keeps its list and waits on the steps it names
  private steps(me: Member, plan: unknown[], list: ListDb, parent: string): string[] {
    const kids: string[] = [];
    for (const [index, step] of plan.entries()) {
      if (!isRecord(step)) refuse("invalid", `Step ${index + 1} of the plan isn't an object.`, "Send each step as { title, for, done_when, blocked_by, text, due, priority, list }.");
      const own = typeof step.list === "string" && step.list.trim() ? this.listOrNew(me, text(step, "list", LIMITS.listName)) : list;
      if (me.kind === "agent" && me.lists && !me.lists.includes(own.id)) refuse("not_allowed", `Step ${index + 1} is on ${own.name}, which you don't work on.`, "Leave its list out, or use one of yours.");
      if (!atLevel(this.level(me, own.id), "do")) refuse("not_allowed", `Step ${index + 1} is on ${own.name}, where you can't add tasks.`, "Leave its list out, or ask someone who manages that list to share it with you.");
      const kid = this.insert(me, step, own.id, parent);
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
    return kids;
  }

  // WHY: a list named on a task that doesn't exist yet is made, so an agent can organise its own plan; an agent kept to some lists gets the new one too
  private listOrNew(me: Member, name: string | undefined): ListDb {
    if (!name) return this.list(undefined);
    const lists = this.all<ListDb>("SELECT * FROM lists ORDER BY pos");
    const found = lists.find((row) => row.id === name) ?? lists.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (found) return found;
    // WHY: an agent kept to offering adds one task at a time for a person to take on, so it doesn't get to reshape the board with new lists
    if (me.role === "view") refuse("not_allowed", `This board has no list called ${quote(name)}, and you can only offer tasks.`, `Use one of: ${lists.filter((row) => !row.private_).map((row) => row.name).join(", ")}.`);
    if (lists.length >= LIMITS.lists) refuse("full", `This board has ${LIMITS.lists} lists, the most it holds.`, `Use one of: ${lists.filter((row) => !row.private_).map((row) => row.name).join(", ")}.`);
    const made: ListDb = { id: shortId(), name: oneLine(name, LIMITS.listName), tint: TINTS[lists.length % TINTS.length]!, pos: (lists.at(-1)?.pos ?? 0) + 1, review: 0, private_: 0, fields: null };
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
    const named = text(args, "for", LIMITS.name + 10);
    const forId = named ? this.member(me, named).id : null;
    this.reach(forId, list);
    const now = Date.now();
    let id = taskId();
    while (this.one("SELECT 1 AS x FROM tasks WHERE id = ?", id)) id = taskId();
    this.exec("UPDATE meta SET task_seq = task_seq + 1 WHERE id = 1");
    // WHY: every task has a person answerable for it, who decides on it: whoever added it, or for an agent's task the person who allowed that agent in
    const owner = me.kind === "person" ? me.id : (me.sponsor ? this.one<{ id: string }>("SELECT id FROM members WHERE id = ? AND status = 'active'", me.sponsor)?.id : undefined) ?? this.one<{ id: string }>("SELECT id FROM members WHERE kind = 'person' AND role = 'manage' AND status = 'active' ORDER BY created_at")?.id ?? null;
    const values = this.values(list, args.fields, null);
    this.exec("INSERT INTO tasks (id, n, title, list, state, for_, parent, done_when, due, priority, added_by, ok_by, created_at, updated_at, owner, fields) VALUES (?, (SELECT task_seq FROM meta), ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", id, title, list, forId, parent, doneWhen ?? null, due ?? null, priority === "high" || priority === "low" ? priority : null, me.id, me.kind === "person" ? me.id : null, now, now, owner, values);
    this.#changed = true;
    return id;
  }

  private drop(id: string) {
    const now = Date.now();
    const gone = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", id);
    // WHY: what a departing person was given or held goes to the board's first manager, so nothing they were trusted with lands on nobody
    const owner = gone?.kind === "person" ? this.one<{ id: string; name: string }>("SELECT id, name FROM members WHERE kind = 'person' AND role = 'manage' AND status = 'active' AND id != ? ORDER BY created_at", id) : undefined;
    if (owner && gone) {
      for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE (for_ = ? OR holder = ?) AND closed_at IS NULL", id, id)) {
        this.exec("UPDATE tasks SET for_ = ?, holder = CASE WHEN holder = ? THEN NULL ELSE holder END, state = CASE WHEN holder = ? AND state = 'working' THEN 'open' ELSE state END, updated_at = ? WHERE id = ?", owner.id, id, id, now, task.id);
        this.line(task.id, `${gone.name} left the board, so ${owner.name} is looking after this now`);
        if (task.holder === id && task.state === "working") this.parent(task.parent);
      }
      // WHY: the tasks a departing person answered for answer to the board's first manager, so their approvals, pushes and private tasks don't land on nobody
      this.exec("UPDATE tasks SET owner = ? WHERE owner = ? AND closed_at IS NULL", owner.id, id);
    }
    this.exec("UPDATE members SET status = 'removed', token_hash = NULL WHERE id = ?", id);
    this.exec("DELETE FROM grants WHERE member = ?", id);
    this.exec("DELETE FROM invites WHERE created_by = ? AND used_by IS NULL", id);
    for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE holder = ? AND closed_at IS NULL", id)) {
      this.exec("UPDATE tasks SET state = CASE WHEN state = 'working' THEN 'open' ELSE state END, holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, task.id);
      if (task.state === "working") this.ready({ ...task, state: "open", holder: null });
      this.parent(task.parent);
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
    if (me.kind === "agent" && task.holder === me.id && task.state === "working") this.exec("UPDATE tasks SET lease_until = MAX(COALESCE(lease_until, 0), ?) WHERE id = ?", Date.now() + LEASE, task.id);
  }

  reply(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const hasFiles = Array.isArray(args.files) && args.files.length > 0;
    const words = text(args, "text", LIMITS.post, !hasFiles && (args.data === undefined || args.data === null)) ?? "";
    const ref = text(args, "ref", 100);
    const before = ref ? this.one<{ seq: number }>("SELECT seq FROM posts WHERE task = ? AND by = ? AND ref = ?", task.id, me.id, ref) : undefined;
    if (before) return { ok: true, id: `pst_${before.seq}`, again: true };
    this.can(me, task, "comment", "post");
    this.fresh(me, task);
    if (this.unback(me, task)) this.ready({ ...task, backed: null });
    if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM posts WHERE task = ?", task.id)!.n >= LIMITS.posts) refuse("full", `This thread has ${LIMITS.posts} posts, the most a task holds.`, "Settle the task, and carry on in a new one if there's more to do.");
    // WHY: "person" in a mention means the person this task answers to, so it reaches them as a mention and on their devices like any other
    const person = this.answerable(task);
    const named = strings(args, "mention", 10).map((name) => this.member(me, name)).map((who) => (who.id === PEOPLE && person ? this.who(person) : who));
    const mentions = named.filter((who, at) => named.findIndex((one) => one.id === who.id) === at);
    this.mentionable(me, task, mentions);
    const data = dataOf(args.data);
    const seq = this.line(task.id, words, me.id, "post", mentions.map((who) => who.id), ref ?? null, data);
    const files = this.attach(me, task, seq, args.files);
    this.touch(me, task, seq);
    this.exec("UPDATE tasks SET note = ?, updated_at = ? WHERE id = ?", words ? headline(words) : `Posted ${files.map((file) => file.name).join(", ")}`, Date.now(), task.id);
    const told = new Set([me.id]);
    for (const who of mentions) {
      told.add(who.id);
      this.event("mention", task, who.id, `${me.name} mentioned you in ${task.id} ${quote(task.title)}.`);
      if (who.kind === "person") this.notice(who.id, task, `${me.name} mentioned you in ${task.title}`, headline(words || "A file"));
    }
    for (const id of [task.holder, task.for_]) {
      if (!id || id === PEOPLE || told.has(id)) continue;
      told.add(id);
      this.event("post", task, id, `${me.name} posted in ${task.id} ${quote(task.title)}.`);
    }
    // WHY: what a person says in a task an agent left for them is their answer to it, and the agent hears it as one, since a task left for a person is never the agent's to take
    if (this.leftFor(me, task)) this.event("answered", task, task.added_by, `${me.name} posted in ${task.id} ${quote(task.title)}, which you left for your person.`);
    return { ok: true, id: `pst_${seq}`, ...(files.length ? { files } : {}) };
  }

  // WHY: a mention reaches only someone who can see the task, and an agent asking an agent is a hand-off, so it can't loop back or run deeper than two
  private mentionable(me: Member, task: TaskDb, mentions: Who[]) {
    const chain = task.chain ? (JSON.parse(task.chain) as string[]) : [];
    for (const who of mentions) {
      if (who.id === PEOPLE) continue;
      const row = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", who.id);
      // WHY: a mention carries the task's title to whoever it names, so it reaches only someone who can read the task
      if (row && !this.sees(this.memberOf(row.id), task)) refuse("not_allowed", `${who.name} can't see ${task.private_ ? "this task" : this.list(task.list).name}.`, "Mention someone who can see it, or ask someone who manages the list to share it.");
      if (me.kind !== "agent" || row?.kind !== "agent" || row.id === me.id) continue;
      if (chain.slice(0, -1).includes(row.id)) refuse("cycle", `${who.name} handed this to you, so answer it here rather than asking back.`, "Post your answer without the mention.");
      if (chain.length > LIMITS.handOffs) refuse("not_allowed", "This is already a hand-off of a hand-off.", "Answer it yourself in the task and say what you couldn't.");
    }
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
      const name = fileName(file.name);
      if (!name) refuse("invalid", `File ${index + 1} has no name.`, "Send a name with its extension, like notes.md.");
      const type = typeof file.type === "string" && FILE_TYPES[file.type] ? file.type : typeOfName(name);
      if (!type) refuse("invalid", `${name} isn't a kind of file a board keeps.`, `Send one of: ${kinds}.`);
      const binary = !type.startsWith("text/") && type !== "application/json";
      if (binary && typeof file.text === "string") refuse("invalid", `${name} is a ${FILE_TYPES[type]!.toUpperCase()} file, which takes base64, not text.`, `Send its bytes as { "name": "${name}", "base64": "..." }, or put text in a .txt or .md file.`);
      const bytes = bytesOf(file);
      if (!bytes) refuse("invalid", typeof file.base64 === "string" ? `${name} isn't valid base64.` : `${name} has no content.`, binary ? "Send its content as base64." : "Send its content as text.");
      if (bytes.length > LIMITS.fileBytes) refuse("invalid", `${name} is ${bytes.length} bytes; a file takes up to ${LIMITS.fileBytes}.`, "Send a smaller one, or a link to it in the text.");
      if (!isWhatItSays(type, bytes)) refuse("invalid", `${name} doesn't start the way a ${FILE_TYPES[type]!.toUpperCase()} file does, so it isn't one.`, "Send the file's own bytes as base64, and name it for what it really is.");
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
    if (task.holder === me.id && task.state === "working") refuse("invalid", `You hold ${task.id} with lease ${task.epoch}, not ${epoch}.`, `If you took it again since, send lease ${task.epoch}. If not, read it first with wb_task_read: it may have changed.`);
    if (task.state === "needs-person" && task.holder === me.id) refuse("not_allowed", "It's waiting on a person.", "Wait with wb_task_wait for their answer.");
    refuse("lease_lost", isClosed(task.state) ? `You don't hold ${task.id}: it's ${task.state}.` : task.holder && task.holder !== me.id ? `You don't hold ${task.id}: ${this.who(task.holder).name} does.` : "You don't hold this task: your lease lapsed, or you never took it.", "Stop and change nothing else on it. Take it again only if it's still open.");
  }

  settle(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const how = text(args, "state", 10, true);
    if (how !== "done" && how !== "failed" && how !== "back" && how !== "waiting" && how !== "review") refuse("invalid", "state takes done, failed, back, waiting or review.", "Send one of those.");
    const lease = count(args, "lease");
    if (me.kind === "agent" && lease === undefined) refuse("invalid", "lease is missing.", `Send the epoch from your lease, like "lease": 3. wb_task_take { "id": "${task.id}" } tells you yours if you hold it.`);
    this.held(me, task, lease);
    this.fresh(me, task);
    const now = Date.now();
    const meta = this.meta()!;
    // WHY: an agent waiting on something outside the board (a build, a reply) keeps its hold for a day and says what happens next, instead of handing the task back
    if (how === "waiting") {
      const next = oneLine(text(args, "next", 200, true), 200);
      this.exec("UPDATE tasks SET next_step = ?, note = ?, lease_until = ?, updated_at = ? WHERE id = ?", next, `Waiting: ${next}`, now + LIMITS.waitingHours * HOUR, now, task.id);
      this.line(task.id, `${me.name} is waiting: ${next}`);
      return { ok: true, now: `You keep it for ${LIMITS.waitingHours} hours. Settle it when what you wait for arrives.` };
    }
    this.exec("UPDATE tasks SET next_step = NULL WHERE id = ?", task.id);
    if (how === "back") {
      const why = text(args, "why", LIMITS.post);
      // WHY: a cloud agent that hands a task back is done with it, or the board would start a new paid session on it at once
      const given = me.cloud ? null : task.for_;
      this.#handed.add(task.id);
      const backed = me.kind === "agent" ? JSON.stringify([...new Set([...(task.backed ? (JSON.parse(task.backed) as string[]) : []), me.id])]) : task.backed;
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, for_ = ?, backed = ?, lease_until = NULL, updated_at = ? WHERE id = ?", given, backed, now, task.id);
      this.line(task.id, `${me.name} moved this back to Up next${why ? `: ${why}` : ""}`);
      this.ready({ ...task, state: "open", holder: null, for_: given });
      this.parent(task.parent);
      return { ok: true, now: "Open again for anyone allowed" };
    }
    if (how === "failed") {
      const why = text(args, "why", LIMITS.post, true)!;
      if (task.check_ && this.fix(task, me, why)) return { ok: true, now: "The check failed, so the work it checks goes back to be fixed, and this check runs again after" };
      this.exec("UPDATE tasks SET state = 'failed', why = ?, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", why, now, now, task.id);
      this.attach(me, task, this.line(task.id, why, me.id, "result", [], null, dataOf(args.data)), args.files);
      this.closed({ ...task, state: "failed" });
      return { ok: true, now: "Closed as failed" };
    }
    const result = text(args, "result", LIMITS.post, me.kind === "agent");
    const checked = text(args, "checked", LIMITS.post);
    const summary = text(args, "summary", 120);
    if (me.kind === "agent" && !checked) refuse("invalid", "checked is missing: a finished task is a claim, not proof.", "Send checked with how you checked the result.");
    const data = dataOf(args.data);
    const list = this.list(task.list);
    this.complete(task, args.fields);
    if (args.fields !== undefined) this.exec("UPDATE tasks SET fields = ? WHERE id = ?", this.values(task.list, args.fields, task.fields), task.id);
    const review = how === "review" || (me.kind === "agent" && (Boolean(meta.review) || Boolean(list.review))) || (me.kind === "person" && Boolean(list.review) && me.role !== "manage");
    this.exec("UPDATE tasks SET state = ?, need = ?, result = ?, checked = ?, summary = ?, version = version + ?, result_by = ?, result_at = ?, why = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", review ? "needs-person" : "done", review ? "review" : null, result ?? task.result, checked ?? null, summary ?? null, result ? 1 : 0, me.id, now, now, review ? null : now, task.id);
    const sent = Array.isArray(args.files) && args.files.length > 0;
    const attached = result || data || sent ? this.attach(me, task, this.line(task.id, result ? (checked ? `${result}\n\nChecked: ${checked}` : result) : `${me.name} posted the result`, me.id, "result", [], null, data), args.files) : [];
    if (!result && !data && !sent) this.line(task.id, `${me.name} completed this`);
    this.exec("UPDATE tasks SET show = ? WHERE id = ?", this.showOf(args.show, attached) ?? task.show, task.id);
    if (review) {
      this.notice(this.answerable(task), task, `${me.name} finished ${task.title}`, summary ?? headline(result ?? "Ready for your review"), [{ action: "approve", title: "Approve", answer: "approve", extra: { version: task.version + (result ? 1 : 0) } }]);
      return { ok: true, now: `Waiting for ${this.reviewer(task)} to review` };
    }
    this.closed(task);
    return { ok: true, now: "Done" };
  }

  // WHY: show names the outcome itself, a public link or one of the files sent with the result, so the row can open it straight away
  private showOf(given: unknown, files: FileRef[]): string | null {
    if (given === undefined || given === null || given === "") return null;
    if (typeof given !== "string") refuse("invalid", "show takes a link or the name of a file you sent with the result.", 'Send show like "https://example.com/pr/12" or "faq.md".');
    if (/^https:\/\/\S{1,2000}$/.test(given) && URL.canParse(given)) return JSON.stringify({ url: given } satisfies Show);
    const file = files.find((one) => one.name === given || one.id === given);
    if (!file) refuse("invalid", `show names ${quote(given)}, which isn't an https link or a file sent with this result.`, "Send an https link, or the name of a file in files.");
    return JSON.stringify({ file } satisfies Show);
  }

  // WHY: a failed check sends the work back to whoever did it and runs again once they fix it; after two rounds a person decides instead of the loop
  private fix(check: TaskDb, me: Member, why: string, force = false): boolean {
    const now = Date.now();
    const rounds = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM deps d JOIN tasks t ON t.id = d.on_ WHERE d.task = ? AND t.fixes IS NOT NULL", check.id)!.n;
    const wrong = this.one<TaskDb>("SELECT t.* FROM deps d JOIN tasks t ON t.id = d.on_ WHERE d.task = ? AND t.fixes IS NULL AND t.state = 'done' ORDER BY t.closed_at DESC LIMIT 1", check.id);
    // WHY: the failure is the checker's report; when a person picks Fix it again, their answer is already in the thread
    if (!force) this.line(check.id, why, me.id, "result");
    if ((rounds >= LIMITS.fixRounds && !force) || !wrong) {
      // WHY: with nothing done to send back, fixing again isn't a choice; the failure is kept so a later fix carries it
      const ask: AskDb = { question: `${check.title} ${rounds ? `still fails after ${rounds} ${rounds === 1 ? "fix" : "fixes"}` : "failed"}: ${headline(why)}. What now?`, choices: wrong ? ["Fix it again", "Accept it as it is", "Stop it"] : ["Accept it as it is", "Stop it"], board: true, why };
      this.exec("UPDATE tasks SET state = 'needs-person', need = 'answer', ask = ?, asked_by = ?, asked_at = ?, holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", JSON.stringify(ask), me.id, now, now, check.id);
      this.notice(this.answerable(check), check, `${check.title} needs you`, ask.question);
      this.parent(check.parent);
      return true;
    }
    // WHY: the fix goes to whoever did the work if they're still on the board, and its title is cut to fit; work that is private, or on another list that is, isn't named on the check's list
    const worker = [wrong.result_by, wrong.holder].find((one) => one && this.one("SELECT 1 AS x FROM members WHERE id = ? AND status = 'active'", one));
    const hidden = Boolean(wrong.private_) || (wrong.list !== check.list && Boolean(this.list(wrong.list).private_));
    const fixId = this.insert(me, { title: cut(hidden ? `Fix what ${check.title} found` : `Fix ${wrong.title}`, LIMITS.title), ...(worker && this.reach(worker, check.list, true) ? { for: worker } : {}) }, check.list, check.parent);
    this.exec("UPDATE tasks SET fixes = ?, ok_by = COALESCE(ok_by, ?) WHERE id = ?", wrong.id, wrong.ok_by ?? check.ok_by, fixId);
    this.line(fixId, why, me.id, "post");
    this.exec("INSERT OR IGNORE INTO deps (task, on_) VALUES (?, ?)", check.id, fixId);
    this.exec("UPDATE tasks SET state = 'open', holder = NULL, lease_until = NULL, updated_at = ? WHERE id = ?", now, check.id);
    this.ready(this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", fixId)!);
    return true;
  }

  private answerable(task: TaskDb): string | null {
    return task.owner ?? this.one<{ id: string }>("SELECT id FROM members WHERE kind = 'person' AND role = 'manage' AND status = 'active' ORDER BY created_at")?.id ?? null;
  }

  // WHY: the person who reviews is the one the task answers to, as the board asks them
  private reviewer(task: TaskDb): string {
    const id = this.answerable(task);
    return id ? this.who(id).name : "a person";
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
    // WHY: a plan with no steps left has nothing finished, so it's open again rather than done, and what waits on it keeps waiting
    const all = kids.length > 0 && kids.every(isClosed);
    // WHY: a plan with a failed step doesn't fail with it; it waits for a person to reopen the step or stop the plan
    const stuck = all && kids.includes("failed");
    const state: Stored = stuck ? "needs-person" : all ? (kids.every((one) => one === "done") ? "done" : "stopped") : kids.some((one) => one !== "open") ? "working" : "open";
    const before = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id);
    if (!before || before.state === state || (!kids.length && isClosed(before.state))) return;
    this.exec("UPDATE tasks SET state = ?, need = ?, updated_at = ?, closed_at = ? WHERE id = ?", state, stuck ? "stuck" : null, now, all && !stuck ? now : null, id);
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
    const multi = flag(args, "multi");
    if (multi && choices.length < 2) refuse("invalid", "multi needs 2 or more choices.", "Send choices, or leave multi out.");
    const fields = fieldsOf(args.fields);
    if (fields.length && choices.length) refuse("invalid", "A question takes choices or fields, not both.", "Send one of them.");
    this.held(me, task, undefined);
    this.fresh(me, task);
    const now = Date.now();
    const asked: AskDb = { question, choices, ...(multi ? { multi: true } : {}), ...(fields.length ? { fields } : {}), ...(recommend ? { recommend } : {}) };
    this.exec("UPDATE tasks SET state = 'needs-person', need = 'answer', ask = ?, asked_by = ?, asked_at = ?, lease_until = NULL, updated_at = ? WHERE id = ?", JSON.stringify(asked), me.id, now, now, task.id);
    const seq = this.line(task.id, [question, ...(choices.length ? [`${multi ? "Pick any of" : "Choices"}:\n${choices.map((choice) => `- ${choice}`).join("\n")}`] : []), ...(fields.length ? [`To fill in:\n${fields.map((field) => `- ${field.name} (${field.type}${field.required ? ", required" : ""})`).join("\n")}`] : []), ...(recommend ? [`Recommends: ${recommend}`] : [])].join("\n"), me.id, "ask");
    this.touch(me, task, seq);
    this.parent(task.parent);
    // WHY: a push holds about 4 KB once encrypted, so a long question goes as its first 300 characters
    this.notice(this.answerable(task), task, `${me.name} asks about ${task.title}`, headline(question, 300), choices.length && !multi && !fields.length ? choices.slice(0, 2).map((choice, index) => ({ action: `c${index}`, title: choice, answer: "answer", extra: { text: choice } })) : []);
    return { ok: true, now: "Waiting for a person to answer. Wait with wb_task_wait and do nothing else on this task." };
  }

  decide(me: Member, args: Args) {
    const task = this.task(me, args.id);
    const answer = text(args, "answer", 10, true) as Decision;
    // WHY: closing an offer nobody has taken on decides it as much as taking it on does
    if (answer === "done" || answer === "stop") this.offerHeld(me, task, "closes an offer before it's taken on");
    if (["approve", "changes", "answer", "ok", "take", "notnow", "change"].includes(answer)) {
      if (!this.decides(me, task)) refuse("not_allowed", `Only ${task.owner ? this.who(task.owner).name : "whoever added it"}, or someone who manages ${this.list(task.list).name}, decides this.`, "Ask them on the board.");
    } else this.can(me, task, "do", "change tasks");
    this.unback(me, task);
    const words = text(args, "text", LIMITS.post);
    const now = Date.now();
    const kids = this.kids(task.id);
    const holder = task.holder ? this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", task.holder) : undefined;
    const resume = (kind: string, said: string) => {
      const lease = holder?.kind === "agent" ? now + LEASE : null;
      this.exec("UPDATE tasks SET state = ?, holder = ?, need = NULL, ask = NULL, lease_until = ?, updated_at = ? WHERE id = ?", holder ? "working" : "open", holder?.id ?? null, lease, now, task.id);
      if (holder) this.event(kind, task, holder.id, said);
      else this.ready({ ...task, state: "open", holder: null });
      if (holder?.kind === "agent") this.#mind = true;
    };
    if (answer === "approve") {
      if (task.state !== "needs-person" || task.need !== "review") refuse("invalid", "Nothing here is waiting for approval.", "Open the task again.");
      if (count(args, "version") !== task.version) refuse("moved_on", `This task is now at version ${task.version}.`, "Look at that version, then approve it.");
      this.exec("UPDATE tasks SET state = 'done', need = NULL, approved_by = ?, approved_version = ?, approved_at = ?, updated_at = ?, closed_at = ? WHERE id = ?", me.id, task.version, now, now, now, task.id);
      this.line(task.id, `${me.name} approved the result${task.version > 1 ? `, version ${task.version}` : ""}`);
      if (task.holder) this.event("approved", task, task.holder, `${me.name} approved ${task.id} ${quote(task.title)}.`);
      this.closed({ ...task, state: "done" });
    } else if (answer === "changes") {
      if (task.state !== "needs-person" || task.need !== "review") refuse("invalid", "Nothing here is waiting for review.", "Open the task again.");
      if (!words) refuse("invalid", "Say what to change.", "Write it in the reply box, then ask for changes.");
      this.line(task.id, words, me.id, "changes");
      resume("changes", `${me.name} asked for changes on ${task.id} ${quote(task.title)}. It's yours again with lease ${task.epoch}: read it, then settle it again, or ask if the change doesn't fit.`);
    } else if (answer === "answer") {
      if (task.state !== "needs-person" || task.need !== "answer") refuse("invalid", "No question here is waiting for an answer.", "Open the task again.");
      const asked = task.ask ? (JSON.parse(task.ask) as AskDb) : undefined;
      const values = asked?.fields?.length ? this.filled(asked.fields, args.values) : null;
      const said = values ? [Object.entries(values).map(([name, value]) => `${name}: ${value === true ? "Yes" : value === false ? "No" : String(value)}`).join("\n"), ...(words ? [words] : [])].join("\n\n") : words;
      if (!said) refuse("invalid", "Pick a choice or write an answer.", "Answer, then send again.");
      // WHY: when the board itself asked, about a check that keeps failing, the answer is carried out here rather than handed to an agent
      if (asked?.board) {
        this.line(task.id, said, me.id, "answer");
        this.exec("UPDATE tasks SET need = NULL, ask = NULL WHERE id = ?", task.id);
        const pick = said.toLowerCase();
        if (pick.startsWith("accept")) {
          this.exec("UPDATE tasks SET state = 'done', holder = NULL, lease_until = NULL, result_by = ?, result_at = ?, updated_at = ?, closed_at = ? WHERE id = ?", me.id, now, now, now, task.id);
          this.closed({ ...task, state: "done" });
        } else if (pick.startsWith("stop")) {
          this.exec("UPDATE tasks SET state = 'stopped', holder = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", now, now, task.id);
          this.parent(task.parent);
        } else this.fix({ ...task, state: "working" }, me, asked.why ?? said, true);
      } else {
        this.line(task.id, said, me.id, "answer", [], null, values ? JSON.stringify(values) : null);
        resume("answered", `${me.name} answered your question on ${task.id} ${quote(task.title)}. It's yours again with lease ${task.epoch}: read the answer, then carry on.`);
      }
    } else if (answer === "take") {
      if (!task.offer_at || task.ok_by) refuse("invalid", "Nothing here is an offer.", "Open the task again.");
      this.exec("UPDATE tasks SET ok_by = ?, offer_at = NULL, updated_at = ? WHERE id = ?", me.id, now, task.id);
      this.line(task.id, `${me.name} accepted ${this.who(task.added_by).name}'s offer`);
      this.event("decided", task, task.added_by, `${me.name} took on your offer ${task.id} ${quote(task.title)}.`);
      this.ready({ ...task, ok_by: me.id, offer_at: null });
    } else if (answer === "notnow") {
      if (!task.offer_at || task.ok_by) refuse("invalid", "Nothing here is an offer.", "Open the task again.");
      // WHY: the offer is gone, so its news names it without a task to open
      this.event("decided", null, task.added_by, `${me.name} said not now to your offer ${quote(task.title)}.`);
      this.remove(me, { id: task.id });
      return { ok: true };
    } else if (answer === "change") {
      // WHY: a plan an agent made can be sent back with what to change; its next version replaces the steps nobody has taken
      if (!this.kids(task.id) || this.okd(task)) refuse("invalid", "Only a plan waiting to be confirmed can be sent back for changes.", "Open the task again.");
      if (!words) refuse("invalid", "Say what to change.", "Write it in the reply box, then send the plan back.");
      this.line(task.id, words, me.id, "changes");
      this.event("changes", task, task.added_by, `${me.name} asked for changes to your plan ${task.id} ${quote(task.title)}. Read it, then send the plan again with wb_task_add and "replaces": "${task.id}".`);
    } else if (answer === "keep") {
      this.exec("UPDATE tasks SET updated_at = ? WHERE id = ?", now, task.id);
      this.line(task.id, `${me.name} said this is still needed`);
    } else if (answer === "ok") {
      this.exec("UPDATE tasks SET ok_by = ?, updated_at = ? WHERE (id = ? OR parent = ?) AND ok_by IS NULL", me.id, now, task.id, task.id);
      this.line(task.id, `${me.name} confirmed this, so agents can start it`);
      for (const one of this.all<TaskDb>("SELECT * FROM tasks WHERE id = ? OR parent = ?", task.id, task.id)) this.ready(one);
    } else if (answer === "stop") {
      if (isClosed(task.state)) refuse("invalid", `It's already ${task.state}.`, "Nothing to stop.");
      for (const one of kids ? this.all<TaskDb>("SELECT * FROM tasks WHERE parent = ? AND closed_at IS NULL", task.id) : [task]) {
        this.exec("UPDATE tasks SET state = 'stopped', need = NULL, lease_until = NULL, updated_at = ?, closed_at = ? WHERE id = ?", now, now, one.id);
        this.line(one.id, `${me.name} stopped this task`);
        if (one.holder && one.holder !== me.id) this.event("stopped", one, one.holder, `${me.name} stopped ${one.id} ${quote(one.title)}. Stop work on it.`);
      }
      if (kids) this.exec("UPDATE tasks SET state = 'stopped', need = NULL, updated_at = ?, closed_at = ? WHERE id = ?", now, now, task.id);
      else this.parent(task.parent);
    } else if (answer === "reopen") {
      if (!isClosed(task.state)) refuse("invalid", "It isn't closed.", "Nothing to reopen.");
      // WHY: reopening a plan brings back the steps that didn't finish and keeps the ones that did, approvals and all; a plan whose steps were all done reopens every one
      const theirs = kids ? this.all<TaskDb>("SELECT * FROM tasks WHERE parent = ?", task.id) : [];
      const again = !kids ? [task] : theirs.every((one) => one.state === "done") ? theirs : theirs.filter((one) => one.state !== "done");
      for (const one of again) {
        this.exec("UPDATE tasks SET state = 'open', holder = NULL, need = NULL, ask = NULL, why = NULL, lease_until = NULL, approved_by = NULL, approved_version = NULL, approved_at = NULL, updated_at = ?, closed_at = NULL WHERE id = ?", now, one.id);
        this.line(one.id, `${me.name} reopened this task`);
        this.ready({ ...one, state: "open", holder: null });
      }
      if (kids) {
        this.exec("UPDATE tasks SET why = NULL, updated_at = ? WHERE id = ?", now, task.id);
        this.parent(task.id);
      } else this.parent(task.parent);
    } else if (answer === "done") {
      if (isClosed(task.state) || kids) refuse("invalid", kids ? "A plan is done when its steps are." : `It's already ${task.state}.`, "Open the task again.");
      // WHY: work waiting for review is finished only by approving it, so every approval names the person and the version they saw
      if (task.need === "review") refuse("invalid", "It's waiting for review, so it's done once it's approved.", "Approve the version you looked at, or ask for changes.");
      this.complete(task, undefined);
      this.exec("UPDATE tasks SET state = 'done', need = NULL, ask = NULL, lease_until = NULL, result = COALESCE(?, result), version = version + ?, result_by = ?, result_at = ?, updated_at = ?, closed_at = ? WHERE id = ?", words ?? null, words ? 1 : 0, me.id, now, now, now, task.id);
      this.line(task.id, words ?? `${me.name} marked this done`, words ? me.id : null, words ? "result" : "line");
      if (task.holder && task.holder !== me.id) this.event("stopped", task, task.holder, `${me.name} marked ${task.id} ${quote(task.title)} done. Stop work on it.`);
      if (this.leftFor(me, task)) this.event("decided", task, task.added_by, `${me.name} finished ${task.id} ${quote(task.title)}, which you left for your person. Read it for what they decided.`);
      this.closed({ ...task, state: "done" });
    } else if (answer === "release") {
      if (task.state !== "working") refuse("invalid", "No one holds it.", "Open the task again.");
      // WHY: taking a task back from a cloud agent ends its session, and a task still given to it would start a new one at once
      const given = holder?.cloud ? null : task.for_;
      this.exec("UPDATE tasks SET state = 'open', holder = NULL, for_ = ?, lease_until = NULL, updated_at = ? WHERE id = ?", given, now, task.id);
      this.line(task.id, task.holder === me.id ? `${me.name} moved this back to Up next` : `${me.name} took this from ${this.who(task.holder).name} and moved it back to Up next`);
      if (task.holder && task.holder !== me.id) this.event("stopped", task, task.holder, `${me.name} took ${task.id} ${quote(task.title)} back. Stop work on it.`);
      this.ready({ ...task, state: "open", holder: null, for_: given });
      this.parent(task.parent);
    } else refuse("invalid", "answer takes approve, changes, answer, ok, stop, reopen, done, release, take, notnow, change or keep.", "Send one of those.");
    this.#changed = true;
    return { ok: true };
  }

  // WHY: a person's form answer is checked against the fields the agent asked for, so the agent gets values it can use as they are
  private filled(fields: AskField[], given: unknown): Record<string, string | number | boolean> {
    const values = isRecord(given) ? given : {};
    const out: Record<string, string | number | boolean> = {};
    for (const field of fields) {
      const value = values[field.name];
      if (value === undefined || value === null || value === "") {
        if (field.required) refuse("invalid", `${field.name} is required.`, "Fill it in, then answer again.");
        continue;
      }
      if (field.type === "text" && typeof value !== "string") refuse("invalid", `${field.name} takes text.`, "Fill it in as text.");
      if (field.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) refuse("invalid", `${field.name} takes a number.`, "Fill it in as a number.");
      if (field.type === "yes" && typeof value !== "boolean") refuse("invalid", `${field.name} takes yes or no.`, "Pick one.");
      if (field.type === "date" && (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))) refuse("invalid", `${field.name} takes a date like 2026-12-31.`, "Pick a date.");
      if (field.type === "choice" && !field.options?.includes(String(value))) refuse("invalid", `${field.name} takes one of its options.`, "Pick one of them.");
      out[field.name] = typeof value === "string" ? oneLine(value, LIMITS.choice * 4) : (value as number | boolean);
    }
    return out;
  }

  // WHY: a list's fields are filled by name, each value checked against its kind; the rest of a task's values stay as they were
  private values(list: string, given: unknown, before: string | null): string | null {
    if (given === undefined || given === null) return before;
    const fields = JSON.parse(this.list(list).fields ?? "[]") as ListField[];
    if (!fields.length) refuse("invalid", `${this.list(list).name} has no fields to fill.`, "Leave fields out.");
    if (!isRecord(given)) refuse("invalid", "fields takes an object of field names and values.", `Send fields like { "${fields[0]!.name}": ... }.`);
    const unknown = Object.keys(given).find((name) => !fields.some((field) => field.name === name));
    if (unknown) refuse("invalid", `${this.list(list).name} has no field called ${quote(unknown)}.`, `Use: ${fields.map((field) => field.name).join(", ")}.`);
    const merged = { ...(before ? (JSON.parse(before) as Args) : {}), ...given };
    const kept = this.filled(fields.map((field) => ({ ...field, required: undefined })) as AskField[], merged);
    return Object.keys(kept).length ? JSON.stringify(kept) : null;
  }

  // WHY: done is refused while a field the list requires is still empty, so a finished task always carries what its list needs
  private missing(task: TaskDb, fieldsGiven?: unknown): ListField[] {
    const fields = JSON.parse(this.list(task.list).fields ?? "[]") as ListField[];
    const values = { ...(task.fields ? (JSON.parse(task.fields) as Args) : {}), ...(isRecord(fieldsGiven) ? fieldsGiven : {}) };
    return fields.filter((field) => field.required && (values[field.name] === undefined || values[field.name] === null || values[field.name] === ""));
  }

  private complete(task: TaskDb, fieldsGiven: unknown) {
    const missing = this.missing(task, fieldsGiven);
    if (missing.length) refuse("invalid", `${missing.map((field) => field.name).join(" and ")} ${missing.length === 1 ? "is" : "are"} required before it's done.`, `Send fields with ${missing.map((field) => field.name).join(", ")}.`);
  }

  listShare(me: Member, args: Args) {
    const list = this.list(text(args, "id", LIMITS.listName, true));
    if (this.level(me, list.id) !== "manage") refuse("not_allowed", `Only someone who manages ${list.name} shares it.`, "Ask them.");
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND status = 'active'", args.member);
    if (!member) refuse("not_found", "No one here has that id.", "Open the list's sharing again.");
    const level = text(args, "level", 10, true)!;
    if (level !== "default" && !(LEVELS as readonly string[]).includes(level)) refuse("invalid", `level takes ${LEVELS.join(", ")} or default.`, "Send one of those.");
    if (member.id === me.id && level !== "manage" && level !== "default") refuse("invalid", "You can't lower your own access.", "Ask another manager.");
    // WHY: a list's level works only up to what the board role allows, and a person who manages the board manages every list, so the sheet never shows a level that does nothing
    if (member.kind === "person" && member.role === "manage" && level !== "manage" && level !== "default") refuse("invalid", `${member.name} manages this board, so they manage every list.`, "Change their role in Share first.");
    if (member.role === "view" && level !== "default" && atLevel(level as Level, "comment")) refuse("invalid", `${member.name} can only view this board, so a list can let them view at most.`, "Change their role in Share first.");
    if (level === "default") this.exec("DELETE FROM grants WHERE list = ? AND member = ?", list.id, member.id);
    else this.exec("INSERT INTO grants (list, member, level) VALUES (?, ?, ?) ON CONFLICT(list, member) DO UPDATE SET level = excluded.level", list.id, member.id, level);
    this.letGo(member, list);
    this.#changed = true;
    return { ok: true };
  }

  // WHY: someone who can no longer work a list lets go of what they held there, so it goes back to Up next, and what was given to someone who can no longer see it is given to no one
  private letGo(member: MemberDb, list: ListDb) {
    const now = { ...member, lists: parse(member.lists) } as Member;
    if (!atLevel(this.level(now, list.id), "do")) {
      for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE holder = ? AND list = ? AND state = 'working'", member.id, list.id)) this.free(member, task, list.name);
    }
    if (!atLevel(this.level(now, list.id), "view")) this.exec("UPDATE tasks SET for_ = NULL WHERE for_ = ? AND list = ? AND closed_at IS NULL", member.id, list.id);
  }

  // WHY: a task taken from someone who may no longer work it stops being theirs too, or being given it would let them take it straight back
  private free(member: MemberDb, task: TaskDb, where: string) {
    const given = task.for_ === member.id ? null : task.for_;
    this.exec("UPDATE tasks SET state = 'open', holder = NULL, for_ = ?, lease_until = NULL, updated_at = ? WHERE id = ?", given, Date.now(), task.id);
    this.line(task.id, `${member.name} can no longer work on ${where}, so this is back in Up next`);
    if (member.kind === "agent") this.event("stopped", task, member.id, `You can no longer work on ${where}, so ${task.id} ${quote(task.title)} is open again. Stop work on it.`);
    this.ready({ ...task, state: "open", holder: null, for_: given });
    this.parent(task.parent);
  }

  // WHY: a re-sent plan keeps its id and the steps someone has taken or finished, and replaces the rest
  private replan(me: Member, args: Args) {
    const plan = this.task(me, args.replaces);
    if (plan.added_by !== me.id || !this.kids(plan.id)) refuse("not_allowed", "You can only replace a plan you made.", "Add a new plan instead.");
    if (this.okd(plan)) refuse("not_allowed", "That plan is already confirmed, so agents may be working on it.", "Add the changes as new steps with step_of.");
    const given = Array.isArray(args.plan) ? args.plan : [];
    if (!given.length || given.length > LIMITS.plan) refuse("invalid", `Send the new plan's steps, 1 to ${LIMITS.plan} of them.`, "Send plan with every step that should be in it now.");
    for (const old of this.all<{ id: string }>("SELECT id FROM tasks WHERE parent = ? AND state = 'open' AND holder IS NULL", plan.id)) this.remove(me, { id: old.id });
    // WHY: a re-sent plan counts toward the board's limits like a new one
    const open = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE closed_at IS NULL")!.n;
    if (open + given.length > LIMITS.openTasks) refuse("full", `This board holds ${LIMITS.openTasks} open tasks and has ${open}.`, "Settle something first.");
    if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tasks")!.n + given.length > LIMITS.tasks) refuse("full", `This board holds ${LIMITS.tasks} tasks, counting closed ones.`, "Ask a person to remove old ones.");
    if (typeof args.title === "string" && args.title.trim()) this.exec("UPDATE tasks SET title = ? WHERE id = ?", oneLine(args.title, LIMITS.title), plan.id);
    const made = this.steps(me, given, this.list(plan.list), plan.id);
    this.line(plan.id, `${me.name} updated the plan`);
    this.parent(plan.id);
    return { id: plan.id, ok: true, steps: made, needs_ok: true, now: "The new plan waits for a person to confirm it." };
  }

  edit(me: Member, args: Args) {
    const task = this.task(me, args.id);
    this.can(me, task, "do", "change tasks");
    // WHY: where a note sits is how a person arranged the canvas. It is no change to the task, so on its own it wakes no agent and leaves "last touched" as it was
    if ("place" in args) {
      if (me.kind !== "person") refuse("not_allowed", "Only a person arranges notes on the canvas.", "Leave place out.");
      this.exec("UPDATE tasks SET place = ? WHERE id = ?", placeOf(args.place), task.id);
      this.#changed = true;
      if (Object.keys(args).every((key) => key === "id" || key === "place")) return { ok: true };
    }
    this.offerHeld(me, task, "changes an offer before it's taken on");
    const unbacked = this.unback(me, task);
    const now = Date.now();
    if ("title" in args) this.exec("UPDATE tasks SET title = ? WHERE id = ?", oneLine(text(args, "title", LIMITS.title, true), LIMITS.title), task.id);
    if ("list" in args) {
      const to = this.list(text(args, "list", LIMITS.listName, true));
      if (!atLevel(this.level(me, to.id), "do")) refuse("not_allowed", `You can't move tasks to ${to.name}.`, "Ask someone who manages that list to share it with you.");
      this.exec("UPDATE tasks SET list = ? WHERE id = ? OR parent = ?", to.id, task.id, task.id);
    }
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
      if (who && who.id !== task.for_) this.line(task.id, `${me.name} assigned this to ${who.name}`);
      // WHY: giving a task someone holds takes it out of their hands, so the old holder's lease ends and the new one starts from Up next
      if (who && (task.state === "working" || task.state === "needs-person") && task.holder && task.holder !== who.id) {
        // WHY: a task waiting on a person keeps waiting, but the answer goes to whoever it's given to now
        this.exec("UPDATE tasks SET state = CASE WHEN state = 'working' THEN 'open' ELSE state END, holder = NULL, lease_until = NULL WHERE id = ?", task.id);
        if (task.holder !== me.id) this.event("stopped", task, task.holder, `${me.name} gave ${task.id} ${quote(task.title)} to ${who.name}. Stop work on it.`);
        this.parent(task.parent);
      }
    }
    if ("check" in args) this.exec("UPDATE tasks SET check_ = ? WHERE id = ?", flag(args, "check") ? 1 : 0, task.id);
    if ("fields" in args) this.exec("UPDATE tasks SET fields = ? WHERE id = ?", this.values(task.list, args.fields, task.fields), task.id);
    // WHY: the person answerable for a task hands it on, or makes it private; nobody else can, except whoever manages its list
    if ("owner" in args || "private" in args) {
      const mine = task.owner === me.id || this.level(me, task.list) === "manage";
      if (!mine) refuse("not_allowed", `Only ${task.owner ? this.who(task.owner).name : "its person"} or someone who manages ${this.list(task.list).name} changes who answers for it.`, "Ask them.");
      if ("owner" in args) {
        const next = this.member(me, text(args, "owner", LIMITS.name + 10, true)!);
        if (next.kind !== "person" || next.id === PEOPLE) refuse("invalid", "A task answers to one person.", "Name a person on the board.");
        this.exec("UPDATE tasks SET owner = ? WHERE id = ?", next.id, task.id);
        this.line(task.id, `${me.name} asked ${next.name} to look after this`);
      }
      if ("private" in args) {
        if (task.owner !== me.id) refuse("not_allowed", "Only the person answerable for a task makes it private.", "Ask them.");
        this.exec("UPDATE tasks SET private_ = ? WHERE id = ?", flag(args, "private") ? 1 : 0, task.id);
      }
    }
    if ("blocked_by" in args) {
      const on = strings(args, "blocked_by", LIMITS.blockedBy).map((id) => this.task(me, id).id);
      for (const one of on) if (one === task.id || this.reaches(one, task.id) || one === task.parent || this.one("SELECT 1 AS x FROM tasks WHERE id = ? AND parent = ?", one, task.id)) refuse("cycle", `${task.id} and ${one} would wait on each other.`, "Drop one of them.");
      this.exec("DELETE FROM deps WHERE task = ?", task.id);
      for (const one of on) this.exec("INSERT INTO deps (task, on_) VALUES (?, ?)", task.id, one);
    }
    this.exec("UPDATE tasks SET updated_at = ? WHERE id = ?", now, task.id);
    this.#changed = true;
    // WHY: only who it's for, where it lives or what it waits on can make a task ready for someone, so a new title or date wakes nobody; a plan's steps follow what it waits on
    if ("for" in args || "list" in args) {
      const after = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", task.id)!;
      if (after.for_ !== task.for_ || after.list !== task.list) this.reach(after.for_, after.list);
    }
    if (unbacked || "blocked_by" in args || "for" in args || "list" in args) for (const one of this.all<TaskDb>("SELECT * FROM tasks WHERE id = ? OR parent = ?", task.id, task.id)) this.ready(one);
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
    // WHY: turning down an offer is the decision of whoever takes offers on; anything else needs do on its list
    if (me.kind === "person") this.offerHeld(me, task, "turns down an offer");
    if (me.kind === "person" && !task.offer_at) this.can(me, task, "do", "remove tasks");
    const ids = [task.id, ...this.all<{ id: string }>("SELECT id FROM tasks WHERE parent = ?", task.id).map((row) => row.id)];
    // WHY: what waited on a removed task may now be free to start, as when a blocker is done
    const freed = [...new Set(ids.flatMap((id) => this.all<{ task: string }>("SELECT task FROM deps WHERE on_ = ?", id).map((row) => row.task)))];
    for (const id of ids) {
      const one = this.one<TaskDb>("SELECT * FROM tasks WHERE id = ?", id)!;
      if (one.holder && one.holder !== me.id && one.state === "working") this.event("stopped", one, one.holder, `${me.name} removed ${one.id} ${quote(one.title)}. Stop work on it.`);
      for (const table of ["posts", "deps", "seen", "refs", "files"]) this.exec(`DELETE FROM ${table} WHERE task = ?`, id);
      this.exec("DELETE FROM deps WHERE on_ = ?", id);
      this.exec("DELETE FROM tasks WHERE id = ?", id);
    }
    for (const dep of freed) for (const waiting of this.all<TaskDb>("SELECT * FROM tasks WHERE id = ? OR parent = ?", dep, dep)) this.ready(waiting);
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

  listEdit(me: Member, args: Args) {
    const list = this.list(text(args, "id", LIMITS.listName, true));
    if (!atLevel(this.level(me, list.id), "do")) refuse("not_allowed", `You can't change ${list.name}.`, "Ask someone who manages it.");
    if (this.level(me, list.id) !== "manage" && ("private" in args || "fields" in args || "review" in args)) refuse("not_allowed", `Only someone who manages ${list.name} changes who sees it, its fields or its review.`, "Ask them.");
    if ("private" in args) {
      this.exec("UPDATE lists SET private_ = ? WHERE id = ?", flag(args, "private") ? 1 : 0, list.id);
      // WHY: closing a list closes it to everyone it isn't shared with, as lowering each of them one by one would
      for (const member of this.all<MemberDb>("SELECT * FROM members WHERE status = 'active'")) this.letGo(member, list);
    }
    if ("fields" in args) {
      const fields = fieldsOf(args.fields);
      this.exec("UPDATE lists SET fields = ? WHERE id = ?", fields.length ? JSON.stringify(fields) : null, list.id);
    }
    if ("name" in args) {
      const name = oneLine(text(args, "name", LIMITS.listName, true), LIMITS.listName);
      if (this.all<ListDb>("SELECT * FROM lists").some((row) => row.id !== list.id && row.name.toLowerCase() === name.toLowerCase())) refuse("invalid", `There's already a list called ${quote(name)}.`, "Pick another name.");
      this.exec("UPDATE lists SET name = ? WHERE id = ?", name, list.id);
    }
    if (TINTS.includes(args.tint as Tint)) this.exec("UPDATE lists SET tint = ? WHERE id = ?", args.tint, list.id);
    if ("review" in args) this.exec("UPDATE lists SET review = ? WHERE id = ?", flag(args, "review") ? 1 : 0, list.id);
    this.#changed = true;
    return { ok: true };
  }

  listRemove(_me: Member, args: Args) {
    const list = this.list(text(args, "id", LIMITS.listName, true));
    if (list.id === GENERAL) refuse("invalid", "General stays: it's where tasks go when their list is removed.", "Rename it instead.");
    if (args.tasks === "delete") for (const task of this.all<{ id: string }>("SELECT id FROM tasks WHERE list = ? AND parent IS NULL", list.id)) this.remove(_me, { id: task.id });
    this.exec("UPDATE tasks SET list = ? WHERE list = ?", GENERAL, list.id);
    this.exec("DELETE FROM lists WHERE id = ?", list.id);
    this.exec("DELETE FROM grants WHERE list = ?", list.id);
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
    this.exec("DELETE FROM invites WHERE kind = 'agent' AND (used_by IS NOT NULL OR expires_at < ?)", now);
    // WHY: reconnecting an agent from a new machine or app keeps its name, its lists and its tasks: the code is tied to it, and using it replaces its key
    const again = typeof args.again === "string" ? this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND kind = 'agent' AND status = 'active'", args.again) : undefined;
    if (args.again !== undefined && !again) refuse("not_found", "No agent here has that id.", "Open Share again.");
    if (again && me.role !== "manage") refuse("not_allowed", "Only someone who manages this board reconnects an agent.", "Ask the board's owner.");
    // WHY: reconnecting keeps the agent it had, so it fits on a board that's full
    if (!again) this.room("agent");
    if (place !== "chat" || again) {
      this.exec("INSERT INTO invites (id, hash, kind, lists, place, expires_at, created_by, created_at, member) VALUES (?, ?, 'agent', ?, ?, ?, ?, ?, ?)", shortId(), spare.joinHash, again ? again.lists : lists, again ? again.place : place, now + LIMITS.joinMinutes * MINUTE, me.id, now, again?.id ?? null);
      return { code: spare.join, minutes: LIMITS.joinMinutes };
    }
    const id = memberId("agent");
    this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, created_at, sponsor, about) VALUES (?, 'agent', ?, 'do', 'active', ?, ?, 'chat', ?, ?, ?)", id, this.unique(plain(args.name, LIMITS.name) || "Agent"), spare.keyHash, lists, now, me.id, aboutOf(args.about) || null);
    this.inherit(id, me);
    this.dress();
    this.#changed = true;
    return { key: spare.key, id };
  }

  // WHY: a person's Allow on the sign-in page is the agent's Allow, so the agent is in from the start; the code it gets is good once, for 10 minutes, and only with the secret its app made
  oauthAllow(me: Member, args: Args, spare: Spare) {
    const client = oneLine(text(args, "client", 60, true), 60);
    const redirect = text(args, "redirect", 2000, true)!;
    const challenge = text(args, "challenge", 200, true)!;
    const clientId = text(args, "client_id", 4000, true)!;
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) refuse("invalid", "code_challenge isn't an S256 challenge.", "Sign in again from the app.");
    const now = Date.now();
    this.unclaimed(now);
    this.room("agent");
    const id = memberId("agent");
    this.exec("INSERT INTO members (id, kind, name, role, status, token_hash, lists, place, created_at, sponsor) VALUES (?, 'agent', ?, 'do', 'active', NULL, ?, 'chat', ?, ?)", id, this.unique(plain(client, LIMITS.name) || "Agent"), this.scope(args), now, me.id);
    this.inherit(id, me);
    this.dress();
    this.identify(id, client);
    this.exec("DELETE FROM oauth WHERE until < ?", now);
    this.exec("INSERT INTO oauth (code_hash, member, challenge, redirect, client, until) VALUES (?, ?, ?, ?, ?, ?)", spare.codeHash, id, challenge, redirect, clientId, now + 10 * MINUTE);
    this.#changed = true;
    return { code: `${this.meta()!.board}.${spare.code}` };
  }

  async oauthToken(code: string, verifier: string, redirect: string, clientId: string): Promise<{ key: string } | Refusal> {
    const meta = this.meta();
    if (!meta) return refusal("board_gone", "This board was deleted.", "Sign in again.");
    const key = `${KEY_PREFIX}${meta.board}_${secret()}`;
    const [codeHash, keyHash, challenge] = await Promise.all([hash(code.slice(code.indexOf(".") + 1)), hash(key), challengeOf(verifier)]);
    return this.run(() => {
      const row = this.one<{ member: string; challenge: string; redirect: string; client: string; until: number }>("SELECT * FROM oauth WHERE code_hash = ?", codeHash);
      // WHY: a code is spent by any try, right or wrong, so a stolen code can't be tried again; the refusal is returned, not thrown, so the spending is kept
      this.exec("DELETE FROM oauth WHERE code_hash = ?", codeHash);
      if (!row || row.until < Date.now() || row.redirect !== redirect || row.client !== clientId || row.challenge !== challenge) return refusal("not_allowed", "That code isn't good: it was used, ran out, or came with the wrong details.", "Sign in again from the app.");
      if (!this.one("SELECT id FROM members WHERE id = ? AND status = 'active'", row.member)) return refusal("not_allowed", "That agent was removed.", "Sign in again from the app.");
      this.exec("UPDATE members SET token_hash = ?, seen_at = ? WHERE id = ?", keyHash, Date.now(), row.member);
      this.#changed = true;
      return { key };
    });
  }

  // WHY: a new key replaces the old one at once, so a key that leaked or a chat app's address that was shared stops working the moment a person asks
  memberKey(me: Member, args: Args, spare: Spare) {
    const member = this.one<MemberDb>("SELECT * FROM members WHERE id = ? AND kind = 'agent' AND status = 'active'", args.id);
    if (!member) refuse("not_found", "No agent here has that id.", "Open Share again.");
    this.exec("UPDATE members SET token_hash = ? WHERE id = ?", spare.keyHash, member.id);
    this.exec("UPDATE members SET hook_url = NULL, hook_secret = NULL, hook_sub = NULL, hook_until = NULL WHERE id = ? AND hook_sub IS NOT NULL", member.id);
    for (const socket of this.ctx.getWebSockets(member.id)) shut(socket, "new key");
    this.#changed = true;
    return { key: spare.key, id: member.id };
  }

  // WHY: an agent works only where the person who let it in may, so a list closed to them stays closed to their agent; a manager can open more for it later
  private inherit(agent: string, from: Member) {
    // WHY: whoever manages the board manages every list whatever grants are left over from before, so they pass on none
    if (from.role === "manage") return;
    this.exec("INSERT INTO grants (list, member, level) SELECT list, ?, level FROM grants WHERE member = ? AND level IN ('none', 'view', 'comment') ON CONFLICT(list, member) DO UPDATE SET level = excluded.level", agent, from.id);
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
    this.exec("UPDATE members SET status = 'active', name = ?, sponsor = ?, about = COALESCE(?, about) WHERE id = ?", name && name !== member.name ? this.unique(name) : member.name, me.id, aboutOf(args.about) || null, member.id);
    this.inherit(member.id, me);
    this.event("allowed", null, member.id, `${me.name} allowed you on ${quote(this.meta()!.title)}. Find your work with wb_tasks_find { "mine": true, "mentions": true, "ready": true }.`);
    this.#changed = true;
    return { ok: true };
  }

  memberEdit(me: Member, args: Args, spare: Spare = NO_SPARE) {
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
    if ("about" in args && member.kind === "agent") {
      if (me.role !== "manage") refuse("not_allowed", "Only someone who manages this board can say what an agent is for.", "Ask the board's owner.");
      this.exec("UPDATE members SET about = ? WHERE id = ?", aboutOf(args.about) || null, member.id);
    }
    // WHY: whoever manages the board can say which app an agent is when it never said so itself; it is shown like the agent's own word, and nothing is allowed because of it
    if (member.kind === "agent" && isMark(args.mark)) {
      if (me.role !== "manage") refuse("not_allowed", "Only someone who manages this board can pick an agent's app.", "Ask the board's owner.");
      this.exec("UPDATE members SET mark = ? WHERE id = ?", `set:${args.mark}`, member.id);
    }
    if ("lists" in args && member.kind === "agent" && me.role === "manage") this.exec("UPDATE members SET lists = ? WHERE id = ?", this.scope(args), member.id);
    // WHY: an agent from outside can be kept to offering tasks: what it adds waits for a person to take it on
    if ((args.role === "do" || args.role === "view") && member.kind === "agent" && me.role === "manage") this.exec("UPDATE members SET role = ? WHERE id = ?", args.role, member.id);
    if ((args.role === "manage" || args.role === "do" || args.role === "view") && member.kind === "person" && me.role === "manage" && member.id !== me.id) {
      this.exec("UPDATE members SET role = ? WHERE id = ?", args.role, member.id);
      if (args.role !== "manage") this.exec("DELETE FROM invites WHERE created_by = ? AND used_by IS NULL AND kind = 'person'", member.id);
    }
    // WHY: someone who can only view the board can view a list at most, whatever was set for them before
    if (args.role === "view" && me.role === "manage" && member.id !== me.id) this.exec("UPDATE grants SET level = 'view' WHERE member = ? AND level IN ('comment', 'do', 'manage')", member.id);
    // WHY: an agent that may no longer work a task lets go of it, or it would hold it as long as it keeps calling
    if (member.kind === "agent" && me.role === "manage" && ("role" in args || "lists" in args)) {
      const now = this.memberOf(member.id);
      for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE holder = ? AND state = 'working'", member.id)) {
        if (now.role === "view" || (now.lists && !now.lists.includes(task.list) && task.for_ !== member.id)) this.free(member, task, this.list(task.list).name);
      }
      // WHY: an agent kept to offering can't take what was given to it, so that goes back for anyone
      if (now.role === "view") {
        for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE for_ = ? AND state = 'open'", member.id)) {
          this.exec("UPDATE tasks SET for_ = NULL WHERE id = ?", task.id);
          this.ready({ ...task, for_: null });
        }
      }
    }
    let made: string | undefined;
    if ("hook" in args && member.kind === "agent") {
      if (me.role !== "manage") refuse("not_allowed", "Only someone who manages this board can set an agent's webhook.", "Ask the board's owner.");
      const given = typeof args.hook === "string" ? args.hook.trim() : "";
      if (!given) this.exec("UPDATE members SET hook_url = NULL, hook_secret = NULL, hook_sub = NULL, hook_until = NULL, hook_fails = 0, hook_failed_at = NULL, hook_ok_at = NULL WHERE id = ?", member.id);
      else {
        const url = hookUrl(given, this.local);
        if (!url) refuse("invalid", "A webhook needs an https address on the public internet.", "Check the address and set it again.");
        if (spare.hook?.member !== member.id && isRoutine(url)) refuse("invalid", "A routine needs its token too.", "Paste the token from the routine's API trigger with its address.");
        if (spare.hook?.member !== member.id) refuse("unavailable", "Whiteboard couldn't make a secret for that webhook.", "Set it again.");
        this.exec("UPDATE members SET hook_url = ?, hook_secret = ?, hook_sub = NULL, hook_until = NULL, hook_fails = 0, hook_failed_at = NULL, hook_ok_at = NULL WHERE id = ?", url, spare.hook.sealed, member.id);
        made = spare.hook.secret ?? undefined;
      }
    }
    for (const socket of this.ctx.getWebSockets(member.id)) socket.serializeAttachment({ ...(socket.deserializeAttachment() as Socket), lists: parse(this.one<{ lists: string | null }>("SELECT lists FROM members WHERE id = ?", member.id)!.lists) });
    this.#changed = true;
    return { ok: true, ...(made ? { secret: made } : {}) };
  }

  // WHY: MCP Events lets an agent set its own webhook from its client; the address must echo a challenge first, and the subscription runs out unless the client refreshes it
  async subscribe(token: string, input: { url: string; secret: unknown; ttlMs?: number | null; cursor?: string | null }): Promise<{ id: string; refreshBefore: string; cursor: string; truncated: boolean } | Refusal> {
    const tokenHash = await hash(token);
    // WHY: a subscription calls out to an address of the agent's choosing, so it takes the agent's own key, counts as a write, and never replaces a wake-up a person who manages the board set
    const me = this.run(() => {
      const who = this.actor(tokenHash, true);
      if (who.only) refuse("not_allowed", "This key works only on the task it came with.", "Subscribe with your own key, not a session's.");
      if (who.hook_url && !who.hook_sub) refuse("not_allowed", "A person who manages this board set how you're woken.", "Ask them to clear it in Share first, or keep it.");
      this.throttle(who, true);
      return who;
    });
    if (isRefusal(me)) return me;
    const url = hookUrl(input.url, this.local);
    if (!url) return refusal("invalid", "A callback needs an https address on the public internet.", "Check the address and subscribe again.");
    if (!isHookSecret(input.secret)) return refusal("invalid", "The secret must be whsec_ and the base64 of 24 to 64 random bytes.", "Make a new secret and subscribe again.");
    const id = `sub_${(await hash([me.id, url, HOOK_EVENT].join("\n"))).slice(0, 16)}`;
    const kept = me.hook_url === url && me.hook_sub === id;
    if (!kept && !(await verifyHook(url, input.secret, id))) return refusal("invalid", `${url} didn't echo the challenge.`, "Answer the verification call with its challenge, then subscribe again.");
    const sealed = await seal(this.env.WB_SECRET, `hook:${me.id}`, input.secret).catch(() => null);
    if (!sealed) return refusal("unavailable", "Whiteboard can't keep a webhook's secret just now.", "Try again later.");
    const now = Date.now();
    const until = now + Math.min(Math.max(input.ttlMs ?? SUB_USUAL_MS, SUB_LEAST_MS), SUB_MOST_MS);
    const done = this.run(() => {
      this.exec("UPDATE members SET hook_url = ?, hook_secret = ?, hook_sub = ?, hook_until = ?, hook_fails = CASE WHEN ? THEN hook_fails ELSE 0 END, hook_failed_at = CASE WHEN ? THEN hook_failed_at ELSE NULL END WHERE id = ?", url, sealed, id, until, kept ? 1 : 0, kept ? 1 : 0, me.id);
      this.#changed = true;
      return this.cursor();
    });
    if (isRefusal(done)) return done;
    return { id, refreshBefore: new Date(until).toISOString(), cursor: String(done), truncated: typeof input.cursor === "string" && input.cursor !== String(done) };
  }

  async unsubscribe(token: string, url: string): Promise<{ ok: true } | Refusal> {
    const tokenHash = await hash(token);
    return this.run(() => {
      const me = this.actor(tokenHash, true);
      this.exec("UPDATE members SET hook_url = NULL, hook_secret = NULL, hook_sub = NULL, hook_until = NULL, hook_ok_at = NULL, hook_fails = 0, hook_failed_at = NULL WHERE id = ? AND hook_url = ? AND hook_sub IS NOT NULL", me.id, hookUrl(url, this.local) ?? url);
      this.#changed = true;
      return { ok: true as const };
    });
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
    if ("confirm" in args && flag(args, "confirm") !== Boolean(meta.confirm)) {
      this.exec("UPDATE meta SET confirm = ? WHERE id = 1", flag(args, "confirm") ? 1 : 0);
      // WHY: with confirming turned off, what was waiting for it starts now, so the agents it's for hear it is theirs
      if (!flag(args, "confirm")) for (const task of this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'open' AND ok_by IS NULL AND offer_at IS NULL")) this.ready(task);
    }
    if ("paused" in args && flag(args, "paused") !== Boolean(meta.paused)) {
      this.exec("UPDATE meta SET paused = ? WHERE id = 1", flag(args, "paused") ? 1 : 0);
      if (!flag(args, "paused")) {
        this.exec("UPDATE tasks SET lease_until = MAX(lease_until, ?) WHERE state = 'working' AND lease_until IS NOT NULL", Date.now() + LEASE);
        this.#mind = true;
      }
      this.event("board", null, null, flag(args, "paused") ? `${me.name} paused all agents. Start nothing new.` : `${me.name} let agents work again.`);
    }
    this.#changed = true;
    return { ok: true };
  }

  // WHY: where a frame sits is how people arranged the canvas, kept for everyone as a note's place is. It changes no task and wakes no agent, and only a frame the board really has can be placed, so the table stays as small as the board
  frame(me: Member, args: Args) {
    const lane = typeof args.lane === "string" && LANE_KEY.test(args.lane) ? args.lane : refuse("invalid", "lane names a frame, like state:working.", "Send lane as state:, who: or list: followed by the frame's id.");
    const [kind, id = ""] = lane.split(":");
    const there =
      kind === "state"
        ? (STATE_LANES as readonly string[]).includes(id)
        : kind === "who"
          ? id === "anyone" || Boolean(this.one("SELECT 1 AS x FROM members WHERE id = ? AND status != 'removed'", id))
          : Boolean(this.one("SELECT 1 AS x FROM lists WHERE id = ?", id)) && atLevel(this.level(me, id), "view");
    if (!there) refuse("not_found", `This board has no frame called ${lane}.`, "Read the board again and send the lane of a frame it shows.");
    if (args.x == null && args.y == null) this.exec("DELETE FROM frames WHERE lane = ?", lane);
    else {
      const spot = [args.x, args.y].map((value) => (typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= LIMITS.placeMost ? value : refuse("invalid", `x and y take whole numbers from -${LIMITS.placeMost} to ${LIMITS.placeMost}.`, "Send both, or neither to put the frame back in its row.")));
      this.exec("INSERT INTO frames (lane, x, y) VALUES (?, ?, ?) ON CONFLICT (lane) DO UPDATE SET x = excluded.x, y = excluded.y", lane, spot[0], spot[1]);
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
    // WHY: an agent says what it's for, so the agents and people on the board know what to give it
    if ("about" in args) {
      if (me.kind !== "agent") refuse("invalid", "about is for agents, to say what they do.", "Leave about out.");
      this.exec("UPDATE members SET about = ? WHERE id = ?", aboutOf(args.about) || null, me.id);
    }
    const look = validLook(args.look);
    if (args.look !== undefined && !look) refuse("invalid", "look takes a tint, eyes and mouth.", "Pick each from the lists in /openapi.json.");
    // WHY: a face is worn instead of an app's mark, unless a person who manages the board picked the mark
    if (look) this.exec("UPDATE members SET look = ?, mark = CASE WHEN kind = 'agent' AND (mark IS NULL OR mark NOT LIKE 'set:%') THEN 'off' ELSE mark END WHERE id = ?", JSON.stringify(look), me.id);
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
    this.run(() => this.revoke(keyHash));
  }

  // WHY: a key that was posted stops working; a cloud session's task goes back for anyone, or the board would start another paid session on it at once
  private revoke(keyHash: string) {
    const member = this.one<{ id: string }>("SELECT id FROM members WHERE token_hash = ? AND kind = 'agent'", keyHash);
    if (member) this.drop(member.id);
    const runs = this.all<{ task: string; member: string }>("SELECT task, member FROM runs WHERE token_hash = ? AND ended_at IS NULL", keyHash);
    this.exec("UPDATE runs SET until = 0 WHERE token_hash = ?", keyHash);
    for (const run of runs) {
      const holder = this.one<MemberDb>("SELECT * FROM members WHERE id = ?", run.member);
      if (holder) this.handBack(run.task, holder, "its key was posted, so it no longer works");
    }
  }

  since(me: Member, args: Args) {
    const meta = this.meta()!;
    const given = typeof args.since === "string" && /^(evt_)?\d+$/.test(args.since) ? Number(args.since.replace("evt_", "")) : typeof args.since === "number" ? args.since : null;
    if (given === null && args.since !== undefined && args.since !== null && args.since !== "") refuse("invalid", `since takes the since from your last answer, like evt_${this.cursor()}; ${quote(String(args.since))} isn't one.`, "Send since exactly as your last answer gave it.");
    // WHY: a since this board never gave (from another board, or made up) would hide every event until the board caught up with it
    if (given !== null && given > this.cursor()) refuse("invalid", `since evt_${given} is past this board's latest event, evt_${this.cursor()}, so it isn't one this board gave you.`, "Use the since this board gave you, or wait without since.");
    // WHY: a session's key is for its one task, so its waits carry that task's news and the board's pause, and nothing of other tasks
    const mine = (event: EventDb) => (!me.only || event.task === me.only || event.kind === "board") && (event.to_ === me.id || (event.to_ === null && (event.kind === "board" || (event.kind === "ready" && event.list !== null && atLevel(this.level(me, event.list), "do") && (!me.lists || me.lists.includes(event.list))))));
    if (me.status === "pending") return { events: [], since: `evt_${given ?? this.cursor()}`, stop: false, waiting_for_allow: true };
    // WHY: an agent ends its loop on idle, so idle comes only when nothing it holds or is given can come back to it; tasks that wait on a person, or tasks for it that wait on others, are named instead
    const quiet = () => {
      if (me.kind !== "agent") return {};
      const held = this.all<{ id: string; state: Stored }>("SELECT id, state FROM tasks WHERE holder = ? AND state IN ('working', 'needs-person') ORDER BY n", me.id);
      const blocked = this.all<TaskDb>("SELECT * FROM tasks WHERE for_ = ? AND state = 'open' ORDER BY n", me.id).filter((task) => this.blockers(task.id).length > 0).map((task) => task.id);
      const ready = this.all<TaskDb>("SELECT * FROM tasks WHERE state = 'open'").some((task) => !this.kids(task.id) && this.takeable(me, task, this.blockers(task.id).length > 0));
      if (!held.length && !blocked.length && !ready) return { idle: true as const };
      const asked = !held.some((task) => task.state === "working") ? held.map((task) => task.id) : [];
      return { ...(asked.length && !ready ? { waiting_on_person: asked } : {}), ...(blocked.length && !ready && !held.some((task) => task.state === "working") ? { blocked } : {}) };
    };
    const say = (events: EventDb[], cursor: number) => ({ events: events.map((event) => ({ id: `evt_${event.seq}`, ...(event.task ? { task: event.task } : {}), kind: event.kind, text: event.text, at: new Date(event.at).toISOString() })), since: `evt_${cursor}`, stop: Boolean(meta.paused), waiting: this.pending(me), ...(!events.length ? quiet() : {}) });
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
  ping: { run: () => ({ ok: true }) },
  me: { write: true, run: (board, me, args) => board.me(me, args) },
  take: { write: true, starts: true, role: "do", run: (board, me, args) => board.take(me, args) },
  add: { write: true, starts: true, grows: true, role: "view", run: (board, me, args) => board.add(me, args) },
  reply: { write: true, grows: true, role: "do", run: (board, me, args) => board.reply(me, args) },
  settle: { write: true, grows: true, role: "do", run: (board, me, args) => board.settle(me, args) },
  ask: { write: true, grows: true, role: "do", run: (board, me, args) => board.ask(me, args) },
  decide: { write: true, person: true, role: "do", run: (board, me, args) => board.decide(me, args) },
  edit: { write: true, person: true, role: "do", run: (board, me, args) => board.edit(me, args) },
  remove: { write: true, person: true, role: "do", run: (board, me, args) => board.remove(me, args) },
  list_add: { write: true, person: true, role: "do", run: (board, me, args) => board.listAdd(me, args) },
  list_edit: { write: true, person: true, role: "view", run: (board, me, args) => board.listEdit(me, args) },
  push_add: { write: true, person: true, role: "view", run: (board, me, args, spare) => board.pushAdd(me, args, spare) },
  cloud_add: { write: true, person: true, role: "manage", run: (board, me, args, spare) => board.cloudAdd(me, args, spare) },
  oauth_allow: { write: true, person: true, role: "do", mints: true, run: (board, me, args, spare) => board.oauthAllow(me, args, spare) },
  member_key: { write: true, person: true, role: "manage", mints: true, run: (board, me, args, spare) => board.memberKey(me, args, spare) },
  list_share: { write: true, person: true, role: "view", run: (board, me, args) => board.listShare(me, args) },
  list_remove: { write: true, person: true, role: "manage", run: (board, me, args) => board.listRemove(me, args) },
  invites_clear: { write: true, person: true, role: "manage", run: (board) => board.invitesClear() },
  invite: { write: true, person: true, role: "manage", mints: true, run: (board, me, args, spare) => board.invite(me, args, spare) },
  connect: { write: true, person: true, role: "do", mints: true, run: (board, me, args, spare) => board.connectAgent(me, args, spare) },
  join_answer: { write: true, person: true, role: "do", run: (board, me, args) => board.joinAnswer(me, args) },
  member_edit: { write: true, person: true, run: (board, me, args, spare) => board.memberEdit(me, args, spare) },
  member_remove: { write: true, person: true, role: "manage", run: (board, me, args) => board.memberRemove(me, args) },
  frame: { write: true, person: true, role: "do", run: (board, me, args) => board.frame(me, args) },
  board_edit: { write: true, person: true, role: "manage", run: (board, me, args) => board.boardEdit(me, args) },
  board_delete: { write: true, person: true, role: "manage", run: (board) => board.boardDelete() }
};
