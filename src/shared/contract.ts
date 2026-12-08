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
  agents: 10,
  people: 20,
  blockedBy: 20,
  plan: 50,
  choices: 6,
  choice: 80,
  find: 20,
  leaseSeconds: 900,
  waitSeconds: 50,
  waitMost: 900,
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
  feedback: 2000
} as const;

export const GUIDE_VERSION = 2;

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
export type Need = "review" | "answer" | "ok";
export type Role = "manage" | "do" | "view";
export type Kind = "person" | "agent";
export type Where = "terminal" | "chat" | "server";
export type Priority = "high" | "low";

export const TINTS = ["sea", "mint", "peach", "blue", "lemon", "rose"] as const;
export type Tint = (typeof TINTS)[number];

export const CLOSED: readonly State[] = ["done", "failed", "stopped"];
export const isClosed = (state: State): boolean => CLOSED.includes(state);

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
}

export interface ListRow {
  id: string;
  name: string;
  tint: Tint;
  open: number;
}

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
}

export interface TaskDetail {
  task: TaskRow;
  doneWhen?: string;
  children: TaskRow[];
  blockers: { id: string; title: string; state: State }[];
  result?: { text: string; checked?: string; version: number; by?: Who; at: number; files?: FileRef[] };
  ask?: { question: string; choices: string[]; recommend?: string; by?: Who; at: number };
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
}

export type Decision = "approve" | "changes" | "answer" | "ok" | "stop" | "reopen" | "done" | "release";

export const PERSON_PREFIX = "wbp_";
export const KEY_PREFIX = "wb_live_";
export const BOARD_ID = /^[A-Za-z0-9]{10}$/;
export const KEY_SHAPE = /wb_live_[A-Za-z0-9]{10}_[1-9A-HJ-NP-Za-km-z]{32}/g;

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

export function headline(text: string, most = 120): string {
  const line = (text.trim().split("\n")[0] ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= most) return line;
  const head = line.slice(0, most - 1);
  const space = head.lastIndexOf(" ");
  return `${(space >= most / 2 ? head.slice(0, space) : head).replace(/[\s,;:.(-]+$/, "")}…`;
}
