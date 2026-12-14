import type { MarkId } from "./agents.ts";
import type { Look } from "./look.ts";

export const LIMITS = {
  title: 80,
  boardTitle: 60,
  doneWhen: 240,
  post: 10_000,
  posts: 500,
  name: 24,
  listName: 40,
  lists: 20,
  openTasks: 500,
  agents: 30,
  people: 20,
  blockedBy: 20,
  placeMost: 20000,
  plan: 50,
  choices: 6,
  choice: 80,
  find: 20,
  leaseSeconds: 900,
  waitSeconds: 300,
  waitMost: 900,
  waitHttp: 900,
  waitQuiet: 240,
  callsPerMinute: 120,
  writesPerMinute: 30,
  boardsPerHour: 10,
  unopenedDays: 7,
  idleDays: 90,
  joinMinutes: 15,
  joinTriesPerMinute: 20,
  inviteDays: 30,
  tasks: 5000,
  boardBytes: 100_000_000,
  fileBytes: 1_000_000,
  filesPerPost: 4,
  boardFileBytes: 25_000_000,
  feedback: 2000,
  fields: 6,
  dataRows: 50,
  dataChars: 20_000,
  waitingHours: 24,
  handOffs: 2,
  fixRounds: 2,
  offersPerDay: 3,
  offerDays: 3
} as const;

// WHY: a post may carry its full share of files, sent as base64 (a third larger than the file), plus its text
export const BODY_BYTES = Math.ceil((LIMITS.filesPerPost * LIMITS.fileBytes * 4) / 3) + 4 * LIMITS.post + 64_000;
export const BODY_MB = Math.ceil(BODY_BYTES / 1_000_000);

export const GUIDE_VERSION = 9;

// WHY: a task can be for "the person", meaning whoever claims or manages the board, so an agent can hand its person a decision before they have a name here
export const PEOPLE = "people";
// WHY: a board an agent made has no person until it is claimed, and agents should read that as "your person", not as someone's name
export const UNNAMED = "Your person";
export const PEOPLE_WORDS = ["person", "my person", "the person", "your person", "owner", "people"];

// WHY: files are small and of kinds a browser shows safely; nothing that runs (HTML, SVG, scripts) is ever stored
export const FILE_TYPES: Record<string, string> = {
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp"
};

export const typeOfName = (name: string): string | null => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const known = Object.entries(FILE_TYPES).find(([, one]) => one === ext || (ext === "jpeg" && one === "jpg") || (ext === "markdown" && one === "md"));
  return known ? known[0] : null;
};

export interface FileRef {
  id: string;
  name: string;
  type: string;
  size: number;
}

export type State = "open" | "blocked" | "working" | "needs-person" | "done" | "failed" | "stopped";
export type Need = "review" | "answer" | "ok" | "stuck" | "offer";
export type Role = "manage" | "do" | "view";
// WHY: what someone may do on one list, from seeing nothing to managing it; a list without a grant follows the board role
export const LEVELS = ["none", "view", "comment", "do", "manage"] as const;
export type Level = (typeof LEVELS)[number];
export const atLevel = (level: Level, least: Level): boolean => LEVELS.indexOf(level) >= LEVELS.indexOf(least);
export interface ListField {
  name: string;
  type: FieldType;
  options?: string[];
  required?: true;
}
export type Kind = "person" | "agent";

// WHY: one rule, read by the board and the app, so the buttons people see match what the board allows: only the task's own person, or someone who manages its list, approves, answers, OKs or takes on an offer
export function decidesTask(me: { id: string; kind: Kind }, level: Level | undefined, task: { owner?: string | null | undefined; addedBy: string; for?: string | null | undefined }): boolean {
  if (me.kind !== "person") return false;
  if (level === "manage") return true;
  if (task.owner) return task.owner === me.id;
  return task.addedBy === me.id || task.for === me.id;
}
export type Where = "terminal" | "chat" | "server" | "cloud";
export type Priority = "high" | "low";

export const TINTS = ["sea", "mint", "peach", "blue", "lemon", "rose"] as const;
export type Tint = (typeof TINTS)[number];

export const CLOSED: readonly State[] = ["done", "failed", "stopped"];
export const isClosed = (state: State): boolean => CLOSED.includes(state);

// WHY: what waits on a person is one rule everywhere: the board's Needs you, the tab's count, notifications and the Markdown views, plan steps included
export const needsPerson = (task: TaskRow): boolean => !isClosed(task.state) && (task.state === "needs-person" || task.need === "ok" || task.need === "stuck" || task.need === "offer" || (task.for?.id === PEOPLE && task.state === "open"));

export type Code = "taken" | "lease_lost" | "moved_on" | "cycle" | "not_allowed" | "not_found" | "invalid" | "full" | "too_many" | "key_revoked" | "board_gone" | "unavailable";

export const STATUS: Record<Code, number> = {
  taken: 409,
  lease_lost: 409,
  moved_on: 409,
  cycle: 422,
  not_allowed: 403,
  not_found: 404,
  invalid: 422,
  full: 409,
  too_many: 429,
  key_revoked: 401,
  board_gone: 410,
  unavailable: 503
};

export interface Refusal {
  error: { code: Code; message: string; next: string; retry_after?: number };
}

export const isRefusal = (value: unknown): value is Refusal => typeof value === "object" && value !== null && "error" in value;

export interface Who {
  id: string;
  kind: Kind;
  name: string;
  look: Look;
  mark?: MarkId;
}

// WHY: a Claude Code routine's API trigger is the one wake address that takes a token instead of getting a secret, so the app and the board tell it apart the same way
export const ROUTINE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[\w-]{1,100}\/fire$/;

export interface MemberRow extends Who {
  role: Role;
  status: "active" | "pending";
  lists: string[] | null;
  where?: Where;
  host?: string;
  client?: string;
  live: boolean;
  seenAt?: number;
  askedAt?: number;
  you?: true;
  hook?: { url: string; routine?: true; okAt?: number; failing?: true; agentSet?: true };
  cloud?: string;
}

export interface ListRow {
  id: string;
  name: string;
  tint: Tint;
  open: number;
  review?: true;
  private?: true;
  level: Level;
  fields?: ListField[];
  grants?: { member: string; level: Level }[];
}

// WHY: where a person put a note on the canvas, kept for everyone on the board. lane names the frame it was arranged in ("state:working", "list:general"), so a note that has since moved to another frame takes the next free slot there. Agents never send it and never see it.
export interface Place {
  lane: string;
  x: number;
  y: number;
  // The note was moved out of a slot of its lane's grid, and that slot stays empty so the notes after it don't shuffle up
  gap?: true;
}

export const LANE_KEY = /^(state|who|list):[A-Za-z0-9_.-]{1,48}$/;
export const STATE_LANES = ["next", "working", "needs", "closed"] as const;

export interface Spot {
  x: number;
  y: number;
}

// WHY: where a person's pointer is on the canvas, as the board passes it to the other people looking at theirs: who, the frame it is over and where in that frame. Without a lane, they have left. A browser says "see" or "unsee", and "at <lane> <x> <y>" or "at" alone, at most once every POINTER_MS
export interface PointerNote {
  type: "at";
  who: string;
  lane?: string;
  x?: number;
  y?: number;
}
export const POINTER_SAID = /^at ((?:state|who|list):[A-Za-z0-9_.-]{1,48}) (-?\d{1,5}) (-?\d{1,5})$/;
export const POINTER_MS = 200;

export interface TaskRow {
  id: string;
  n: number;
  title: string;
  list: string;
  state: State;
  need?: Need;
  for?: Who;
  holder?: Who;
  addedBy: Who;
  okBy?: Who;
  leaseUntil?: number;
  parent?: string;
  plan?: { done: number; total: number };
  blockedBy: string[];
  due?: string;
  priority?: Priority;
  question?: string;
  choices?: string[];
  next?: string;
  show?: Show;
  check?: true;
  stuckOn?: string;
  owner?: Who;
  private?: true;
  values?: Record<string, string | number | boolean>;
  place?: Place;
  result?: string;
  why?: string;
  version?: number;
  ready?: true;
  note?: string;
  epoch?: number;
  updatedAt: number;
  closedAt?: number;
}

export type PostKind = "post" | "line" | "result" | "ask" | "answer" | "changes";

export interface Post {
  id: string;
  by?: Who;
  kind: PostKind;
  text: string;
  at: number;
  mentions?: Who[];
  files?: FileRef[];
  data?: Data;
}

// WHY: what a task produced is shown beside it, as a link or one of its files, so a person reaches the outcome without reading the thread
export type Show = { url: string } | { file: FileRef };
// WHY: rows of plain values an agent posts are drawn as a table; anything deeper is shown as written
export type Data = Record<string, unknown>[] | Record<string, unknown>;

export const FIELD_TYPES = ["text", "number", "yes", "date", "choice"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export interface AskField {
  name: string;
  type: FieldType;
  options?: string[];
  required?: true;
}

export interface TaskDetail {
  task: TaskRow;
  doneWhen?: string;
  children: TaskRow[];
  blockers: { id: string; title: string; state: State }[];
  result?: { text: string; checked?: string; version: number; by?: Who; at: number; files?: FileRef[] };
  ask?: { question: string; choices: string[]; multi?: true; fields?: AskField[]; recommend?: string; by?: Who; at: number };
  approval?: { by: Who; version: number; at: number };
  posts: Post[];
  cursor: string;
}

export interface BoardView {
  id: string;
  title: string;
  paused: boolean;
  review: boolean;
  claimed: boolean;
  me: MemberRow;
  members: MemberRow[];
  lists: ListRow[];
  tasks: TaskRow[];
  closed: { done: number; failed: number; stopped: number };
  invites: number;
  cursor: number;
  waiting?: number;
  frames?: Record<string, Spot>;
}

export type Decision = "approve" | "changes" | "answer" | "ok" | "stop" | "reopen" | "done" | "release" | "take" | "notnow" | "change" | "keep";

export const PERSON_PREFIX = "wbp_";
export const KEY_PREFIX = "wb_live_";
export const BOARD_ID = /^[A-Za-z0-9]{10}$/;
export const KEY_SHAPE = /wb_live_[A-Za-z0-9]{10}_[1-9A-HJ-NP-Za-km-z]{32}/g;
// WHY: a person's token, or their board link with its secret after #, opens the board as them, so it never belongs in a post
export const PERSON_SHAPE = /(?:wbp_[A-Za-z0-9]{10}_|\/b\/[A-Za-z0-9]{10}(?:\/t\/tsk_[a-z0-9]+)?#)[1-9A-HJ-NP-Za-km-z]{32}/g;

export function boardOf(token: string): string | null {
  const rest = token.startsWith(KEY_PREFIX) ? token.slice(KEY_PREFIX.length) : token.startsWith(PERSON_PREFIX) ? token.slice(PERSON_PREFIX.length) : null;
  const board = rest?.split("_")[0] ?? "";
  return BOARD_ID.test(board) ? board : null;
}

export const personToken = (board: string, secret: string): string => `${PERSON_PREFIX}${board}_${secret}`;

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  const word = words[0] ?? "?";
  return `${word[0]?.toUpperCase() ?? "?"}${word[1]?.toLowerCase() ?? ""}`;
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

// WHY: a limit counts UTF-16 units, but a cut must fall between characters, so an emoji or an accented letter is kept whole or left out, never split
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  let out = "";
  for (const { segment } of graphemes.segment(text)) {
    if (out.length + segment.length > most) break;
    out += segment;
  }
  return out;
}

export function headline(text: string, most = 120): string {
  const line = (text.trim().split("\n")[0] ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= most) return line;
  const head = cut(line, most - 1);
  const space = head.lastIndexOf(" ");
  return `${(space >= most / 2 ? head.slice(0, space) : head).replace(/[\s,;:.(-]+$/, "")}…`;
}
