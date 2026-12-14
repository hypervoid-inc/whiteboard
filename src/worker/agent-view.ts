import { NOTE } from "../shared/guide.ts";
import { PEOPLE, UNNAMED, type BoardView, type FileRef, type ListField, type TaskDetail, type TaskRow, type Who } from "../shared/contract.ts";


const by = (who: Who | undefined) => (who ? `${who.name}, ${who.kind === "agent" ? "an agent" : "a person"}` : undefined);
const iso = (at: number) => new Date(at).toISOString();
const some = <T>(list: T[] | undefined): T[] | undefined => (list?.length ? list : undefined);
const clean = <T extends Record<string, unknown>>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
const forOf = (who: Who | undefined) => (!who ? undefined : who.id === PEOPLE ? (who.name === UNNAMED ? "your person" : `your person (${who.name})`) : who.name);
const filesOf = (files: FileRef[] | undefined) => some(files?.map((file) => ({ id: file.id, name: file.name, type: file.type, size: file.size })));

export function agentTask(row: TaskRow, lists: Record<string, string>) {
  return clean({
    id: row.id,
    title: row.title,
    list: lists[row.list] ?? row.list,
    state: row.state,
    for: forOf(row.for),
    held_by: row.holder?.name,
    lease: row.epoch !== undefined ? clean({ epoch: row.epoch, seconds_left: row.state === "working" && row.leaseUntil ? Math.max(0, Math.round((row.leaseUntil - Date.now()) / 1000)) : undefined }) : undefined,
    added_by: by(row.addedBy),
    ok_by: row.okBy?.name,
    needs_ok: row.need === "ok" ? true : undefined,
    waits_for: row.need === "review" ? "a person's review" : row.need === "answer" ? "a person's answer" : row.need === "ok" ? (row.plan ? "a person to confirm it before other agents can take its steps" : "a person to confirm it before other agents can take it") : row.need === "offer" ? "a person to take it on" : row.need === "stuck" ? (row.plan ? "a person, since a step failed" : `a person, since it waits on ${row.stuckOn ?? "a task"}, which didn't finish`) : undefined,
    waiting_on: row.next,
    show: row.show ? ("url" in row.show ? row.show.url : row.show.file.name) : undefined,
    check: row.check,
    owner: row.owner?.name,
    fields: row.values,
    ready: row.ready,
    blocked_by: some(row.blockedBy),
    step_of: row.parent,
    plan: row.plan ? `${row.plan.done} of ${row.plan.total} steps done` : undefined,
    due: row.due,
    priority: row.priority,
    question: row.question,
    result: row.result,
    why: row.why
  });
}

export type Found = { tasks: TaskRow[]; next_page?: string; lists: Record<string, string>; cursor: number; waiting?: number; stop?: boolean; seen?: { name: string; fields?: ListField[] }[]; members?: { name: string; kind: string; about?: string; app?: string; lists?: string[]; awake?: boolean }[] };

export function agentFind(found: Found) {
  return clean({ tasks: found.tasks.map((row) => agentTask(row, found.lists)), next_page: found.next_page, since: `evt_${found.cursor}`, waiting: found.waiting, stop: found.stop, lists: found.seen, members: found.members, ...(found.tasks.length ? { note: NOTE } : {}) });
}

export function agentRead(detail: TaskDetail & { lists: Record<string, string>; waiting?: number; fields?: ListField[] }) {
  return clean({
    task: { ...agentTask(detail.task, detail.lists), ...(detail.doneWhen ? { done_when: detail.doneWhen } : {}) },
    fields_to_fill: some(detail.fields),
    steps: some(detail.children.map((row) => agentTask(row, detail.lists))),
    waits_on: some(detail.blockers),
    result: detail.result ? clean({ text: detail.result.text, checked: detail.result.checked, version: detail.result.version, by: by(detail.result.by), files: filesOf(detail.result.files) }) : undefined,
    question: detail.ask ? clean({ question: detail.ask.question, choices: some(detail.ask.choices), multi: detail.ask.multi, fields: some(detail.ask.fields), recommend: detail.ask.recommend, by: by(detail.ask.by) }) : undefined,
    approved: detail.approval ? { by: by(detail.approval.by), version: detail.approval.version, at: iso(detail.approval.at) } : undefined,
    thread: detail.posts.map((post) => clean({ id: post.id, by: by(post.by), kind: post.kind === "post" ? undefined : post.kind, text: post.text || undefined, mentions: some(post.mentions?.map((who) => who.name)), files: filesOf(post.files), data: post.data, at: iso(post.at) })),
    posts_since: detail.cursor,
    waiting: detail.waiting,
    note: NOTE
  });
}

export function agentBoard(view: BoardView) {
  const lists = Object.fromEntries(view.lists.map((list) => [list.id, list.name]));
  return clean({
    board: { title: view.title, paused: view.paused },
    you: { name: view.me.name, lists: view.me.lists ? view.me.lists.map((id) => lists[id] ?? id) : "all" },
    lists: view.lists.map((list) => list.name),
    members: view.members.filter((member) => member.status === "active").map((member) => ({ name: member.name, kind: member.kind })),
    tasks: view.tasks.map((row) => agentTask(row, lists)),
    since: `evt_${view.cursor}`,
    waiting: view.waiting,
    note: NOTE
  });
}
