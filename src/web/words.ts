import { LIMITS, PEOPLE, atLevel, decidesTask, isClosed, needsPerson, type BoardView, type MemberRow, type TaskRow } from "../shared/contract.ts";

const DAY = 86_400_000;

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export function when(at: number, now = Date.now()): string {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return clock(at);
  if (now - at < 6 * DAY) return new Date(at).toLocaleDateString([], { weekday: "short" });
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
}

export function due(date: string, long = false, now = Date.now()): string {
  const at = new Date(`${date}T12:00:00`).getTime();
  const days = Math.round((at - new Date(new Date(now).toDateString()).getTime() - DAY / 2) / DAY);
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days > 1 && days < 7) return `Due ${new Date(at).toLocaleDateString([], { weekday: long ? "long" : "short" })}`;
  return `${days < 0 ? "Was due" : "Due"} ${new Date(at).toLocaleDateString([], { day: "numeric", month: "short" })}`;
}

export type Group = "needs" | "working" | "next" | "closed";

// WHY: a plan step lives inside its task's row, unless a person has to act on it, so it rises to the list where they will see it
export const onList = (task: TaskRow) => !task.parent || needsPerson(task);

// WHY: a task waiting on a person asks only someone who can answer it: approving, answering, confirming and taking on an offer are for its own person or someone who manages its list, as the board decides; the rest is for anyone who works that list
export function asks(view: BoardView, task: TaskRow): boolean {
  if (!needsPerson(task) || view.me.role === "view") return false;
  const level = view.lists.find((list) => list.id === task.list)?.level;
  if (task.need === "review" || task.need === "answer" || task.need === "ok" || task.need === "offer") return decidesTask(view.me, level, { owner: task.owner?.id, addedBy: task.addedBy.id, for: task.for?.id });
  // WHY: as on the board, someone a task is given to or held by works it with view on its list
  const tied = task.for?.id === view.me.id || task.holder?.id === view.me.id;
  return atLevel(level ?? "none", tied ? "view" : "do");
}

// WHY: an offer waits for its own person, so until it's taken on only someone who decides it can change it, as the board decides; anyone else reads it and posts in it
export const locked = (view: BoardView, task: TaskRow): boolean => task.need === "offer" && !asks(view, task);

// WHY: with the board in hand, what waits on someone else sits with the work in progress instead of under Needs you
export function groupOf(task: TaskRow, view?: BoardView): Group {
  if (isClosed(task.state)) return "closed";
  if (needsPerson(task) && (!view || asks(view, task))) return "needs";
  return task.state === "working" || task.state === "needs-person" ? "working" : "next";
}

export const listName = (view: BoardView, id: string) => view.lists.find((list) => list.id === id)?.name ?? "General";

// WHY: an agent's hold runs a lease past its last call, so one that isn't calling and has under half its lease left has gone quiet, and the person sees when the task comes back
function quiet(task: TaskRow, view: BoardView, now = Date.now()): string | null {
  if (task.state !== "working" || task.holder?.kind !== "agent" || !task.leaseUntil) return null;
  const holder = view.members.find((member) => member.id === task.holder?.id);
  if (!holder || holder.live || task.leaseUntil - now > (LIMITS.leaseSeconds * 1000) / 2) return null;
  return `${holder.name} hasn't checked in for a while. Unless it does, this goes back to Up next at ${clock(task.leaseUntil)}`;
}

// WHY: a task on a list no agent works on waits for a person, so the row says so instead of promising anyone
const nobodyTakes = (task: TaskRow, view: BoardView) => {
  const agents = view.members.filter((member) => member.kind === "agent" && member.status === "active");
  return agents.length > 0 && !agents.some((agent) => !agent.lists || agent.lists.includes(task.list));
};

// WHY: a row's line is one phrase under its title, so a full stop at its end, often from an agent's own note, is dropped and every row reads alike
export const lineOf = (task: TaskRow, view: BoardView): string => phrase(task, view).replace(/(?<![.…])\.$/, "");

function phrase(task: TaskRow, view: BoardView): string {
  const title = (id: string) => view.tasks.find((one) => one.id === id)?.title ?? id;
  const decider = asks(view, task) ? null : (task.owner?.name ?? "a person");
  if (task.need === "ok") return task.plan ? (decider ? `${task.addedBy.name} made this plan. It waits for ${decider} to start it` : `${task.addedBy.name} made this plan. Start it, or ask for changes`) : `${task.addedBy.name} added this. Other agents can start it once ${decider ? `${decider} confirms it` : "you confirm it"}`;
  if (task.need === "offer") return decider ? `${task.addedBy.name} is offering this to ${decider}` : `${task.addedBy.name} is offering this. Take it on?`;
  if (task.need === "stuck") return task.plan ? "A step failed. Reopen it, or stop the plan" : `${task.stuckOn ?? "A task it waits on"} didn't finish, so this can't start`;
  if (task.need === "answer") return `${task.holder?.name ?? "An agent"} asks: ${task.question ?? "a question"}`;
  if (task.need === "review") return task.result ?? `${task.holder?.name ?? "An agent"} finished. Take a look when you can`;
  if (task.state === "working" && task.next) return `${task.holder?.name ?? "Someone"} is waiting: ${task.next}`;
  if (task.state === "working") return quiet(task, view) ?? (task.plan ? "" : `${task.holder?.name ?? "Someone"} is working on it${task.note ? `. ${task.note}` : ""}`);
  if (task.state === "blocked") return `Starts after ${title(task.blockedBy[0] ?? "")}${task.blockedBy.length > 1 ? ` and ${task.blockedBy.length - 1} more` : ""}`;
  if (task.state === "done") return task.result ?? "Done";
  if (task.state === "failed") return task.why ? `Couldn't be completed: ${task.why}` : "Couldn't be completed";
  if (task.state === "stopped") return "Stopped";
  if (task.for?.id === PEOPLE) return `${task.addedBy.name} left this for you to decide`;
  if (task.for) return task.for.id === view.me.id ? "For you" : `For ${task.for.name}`;
  if (nobodyTakes(task, view)) return `No agent here works on ${listName(view, task.list)} yet`;
  return view.lists.length > 1 ? `Anyone who works on ${listName(view, task.list)} can pick this up` : "Anyone can pick this up";
}

// WHY: when someone else decides, the line names them instead of saying "you"
export function stateLine(task: TaskRow, decider?: string): string {
  if (task.need === "review") return decider ? `Waiting for ${decider}'s review` : "Needs your review";
  if (task.need === "answer") return decider ? `Waiting for ${decider}'s answer` : "Needs your answer";
  if (task.need === "ok") return task.plan ? `Waiting for ${decider ?? "you"} to start it` : decider ? `Waiting for ${decider} to confirm it` : "Needs your confirmation";
  if (task.need === "offer") return `Offered to ${decider ?? "you"}`;
  if (task.need === "stuck") return task.plan ? "A step failed" : "Can't start";
  if (task.plan) return task.state === "done" ? "Plan, done" : `Plan, ${task.plan.done} of ${task.plan.total} done`;
  if (task.state === "working") return "Working";
  if (task.state === "blocked") return "Waiting on another task";
  if (task.state === "open") return "Up next";
  const word = task.state === "done" ? "Done" : task.state === "failed" ? "Couldn't be completed" : "Stopped";
  return task.closedAt ? `${word}, ${when(task.closedAt)}` : word;
}

export const many = (count: number, one: string, more: string) => `${count === 0 ? "no" : count} ${count === 1 ? one : more}`;

export const actionOf = (task: TaskRow): string | null => (task.need === "review" ? "Review" : task.need === "answer" ? "Answer" : task.need === "ok" ? (task.plan ? "Start" : "Confirm") : task.need === "offer" ? "Take it on" : task.need === "stuck" ? "Open" : null);

const PLACES = { terminal: "Agent in a terminal", chat: "Agent in a chat app", server: "Agent on a server", cloud: "Agent in the cloud" } as const;
const ROLES = { manage: "Can manage", do: "Can do tasks", view: "Can view" } as const;

export function memberLine(member: MemberRow, view: BoardView): string {
  if (member.kind === "person") return `${member.you ? "You. " : ""}${ROLES[member.role]}${!member.you && member.live ? ". Here now" : ""}`;
  const lists = member.lists ? member.lists.map((id) => listName(view, id)) : null;
  const works = !lists ? "Works on all lists" : !lists.length ? "Works on no list" : `Works on ${lists.length > 1 ? `${lists.slice(0, -1).join(", ")} and ${lists.at(-1)}` : lists[0]}`;
  const named = member.client && member.client !== member.name ? member.client : null;
  return `${named ? `${named}, ${PLACES[member.where ?? "terminal"].replace("Agent ", "")}` : PLACES[member.where ?? "terminal"]}. ${member.role === "view" ? "Can only offer tasks" : works}. ${presence(member)}${wakes(member)}`;
}

const MINUTE = 60_000;

function presence(member: MemberRow, now = Date.now()): string {
  if (member.live) return "Ready for tasks";
  if (!member.seenAt) return "Hasn't connected yet";
  const minutes = Math.floor((now - member.seenAt) / MINUTE);
  if (minutes < 60) return `Last seen ${minutes <= 1 ? "a minute" : `${minutes} minutes`} ago`;
  return `Away since ${when(member.seenAt)}`;
}

function wakes(member: MemberRow): string {
  if (!member.hook) return "";
  if (member.hook.failing) return `. Its ${member.hook.routine ? "routine" : "webhook"} keeps failing`;
  return member.hook.routine ? ". Wakes as a Claude Code routine" : member.hook.agentSet ? ". Wakes by a webhook it set up" : ". Wakes by webhook";
}

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "board";
