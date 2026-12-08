import { useEffect, useMemo, useSyncExternalStore } from "react";
import { personToken, type BoardView, type TaskDetail } from "../shared/contract.ts";
import { Refused, api, forget, remember, said } from "./api.ts";

export type Act = <T = unknown>(method: string, path: string, body?: object) => Promise<T | null>;

export interface BoardState {
  view: BoardView | null;
  detail: TaskDetail | null;
  gone: Refused | null;
}

// WHY: the board is the server's; this only refetches it when the socket says something changed, so two people and three agents never drift apart
export class BoardStore {
  #state: BoardState = { view: null, detail: null, gone: null };
  #listeners = new Set<() => void>();
  #socket: WebSocket | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #beat: ReturnType<typeof setInterval> | undefined;
  #retry = 1000;
  #alive = false;
  #task: string | null = null;
  #spare: string | null;
  secret: string | null;
  token: string | null;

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
    this.#beat = setInterval(() => this.#socket?.readyState === WebSocket.OPEN && this.#socket.send("ping"), 30_000);
    document.addEventListener("visibilitychange", this.#seen);
  }

  stop() {
    this.#alive = false;
    clearTimeout(this.#timer);
    clearInterval(this.#beat);
    this.#socket?.close();
    document.removeEventListener("visibilitychange", this.#seen);
  }

  #seen = () => {
    if (document.visibilityState === "visible") void this.refresh();
  };

  #again() {
    if (!this.#alive) return;
    this.#timer = setTimeout(() => void this.#connect(), this.#retry);
    this.#retry = Math.min(this.#retry * 2, 30_000);
  }

  async #connect() {
    const ticket = await api<{ ticket: string }>("POST", "/live", undefined, this.token).catch(() => null);
    if (!this.#alive) return;
    if (!ticket) {
      void this.refresh();
      return this.#again();
    }
    const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/v1/live?board=${this.id}&ticket=${ticket.ticket}`);
    this.#socket = socket;
    socket.addEventListener("open", () => {
      this.#retry = 1000;
      void this.refresh();
    });
    socket.addEventListener("message", (event) => {
      if (event.data !== "pong") void this.refresh();
    });
    socket.addEventListener("close", () => {
      if (!this.#alive || this.#socket !== socket) return;
      void this.refresh();
      this.#again();
    });
  }

  select(task: string | null) {
    if (task === this.#task) return;
    this.#task = task;
    this.#set({ detail: null });
    void this.#load();
  }

  async #load() {
    const task = this.#task;
    if (!task || !this.token) return;
    const detail = await api<TaskDetail>("GET", `/tasks/${task}`, undefined, this.token).catch(() => null);
    if (this.#alive && this.#task === task) this.#set({ detail });
  }

  refresh = async (): Promise<void> => {
    if (!this.token || !this.secret) return;
    try {
      const view = await api<BoardView>("GET", "/board", undefined, this.token);
      if (!this.#alive) return;
      remember(this.id, this.secret, view.title);
      this.#set({ view });
      await this.#load();
    } catch (error) {
      if (!(error instanceof Refused) || !this.#alive) return;
      if (error.code !== "key_revoked" && error.code !== "board_gone") return;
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
  return { ...useSyncExternalStore(store.subscribe, store.snapshot), act: store.act, secret: store.secret };
}
