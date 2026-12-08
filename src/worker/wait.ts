import { isRefusal, type Refusal } from "../shared/contract.ts";

const POLL_MS = 5_000;

export interface Since {
  events: { id: string; task?: string; text: string; at: string }[];
  since: string;
  stop: boolean;
  idle?: true;
  waiting_for_allow?: true;
}

export interface WaitDeps {
  since: (after: string | undefined) => Promise<Since | Refusal>;
  open: () => Promise<WebSocket | null>;
}

function heard(socket: WebSocket, ms: number, stop?: AbortSignal): Promise<"pointer" | "closed" | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    const done = (why: "pointer" | "closed" | "timeout") => {
      clearTimeout(timer);
      resolve(why);
    };
    socket.addEventListener("message", () => done("pointer"));
    socket.addEventListener("close", () => done("closed"));
    socket.addEventListener("error", () => done("closed"));
    stop?.addEventListener("abort", () => done("timeout"));
  });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settled = (said: Since | Refusal) => isRefusal(said) || said.events.length > 0 || said.stop;

// WHY: the board hibernates while an agent waits on its socket, so an idle wait costs nothing; a pointer only says something landed, and the answer always comes from one more read
export async function waitFor(deps: WaitDeps, after: string | undefined, seconds: number, stop?: AbortSignal): Promise<Since | Refusal> {
  const first = await deps.since(after);
  if (settled(first) || seconds <= 0 || isRefusal(first)) return first;
  const from = first.since;
  const until = Date.now() + seconds * 1000;
  const socket = await deps.open().catch(() => null);
  if (socket) {
    try {
      const meanwhile = await deps.since(from);
      if (settled(meanwhile)) return meanwhile;
      if ((await heard(socket, Math.max(0, until - Date.now()), stop)) !== "closed") return await deps.since(from);
    } finally {
      try {
        socket.close(1000, "done");
      } catch {
        void 0;
      }
    }
  }
  while (Date.now() < until) {
    if (stop?.aborted) break;
    await pause(Math.min(POLL_MS, until - Date.now()));
    const now = await deps.since(from);
    if (settled(now)) return now;
  }
  return deps.since(from);
}

export const waitAnswer = (said: Since | Refusal) => {
  if (isRefusal(said)) return said;
  if (said.events.length) return { ...said, note: "Read each task before you act on it." };
  return {
    nothing_yet: true,
    since: said.since,
    stop: said.stop,
    ...(said.waiting_for_allow ? { waiting_for_allow: true, now: "No person has allowed you on this board yet. Wait again: the answer comes as soon as they do." } : {}),
    ...(said.idle ? { idle: true, now: "You hold nothing and nothing is ready for you. You can end your loop here: your person can start you again, and anything for you will wait on the board." } : {})
  };
};
