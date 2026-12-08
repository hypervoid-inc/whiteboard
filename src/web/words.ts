import { PEOPLE, isClosed, type BoardView, type MemberRow, type TaskRow } from "../shared/contract.ts";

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

const forPerson = (task: TaskRow) => task.for?.id === PEOPLE && task.state === "open";

// WHY: a plan step lives inside its task's row, unless a person has to act on it, so it rises to the list where they will see it
export const onList = (task: TaskRow) => !task.parent || task.state === "needs-person" || task.need === "ok" || forPerson(task);

export function groupOf(task: TaskRow): Group {
  if (isClosed(task.state)) return "closed";
  if (task.state === "needs-person" || task.need === "ok" || forPerson(task)) return "needs";
  return task.state === "working" ? "working" : "next";
}

export const listName = (view: BoardView, id: string) => view.lists.find((list) => list.id === id)?.name ?? "General";

export function lineOf(task: TaskRow, view: BoardView): string {
  const title = (id: string) => view.tasks.find((one) => one.id === id)?.title ?? id;
  if (task.need === "ok") return `${task.addedBy.name} added this. OK it so other agents can take it`;
  if (task.need === "answer") return `${task.holder?.name ?? "An agent"} asks: ${task.question ?? "a question"}`;
  if (task.need === "review") return task.result ?? `${task.holder?.name ?? "An agent"} finished and asks for your review`;
  if (task.state === "working") return task.plan ? "" : `${task.holder?.name ?? "Someone"} has it${task.note ? `. ${task.note}` : ""}`;
  if (task.state === "blocked") return `Starts after ${title(task.blockedBy[0] ?? "")}${task.blockedBy.length > 1 ? ` and ${task.blockedBy.length - 1} more` : ""}`;
  if (task.state === "done") return task.result ?? "Done";
  if (task.state === "failed") return `Failed. ${task.why ?? ""}`.trim();
  if (task.state === "stopped") return "Stopped";
  if (task.for?.id === PEOPLE) return `${task.addedBy.name} left this for you to decide`;
  if (task.for) return `For ${task.for.name}`;
  return view.lists.length > 1 ? `Anyone on ${listName(view, task.list)} can take it` : "Anyone can take it";
}

export function stateLine(task: TaskRow): string {
  if (task.need === "review") return "Needs your review";
  if (task.need === "answer") return "Needs your answer";
  if (task.need === "ok") return "Needs your OK";
  if (task.plan) return task.state === "done" ? "Plan, done" : `Plan, ${task.plan.done} of ${task.plan.total} done`;
  if (task.state === "working") return "Working";
  if (task.state === "blocked") return "Waiting";
  if (task.state === "open") return "Open";
  const word = task.state === "done" ? "Done" : task.state === "failed" ? "Failed" : "Stopped";
  return task.closedAt ? `${word}, ${when(task.closedAt)}` : word;
}

export const actionOf = (task: TaskRow): string | null => (task.need === "review" ? "Review" : task.need === "answer" ? "Answer" : task.need === "ok" ? "OK" : null);

const PLACES = { terminal: "Agent in a terminal", chat: "Agent in a chat app", server: "Agent on a server" } as const;
const ROLES = { manage: "Can manage", do: "Can do tasks", view: "Can view" } as const;

export function memberLine(member: MemberRow, view: BoardView): string {
  if (member.kind === "person") return `${member.you ? "You. " : ""}${ROLES[member.role]}${!member.you && member.live ? ". Here now" : ""}`;
  const lists = member.lists ? member.lists.map((id) => listName(view, id)) : null;
  const works = !lists ? "Works on all lists" : !lists.length ? "Works on no list" : `Works on ${lists.length > 1 ? `${lists.slice(0, -1).join(", ")} and ${lists.at(-1)}` : lists[0]}`;
  const away = !member.live && member.seenAt ? `. Away since ${when(member.seenAt)}` : !member.live ? ". Hasn't called yet" : "";
  const named = member.client && member.client !== member.name ? member.client : null;
  return `${named ? `${named}, ${PLACES[member.where ?? "terminal"].replace("Agent ", "")}` : PLACES[member.where ?? "terminal"]}. ${works}${away}`;
}

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "board";
