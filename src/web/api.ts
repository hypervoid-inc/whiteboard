import { isRefusal, type Code, type Refusal } from "../shared/contract.ts";

export interface Known {
  id: string;
  secret: string;
  title: string;
  at: number;
  saved?: true;
}

const BOARDS = "wb:boards";
const NAME = "wb:name";
// WHY: where the browser refuses storage, the page keeps the links itself, so a claim, invite or new board whose one-time code is already spent still opens
let kept: Known[] | null = null;

export function known(): Known[] {
  if (kept) return kept;
  try {
    const list: unknown = JSON.parse(localStorage.getItem(BOARDS) ?? "[]");
    return Array.isArray(list) ? (list as Known[]) : [];
  } catch {
    return [];
  }
}

function keep(list: Known[]) {
  try {
    localStorage.setItem(BOARDS, JSON.stringify(list));
  } catch {
    kept = list;
  }
}

export function remember(id: string, secret: string, title = "") {
  const before = known().find((board) => board.id === id);
  keep([{ id, secret, title: title || before?.title || "", at: Date.now(), ...(before?.saved && before.secret === secret ? { saved: true as const } : {}) }, ...known().filter((board) => board.id !== id)]);
}

// WHY: a link copied or moved to a phone once is a link the person has kept, so the board stops asking them to save it
export const markSaved = (id: string) => keep(known().map((board) => (board.id === id ? { ...board, saved: true as const } : board)));
export const isSaved = (id: string) => Boolean(known().find((board) => board.id === id)?.saved);

export function once(key: string): { seen: boolean; done: () => void; set: (value: string) => void; value: string | null } {
  let value: string | null = null;
  try {
    value = localStorage.getItem(key);
  } catch {
    // Where storage is refused, a one-time note counts as already seen
    value = "done";
  }
  return {
    seen: value === "done",
    value,
    done: () => {
      try {
        localStorage.setItem(key, "done");
      } catch {
        return;
      }
    },
    set: (next: string) => {
      try {
        localStorage.setItem(key, next);
      } catch {
        return;
      }
    }
  };
}

export const forget = (id: string) => keep(known().filter((board) => board.id !== id));
export const secretOf = (id: string) => known().find((board) => board.id === id)?.secret ?? null;

export const myName = {
  get: () => {
    try {
      return localStorage.getItem(NAME) ?? "";
    } catch {
      return "";
    }
  },
  set: (name: string) => {
    try {
      localStorage.setItem(NAME, name);
    } catch {
      return;
    }
  }
};

export class Refused extends Error {
  readonly code: Code;
  readonly next: string;
  constructor(error: Refusal["error"]) {
    super(error.message);
    this.code = error.code;
    this.next = error.next;
  }
}

const DOWN: Refusal = { error: { code: "unavailable", message: "Whiteboard didn't answer.", next: "Try again in a minute." } };

export async function api<T>(method: string, path: string, body?: object, token?: string | null, headers: Record<string, string> = {}): Promise<T> {
  const sent = body ? JSON.stringify(body) : undefined;
  // WHY: a small write survives the page closing, so a done held back by Undo still lands; keepalive refuses bodies past 64 KB, so files go without it
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    ...(sent ? { body: sent } : {}),
    keepalive: method !== "GET" && (sent ? new Blob([sent]).size : 0) < 60_000
  }).catch(() => null);
  const said: unknown = response ? await response.json().catch(() => DOWN) : DOWN;
  if (isRefusal(said)) throw new Refused(said.error);
  return said as T;
}

type Shown = { id: number; text: string; action?: ToastAction; leaving?: true };
type Listener = (toasts: Shown[]) => void;
let toasts: Shown[] = [];
let next = 1;
const listeners = new Set<Listener>();

export interface ToastAction {
  label: string;
  run: () => void;
}

// WHY: a toast can hold an action back until it leaves, so Undo cancels what was never sent; leaving the page sends whatever is still held
const held = new Map<number, () => void>();

export function toast(text: string, action?: ToastAction, gone?: () => void) {
  const id = next++;
  toasts = [...toasts, { id, text, ...(action ? { action } : {}) }];
  if (gone) held.set(id, gone);
  for (const listener of listeners) listener(toasts);
  // WHY: a toast leaves the way it came, a little faster, so it never just vanishes from under the eye
  setTimeout(() => {
    toasts = toasts.map((one) => (one.id === id ? { ...one, leaving: true as const } : one));
    for (const listener of listeners) listener(toasts);
  }, 5860);
  setTimeout(() => {
    toasts = toasts.filter((one) => one.id !== id);
    for (const listener of listeners) listener(toasts);
    release(id);
  }, 6000);
}

function release(id: number) {
  const run = held.get(id);
  held.delete(id);
  run?.();
}

// WHY: a phone freezes or discards a tab put in the background without always firing pagehide, so a held done lands as the page is hidden
if (typeof window !== "undefined") {
  addEventListener("pagehide", () => [...held.keys()].forEach(release));
  // WHY: once a held done has landed, Undo can't take it back, so its toast goes with it
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden" || !held.size) return;
    const landed = [...held.keys()];
    landed.forEach(release);
    toasts = toasts.filter((one) => !landed.includes(one.id));
    for (const listener of listeners) listener(toasts);
  });
}

export const said = (error: unknown) => toast(error instanceof Refused ? `${error.message} ${error.next}` : "Something went wrong. Try again.");

export function onToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function dismiss(id: number) {
  held.delete(id);
  toasts = toasts.filter((one) => one.id !== id);
  for (const listener of listeners) listener(toasts);
}
