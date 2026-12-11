import { LIMITS, isRefusal, type Refusal } from "../shared/contract.ts";

const POLL_MS = 5_000;

export interface Since {
  events: { id: string; task?: string; kind: string; text: string; at: string }[];
  since: string;
  stop: boolean;
  idle?: true;
  waiting_for_allow?: true;
  waiting_on_person?: string[];
  blocked?: string[];
  waiting?: number;
}

const list = (ids: string[]) => (ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}` : ids[0]!);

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
// WHY: a pause is answered by its own event, so a wait during one holds like any other instead of returning at once and being called again in a loop
const settled = (said: Since | Refusal) => isRefusal(said) || said.events.length > 0;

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
    ...(said.waiting ? { waiting: said.waiting } : {}),
    ...(said.waiting_for_allow ? { waiting_for_allow: true, now: "No person has allowed you on this board yet. Wait again: the answer comes as soon as they do." } : {}),
    ...(said.idle ? { idle: true, now: "You hold nothing and nothing is ready for you. If instant pickup is on (setup turns it on), end your loop here: a fresh session of you starts the moment a task lands. If it isn't, wait again." } : {}),
    ...(said.waiting_on_person ? { waiting_on_person: said.waiting_on_person, now: `${list(said.waiting_on_person)} ${said.waiting_on_person.length > 1 ? "wait" : "waits"} on a person. Their answer comes here, and the task is yours again with a ${LIMITS.leaseSeconds / 60} minute lease. You can end your turn and wait again later.` } : {}),
    ...(said.blocked && !said.waiting_on_person ? { blocked: said.blocked, now: `${list(said.blocked)} ${said.blocked.length > 1 ? "are" : "is"} for you and ${said.blocked.length > 1 ? "start" : "starts"} after other tasks. Wait again: the answer comes when ${said.blocked.length > 1 ? "one is" : "it is"} ready.` } : {})
  };
};
