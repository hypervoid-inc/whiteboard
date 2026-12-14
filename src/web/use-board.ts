import { useEffect, useMemo, useSyncExternalStore } from "react";
import { POINTER_MS, personToken, type BoardView, type PointerNote, type TaskDetail } from "../shared/contract.ts";
import { Refused, api, forget, remember, said } from "./api.ts";

export type Act = <T = unknown>(method: string, path: string, body?: object) => Promise<T | null>;

// What the socket said, when it is one of the board's small notices
function heard(data: unknown): { type?: unknown } | null {
  if (typeof data !== "string" || !data.startsWith("{")) return null;
  try {
    return JSON.parse(data) as { type?: unknown };
  } catch {
    return null;
  }
}

export interface BoardState {
  view: BoardView | null;
  detail: TaskDetail | null;
  // WHY: the open task is known to be gone only when the board says so, not while it loads or the network blinks
  missing: boolean;
  gone: Refused | null;
  failed: boolean;
}

export interface Seen {
  who: string;
  lane: string;
  x: number;
  y: number;
}

// WHY: other people's pointers are kept apart from the board, so a pointer that moves redraws the pointers and nothing else. One that hasn't moved for 12 seconds is taken down, which also clears one whose goodbye was lost
class Pointers {
  #seen: readonly Seen[] = [];
  #listeners = new Set<() => void>();
  #timers = new Map<string, ReturnType<typeof setTimeout>>();

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  snapshot = () => this.#seen;

  set(note: PointerNote) {
    clearTimeout(this.#timers.get(note.who));
    this.#timers.delete(note.who);
    const rest = this.#seen.filter((one) => one.who !== note.who);
    if (note.lane === undefined && rest.length === this.#seen.length) return;
    this.#seen = note.lane === undefined ? rest : [...rest, { who: note.who, lane: note.lane, x: note.x ?? 0, y: note.y ?? 0 }];
    if (note.lane !== undefined) this.#timers.set(note.who, setTimeout(() => this.set({ type: "at", who: note.who }), 12_000));
    for (const listener of this.#listeners) listener();
  }

  clear() {
    for (const one of this.#seen) this.set({ type: "at", who: one.who });
  }
}

export interface Live {
  seen: Pointers;
  look: (on: boolean) => void;
  point: (at: { lane: string; x: number; y: number } | null) => void;
}

// WHY: the board is the server's; this only refetches it when the socket says something changed, so two people and three agents never drift apart
export class BoardStore {
  #state: BoardState = { view: null, detail: null, missing: false, gone: null, failed: false };
  #listeners = new Set<() => void>();
  #socket: WebSocket | null = null;
  #connecting = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #beat: ReturnType<typeof setInterval> | undefined;
  #pong: ReturnType<typeof setTimeout> | undefined;
  #asked = { view: 0, detail: 0 };
  #drawn = { view: 0, detail: 0 };
  #retry = 1000;
  #alive = false;
  #task: string | null = null;
  #shown = { view: "", detail: "" };
  #spare: string | null;
  secret: string | null;
  token: string | null;
  #looking = false;
  #alone = false;
  #want: string | null = null;
  #told: string | null = null;
  #toldAt = 0;
  #pointing: ReturnType<typeof setTimeout> | undefined;
  readonly seen = new Pointers();

  // WHY: a link someone sends you never replaces the one this device already holds; it is only tried when yours has stopped working
  constructor(
    readonly id: string,
    secret: string | null,
    spare: string | null = null
  ) {
    this.secret = secret;
    this.#spare = spare;
    this.token = secret ? personToken(id, secret) : null;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  snapshot = () => this.#state;

  #set(next: Partial<BoardState>) {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  start() {
    if (!this.token || this.#alive) return;
    this.#alive = true;
    void this.#connect();
    this.#beat = setInterval(this.#ping, 30_000);
    document.addEventListener("visibilitychange", this.#seen);
    addEventListener("online", this.#back);
  }

  // WHY: a socket cut by sleep or a lost network can sit open and silent, so a ping that gets no pong within 10 seconds counts it dead, and it's made again
  #ping = () => {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN || this.#pong) return;
    socket.send("ping");
    this.#pong = setTimeout(() => this.#dead(socket), 10_000);
  };

  #dead(socket: WebSocket) {
    this.#pong = undefined;
    if (this.#socket !== socket) return;
    this.#socket = null;
    socket.close();
    void this.refresh();
    this.#retry = 1000;
    this.#again();
  }

  // WHY: back on the network, or back on the tab, the board is read again, a closed socket is made again at once, and an open one is asked if it's alive
  #back = () => {
    void this.refresh();
    if (this.#socket?.readyState === WebSocket.OPEN) return this.#ping();
    if (this.#connecting || this.#socket?.readyState === WebSocket.CONNECTING) return;
    clearTimeout(this.#timer);
    this.#retry = 1000;
    void this.#connect();
  };

  stop() {
    this.#alive = false;
    clearTimeout(this.#timer);
    clearTimeout(this.#pointing);
    clearInterval(this.#beat);
    clearTimeout(this.#pong);
    this.#socket?.close();
    document.removeEventListener("visibilitychange", this.#seen);
    removeEventListener("online", this.#back);
  }

  #seen = () => {
    if (document.visibilityState === "visible") this.#back();
  };

  #again() {
    if (!this.#alive) return;
    this.#timer = setTimeout(() => void this.#connect(), this.#retry);
    this.#retry = Math.min(this.#retry * 2, 30_000);
  }

  // WHY: one socket a board, so a wake that fires while a ticket is still being fetched doesn't open a second one nothing tracks or closes
  async #connect() {
    if (this.#connecting) return;
    this.#connecting = true;
    const ticket = await api<{ ticket: string }>("POST", "/live", undefined, this.token).catch(() => null);
    this.#connecting = false;
    if (!this.#alive) return;
    if (!ticket) {
      void this.refresh();
      return this.#again();
    }
    const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/v1/live?board=${this.id}&ticket=${ticket.ticket}`);
    this.#socket = socket;
    socket.addEventListener("open", () => {
      this.#retry = 1000;
      this.#alone = false;
      this.#told = null;
      if (this.#looking) socket.send("see");
      void this.refresh();
    });
    socket.addEventListener("message", (event) => {
      if (event.data === "pong") return void (clearTimeout(this.#pong), (this.#pong = undefined));
      const note = heard(event.data);
      if (note?.type === "at") return this.seen.set(note as PointerNote);
      // WHY: nobody else has the canvas in front of them, so this screen stops sending its pointer until the board says someone looks
      if (note?.type === "alone") return void ((this.#alone = true), (this.#told = null));
      if (note?.type === "look") return void ((this.#alone = false), this.#soon());
      void this.refresh();
    });
    socket.addEventListener("close", () => {
      if (!this.#alive || this.#socket !== socket) return;
      void this.refresh();
      this.#again();
    });
  }

  // The canvas says when it is showing, so the board passes pointers only to screens that draw them
  look = (on: boolean) => {
    if (on === this.#looking) return;
    this.#looking = on;
    this.#alone = false;
    this.#told = null;
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(on ? "see" : "unsee");
    if (!on) this.seen.clear();
  };

  // WHY: a pointer goes out at most once every POINTER_MS, only when it has moved and only while someone is looking, and the last spot always goes, so a moving pointer is five small messages a second and a resting one is none
  point = (at: { lane: string; x: number; y: number } | null) => {
    this.#want = at ? `at ${at.lane} ${at.x} ${at.y}` : "at";
    this.#soon();
  };

  #soon() {
    if (this.#pointing || this.#alone || !this.#looking || !this.#want || this.#want === this.#told) return;
    this.#pointing = setTimeout(
      () => {
        this.#pointing = undefined;
        const next = this.#want;
        if (this.#alone || !this.#looking || !next || next === this.#told || (next === "at" && !this.#told) || this.#socket?.readyState !== WebSocket.OPEN) return;
        this.#socket.send(next);
        this.#told = next;
        this.#toldAt = Date.now();
      },
      Math.max(0, POINTER_MS - (Date.now() - this.#toldAt))
    );
  }

  select(task: string | null) {
    if (task === this.#task) return;
    this.#task = task;
    this.#shown.detail = "";
    this.#set({ detail: null, missing: false });
    void this.#load();
  }

  async #load() {
    const task = this.#task;
    if (!task || !this.token) return;
    const asked = ++this.#asked.detail;
    // WHY: a blip in the network keeps the open task's question and thread on screen; only a task that is really gone clears it
    const detail = await api<TaskDetail>("GET", `/tasks/${task}`, undefined, this.token).catch((error: unknown) => (error instanceof Refused && error.code === "not_found" ? null : undefined));
    // WHY: answers can come back out of order, so one older than what's shown is dropped, and one newer is shown even while a later one is still coming
    if (!this.#alive || this.#task !== task || detail === undefined || asked < this.#drawn.detail) return;
    this.#drawn.detail = asked;
    const raw = JSON.stringify(detail);
    if (raw === this.#shown.detail) return;
    this.#shown.detail = raw;
    this.#set({ detail, missing: detail === null });
  }

  refresh = async (): Promise<void> => {
    if (!this.token || !this.secret) return;
    const asked = ++this.#asked.view;
    try {
      const view = await api<BoardView>("GET", "/board", undefined, this.token);
      if (!this.#alive) return;
      // WHY: an action's refresh and the socket's can cross, so an answer older than what's drawn never puts back what just changed; one newer is drawn even while a later one is still coming, so an action's own change is on screen when it returns, and a busy board still redraws
      if (asked < this.#drawn.view) return;
      this.#drawn.view = asked;
      remember(this.id, this.secret, view.title);
      // WHY: an action refreshes the board and so does the socket's notice of the same change; an answer that matches what is shown draws nothing, so a big board redraws once, not twice
      const raw = JSON.stringify(view);
      if (raw !== this.#shown.view) {
        this.#shown.view = raw;
        this.#set({ view, failed: false });
      }
      await this.#load();
    } catch (error) {
      if (!(error instanceof Refused) || !this.#alive) return;
      if (error.code !== "key_revoked" && error.code !== "board_gone") return void (!this.#state.view && this.#set({ failed: true }));
      forget(this.id);
      if (error.code === "key_revoked" && this.#spare) {
        this.secret = this.#spare;
        this.token = personToken(this.id, this.#spare);
        this.#spare = null;
        return this.refresh();
      }
      this.stop();
      this.#set({ gone: error });
    }
  };

  // WHY: a read changes nothing, so it doesn't refetch the board after, and a failed read stays quiet
  read = async <T>(path: string): Promise<T | null> => api<T>("GET", path, undefined, this.token).catch(() => null);

  act: Act = async <T>(method: string, path: string, body?: object) => {
    try {
      const result = await api<T>(method, path, body, this.token);
      await this.refresh();
      return result;
    } catch (error) {
      said(error);
      return null;
    }
  };
}

export function useBoard(id: string, secret: string | null, spare: string | null, task: string | null) {
  const store = useMemo(() => new BoardStore(id, secret, spare), [id, secret, spare]);
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  useEffect(() => store.select(task), [store, task]);
  const live = useMemo<Live>(() => ({ seen: store.seen, look: store.look, point: store.point }), [store]);
  return { ...useSyncExternalStore(store.subscribe, store.snapshot), act: store.act, read: store.read, secret: store.secret, retry: store.refresh, live };
}
