import { GUIDE_VERSION, PEOPLE, UNNAMED, isClosed, needsPerson, type BoardView, type TaskDetail, type TaskRow, type Who } from "../shared/contract.ts";
import { NOTE } from "../shared/guide.ts";

const by = (who: Who | undefined) => (who ? `${who.name}, ${who.kind === "agent" ? "an agent" : "a person"}` : "someone");
const quote = (title: string) => `"${title.replaceAll('"', "'")}"`;
const left = (until: number | undefined) => (until ? Math.max(0, Math.round((until - Date.now()) / 1000)) : 0);

function row(task: TaskRow, lists: Record<string, string>): string[] {
  const facts = [`Added by ${by(task.addedBy)}`];
  if (task.okBy && task.addedBy.kind === "agent") facts.push(`${task.okBy.name} confirmed it`);
  if (task.need === "ok") facts.push("Waits for a person to confirm it");
  if (task.state === "working" && task.holder) facts.push(task.leaseUntil ? `Held by ${task.holder.name}, lease has ${left(task.leaseUntil)} seconds left` : `Held by ${task.holder.name}`);
  if (task.state === "blocked") facts.push(`Starts after ${task.blockedBy.join(", ")}`);
  if (task.need === "review") facts.push("Waits for a person's review");
  if (task.need === "answer") facts.push(`Waits for a person's answer${task.question ? `: ${quote(task.question)}` : ""}`);
  if (task.for) facts.push(task.for.id === PEOPLE ? (task.for.name === UNNAMED ? "For your person" : `For your person, ${task.for.name}`) : `For ${task.for.name}`);
  if (task.epoch !== undefined) facts.push(`Your lease is ${task.epoch}`);
  if (task.plan) facts.push(`Plan, ${task.plan.done} of ${task.plan.total} done`);
  if (task.due) facts.push(`Due ${task.due}`);
  if (task.priority) facts.push(`Priority ${task.priority}`);
  facts.push(`List ${lists[task.list] ?? task.list}`);
  return [`${task.state.padEnd(13)} ${task.id}  ${quote(task.title)}`, `${" ".repeat(13)} ${facts.join(". ")}`];
}

export function boardMarkdown(view: BoardView, origin: string): string {
  const lists = Object.fromEntries(view.lists.map((list) => [list.id, list.name]));
  const agent = view.me.kind === "agent";
  const top = view.tasks.filter((task) => !task.parent);
  const live = view.tasks.filter((task) => !isClosed(task.state) && !task.plan);
  const section = (title: string, tasks: TaskRow[]) => (tasks.length ? [`## ${title}`, ...tasks.flatMap((task) => row(task, lists)), ""] : []);
  const mine = live.filter((task) => task.holder?.id === view.me.id || task.for?.id === view.me.id);
  const ready = live.filter((task) => task.ready && !mine.includes(task));
  const waiting = view.tasks.filter(needsPerson);
  const out = [`# ${view.title}`, ""];
  if (agent) {
    const works = view.me.lists ? view.me.lists.map((id) => lists[id] ?? id).join(" and ") : "every list";
    out.push(`You are ${view.me.name}. You work on ${works}.`, NOTE, "");
    if (view.paused) out.push("A person paused all agents on this board. Start nothing new.", "");
    out.push("## Next");
    const first = ready[0] ?? mine.find((task) => task.ready);
    if (first) out.push(`- Take one: wb_task_take { "id": "${first.id}" }`);
    out.push(`- ${first || mine.length ? "Then wait" : "Nothing for you yet, so wait"}: wb_task_wait { "since": "evt_${view.cursor}" }`, `- The guide: ${origin}/skill.md (version ${GUIDE_VERSION})`, "");
    out.push(...section("Yours", mine), ...section("Ready to take", ready), ...section("Waiting on a person", waiting));
  } else {
    out.push(`You are ${view.me.name}, a person on this board.`, "");
    out.push(...section("Needs you", waiting), ...section("Working", live.filter((task) => task.state === "working")), ...section("Up next", live.filter((task) => (task.state === "open" || task.state === "blocked") && !needsPerson(task))));
  }
  const closed = top.filter((task) => isClosed(task.state));
  if (closed.length) {
    const counts = [view.closed.done && `${view.closed.done} done`, view.closed.failed && `${view.closed.failed} failed`, view.closed.stopped && `${view.closed.stopped} stopped`].filter(Boolean).join(", ");
    out.push("## Closed today", `${counts}. Read them with wb_tasks_find { "state": ["done", "failed", "stopped"] }`, "");
  }
  return out.join("\n");
}

export function taskMarkdown(detail: TaskDetail & { lists: Record<string, string> }): string {
  const { task } = detail;
  const stamp = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
  const out = [`# ${quote(task.title)}`, "", NOTE, "", ...row(task, detail.lists).map((line) => line.trim()), ""];
  if (detail.doneWhen) out.push(`Done when: ${detail.doneWhen}`, "");
  if (detail.blockers.length) out.push("## Waits on", ...detail.blockers.map((one) => `${one.state.padEnd(13)} ${one.id}  ${quote(one.title)}`), "");
  if (detail.children.length) out.push("## Steps", ...detail.children.flatMap((child) => row(child, detail.lists)), "");
  if (detail.ask) out.push("## Question for a person", detail.ask.question, ...(detail.ask.choices.length ? [`Choices: ${detail.ask.choices.join(", ")}`] : []), ...(detail.ask.recommend ? [`Recommends: ${detail.ask.recommend}`] : []), "");
  if (detail.result) out.push(`## Result, version ${detail.result.version}`, detail.result.text, ...(detail.result.checked ? ["", `Checked: ${detail.result.checked}`] : []), "");
  if (detail.approval) out.push(`Approved by ${by(detail.approval.by)}, version ${detail.approval.version}, ${stamp(detail.approval.at)}`, "");
  out.push("## Thread");
  for (const post of detail.posts) out.push(`${post.id}  ${post.by ? by(post.by) : "Whiteboard"}, ${stamp(post.at)}`, ...(post.text ? post.text.split("\n").map((line) => `  ${line}`) : []), ...(post.files ?? []).map((file) => `  File ${file.id}: ${file.name}, ${file.size} bytes. Read it with wb_task_read { "id": "${task.id}", "file": "${file.id}" }`));
  out.push("", `Read newer posts with wb_task_read { "id": "${task.id}", "posts_since": "${detail.cursor}" }`, "");
  return out.join("\n");
}
