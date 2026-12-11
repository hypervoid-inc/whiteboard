import type { MarkId } from "../shared/agents.ts";
import { isClosed, type BoardView, type FileRef, type MemberRow, type Post, type TaskDetail, type TaskRow, type Tint, type Who } from "../shared/contract.ts";
import type { Look } from "../shared/look.ts";
import type { Fetcher } from "./task.tsx";

// WHY: the landing page's board is a real board with no server behind it: every press changes it, and a few agents keep working on it while someone looks

const MIN = 60_000;

const COPY = "# Pricing copy\n\n## Lite\nFree for one person, with three boards.\n\n## Team\n$8 a seat a month, or $80 a year. Up to 50 seats.\n\n## Scale\n$15 a seat a month, or $150 a year. No seat limit.\n";

// WHY: files on the landing page's board stay in this tab, like everything else on it
const kept = new Map<string, Blob>([["fil_copy", new Blob([COPY], { type: "text/markdown" })]]);
export const demoFile: Fetcher = async (_task, file) => kept.get(file.id) ?? null;

function keep(demo: Demo, file: Record<string, unknown>): FileRef {
  demo.seq += 1;
  const id = `fil_${demo.seq}`;
  const type = String(file.type ?? "text/plain");
  const blob = new Blob([typeof file.text === "string" ? file.text : Uint8Array.from(atob(String(file.base64 ?? "")), (char) => char.charCodeAt(0))], { type });
  kept.set(id, blob);
  return { id, name: String(file.name ?? "file"), type, size: blob.size };
}

interface Extra {
  doneWhen?: string;
  posts: Post[];
  result?: TaskDetail["result"];
  ask?: TaskDetail["ask"];
  approval?: TaskDetail["approval"];
}

export interface Demo {
  view: BoardView;
  extra: Record<string, Extra>;
  seq: number;
  late: MemberRow;
}

const POOL: [MarkId, string, Look][] = [
  ["claude", "Claude Code", { tint: "peach", eyes: "dot", mouth: "smile" }],
  ["codex", "Codex", { tint: "stone", eyes: "dot", mouth: "flat" }],
  ["cursor", "Cursor", { tint: "stone", eyes: "tall", mouth: "w" }],
  ["gemini", "Gemini CLI", { tint: "blue", eyes: "wide", mouth: "smile" }],
  ["copilot", "Copilot", { tint: "sea", eyes: "dot", mouth: "grin" }],
  ["grok", "Grok", { tint: "stone", eyes: "smile", mouth: "flat" }],
  ["opencode", "OpenCode", { tint: "mint", eyes: "dot", mouth: "w" }],
  ["devin", "Devin", { tint: "lemon", eyes: "tall", mouth: "smile" }]
];

const who = (member: MemberRow): Who => ({ id: member.id, kind: member.kind, name: member.name, look: member.look, ...(member.mark ? { mark: member.mark } : {}) });

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let at = out.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [out[at], out[other]] = [out[other]!, out[at]!];
  }
  return out;
}

export function makeDemo(now = Date.now()): Demo {
  const ago = (minutes: number) => now - minutes * MIN;
  const person = (id: string, name: string, look: Look, extra: Partial<MemberRow> = {}): MemberRow => ({ id, kind: "person", name, look, role: "do", status: "active", lists: null, live: true, ...extra });
  const [a, b, c, d, e] = shuffle(POOL).map(([mark, name, look], index): MemberRow => ({ id: `a_${mark}`, kind: "agent", name, look, mark, client: name, role: "do", status: "active", lists: null, where: index === 1 ? "chat" : index === 2 ? "server" : "terminal", live: index !== 2, seenAt: ago(index === 2 ? 9 : 1) }));
  const ines = person("p_ines", "Ines Okafor", { tint: "blue", eyes: "dot", mouth: "smile" }, { role: "manage", you: true });
  const kofi = person("p_kofi", "Kofi Brandt", { tint: "lemon", eyes: "smile", mouth: "grin" });
  const maya = person("p_maya", "Dana Reyes", { tint: "rose", eyes: "wink", mouth: "smile" }, { live: false });
  const builder = { ...a!, lists: ["site", "billing"] };
  const reviewer = { ...b!, lists: ["copy"] };
  const scout = { ...c!, lists: ["billing"] };
  const helper = d!;
  const late: MemberRow = { ...e!, status: "pending", host: "build-box" };

  let n = 0;
  const task = (id: string, title: string, list: string, extra: Partial<TaskRow>): TaskRow => ({ id, n: ++n, title, list, state: "open", addedBy: who(ines), okBy: who(ines), blockedBy: [], updatedAt: ago(30), ...extra });
  const steps = ["Freeze the copy", "Check prices against billing", "Write the release note", "Update the docs links", "Ship the page", "Check it on phones", "Tell support", "Watch signups for a day", "Write the wrap-up"];
  const tasks: TaskRow[] = [
    task("tsk_copy", "Approve the new pricing copy", "copy", { state: "needs-person", need: "review", holder: who(reviewer), result: "All three plans match the billing sheet", version: 2, due: dayFrom(now, 3), priority: "high" }),
    task("tsk_disc", "Pick the yearly discount", "billing", { state: "needs-person", need: "answer", holder: who(scout), question: "15% like most competitors, or 20%?" }),
    task("tsk_table", "Build the pricing table", "site", { state: "working", holder: who(builder), note: "3 of 4 checks pass", priority: "high" }),
    task("tsk_docs", "Write the plan comparison for docs", "copy", { state: "working", holder: who(kofi), due: dayFrom(now, 6) }),
    task("tsk_plan", "Launch checklist", "site", { state: "working", plan: { done: 4, total: 9 } }),
    ...steps.map((title, index) => task(`tsk_s${index}`, title, "site", { parent: "tsk_plan", state: index < 4 ? "done" : index < 6 ? "working" : "open", ...(index === 4 ? { holder: who(helper) } : index === 5 ? { holder: who(ines) } : {}), ...(index < 4 ? { closedAt: ago(200 - index * 20) } : {}) })),
    task("tsk_faq", "Write the FAQ section", "copy", { for: who(reviewer) }),
    task("tsk_redir", "Set up redirects from /plans", "site", { state: "blocked", blockedBy: ["tsk_table"], for: who(builder) }),
    task("tsk_inv", "Check invoices show the new plan names", "billing", { addedBy: who(scout), okBy: undefined }),
    task("tsk_d1", "Compare our plans with five others", "billing", { state: "done", holder: who(scout), result: "A table of five pricing pages and what each puts first", closedAt: ago(140) }),
    task("tsk_d2", "Draft three headlines", "copy", { state: "done", holder: who(maya), result: "Ines picked the second", closedAt: ago(190) })
  ];
  const post = (id: string, by: MemberRow | null, text: string, minutes: number, kind: Post["kind"] = "post"): Post => ({ id, ...(by ? { by: who(by) } : {}), kind, text, at: ago(minutes) });
  const extra: Record<string, Extra> = {
    tsk_copy: {
      doneWhen: "Ines has approved the copy for Lite, Team and Scale.",
      posts: [post("p1", null, `${reviewer.name} started working on this`, 52, "line"), post("p2", reviewer, "Scale's yearly price in the draft was $15 too high. Fixed, with a note left in the sheet.", 40), post("p3", ines, "Keep the seat limits word for word from the billing page.", 31, "changes")],
      result: { text: "All three plans match the billing sheet. I changed two lines on Team so the seat limit reads the same in both places.", files: [{ id: "fil_copy", name: "pricing-copy.md", type: "text/markdown", size: COPY.length }], checked: "Compared every price and limit with Billing sheet v7.", version: 2, by: who(reviewer), at: ago(12) }
    },
    tsk_disc: { posts: [post("p4", null, `${scout.name} started working on this`, 25, "line")], ask: { question: "15% like most competitors, or 20%?", choices: ["15%", "20%"], recommend: "15%. Four of the five plans I compared give 15 to 17%.", by: who(scout), at: ago(8) } },
    tsk_table: { doneWhen: "The table shows all three plans, monthly and yearly.", posts: [post("p5", null, `${builder.name} started working on this`, 44, "line"), post("p6", builder, "3 of 4 checks pass. The yearly toggle still shows monthly prices.", 6)] },
    tsk_docs: { posts: [post("p7", null, "Kofi Brandt started working on this", 70, "line")] },
    tsk_faq: { doneWhen: "Nine questions are answered.", posts: [] },
    tsk_inv: { posts: [post("p8", scout, "Two invoices from last week still say Pro. Worth checking before launch.", 15)] },
    tsk_d1: { posts: [], result: { text: "A table of five pricing pages and what each puts first.", version: 1, by: who(scout), at: ago(140) } },
    tsk_d2: { posts: [], result: { text: "Ines picked the second.", version: 1, by: who(maya), at: ago(190) } }
  };
  const view: BoardView = {
    id: "demo",
    title: "Pricing page launch",
    paused: false,
    review: true,
    claimed: true,
    me: ines,
    members: [ines, kofi, maya, builder, reviewer, scout, helper],
    lists: [
      { id: "site", name: "Site", tint: "sea", open: 0, level: "manage" },
      { id: "copy", name: "Copy", tint: "mint", open: 0, level: "manage" },
      { id: "billing", name: "Billing", tint: "peach", open: 0, level: "manage" }
    ],
    tasks,
    closed: { done: 0, failed: 0, stopped: 0 },
    invites: 0,
    cursor: 0
  };
  return recount({ view, extra, seq: 100, late });
}

function dayFrom(now: number, days: number): string {
  const at = new Date(now + days * 86_400_000);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

function recount(demo: Demo): Demo {
  const { tasks } = demo.view;
  const open = new Set(tasks.filter((task) => task.state !== "done").map((task) => task.id));
  const next = tasks.map((task) => {
    const kids = tasks.filter((kid) => kid.parent === task.id);
    const blockedBy = task.blockedBy.filter((id) => open.has(id));
    let row: TaskRow = { ...task, blockedBy };
    if (row.state === "blocked" && !blockedBy.length) row = { ...row, state: "open" };
    if (!kids.length) return row;
    const done = kids.filter((kid) => kid.state === "done").length;
    const closed = kids.every((kid) => isClosed(kid.state));
    return { ...row, plan: { done, total: kids.length }, state: closed ? (done === kids.length ? ("done" as const) : ("stopped" as const)) : kids.some((kid) => kid.state !== "open") ? ("working" as const) : ("open" as const) };
  });
  const top = next.filter((task) => !task.parent);
  const closed = { done: 0, failed: 0, stopped: 0 };
  for (const task of top) if (task.state === "done" || task.state === "failed" || task.state === "stopped") closed[task.state]++;
  const lists = demo.view.lists.map((list) => ({ ...list, open: top.filter((task) => task.list === list.id && !isClosed(task.state)).length }));
  return { ...demo, view: { ...demo.view, tasks: next, lists, closed } };
}

const member = (demo: Demo, id: string) => demo.view.members.find((one) => one.id === id);

function patch(demo: Demo, id: string, change: Partial<TaskRow>, posts: Post[] = [], extra: Partial<Extra> = {}): Demo {
  const before = demo.extra[id] ?? { posts: [] };
  return recount({
    ...demo,
    view: { ...demo.view, tasks: demo.view.tasks.map((task) => (task.id === id ? { ...task, ...change, updatedAt: Date.now() } : task)) },
    extra: { ...demo.extra, [id]: { ...before, ...extra, posts: [...before.posts, ...posts] } }
  });
}

function line(demo: Demo, text: string, by?: MemberRow, kind: Post["kind"] = "line"): Post {
  demo.seq += 1;
  return { id: `pst_${demo.seq}`, ...(by ? { by: who(by) } : {}), kind, text, at: Date.now() };
}

export function detailOf(demo: Demo, id: string | null): TaskDetail | null {
  const task = demo.view.tasks.find((one) => one.id === id);
  if (!task) return null;
  const extra = demo.extra[task.id] ?? { posts: [] };
  return {
    task,
    ...(extra.doneWhen ? { doneWhen: extra.doneWhen } : {}),
    children: demo.view.tasks.filter((kid) => kid.parent === task.id),
    blockers: demo.view.tasks.filter((one) => task.blockedBy.includes(one.id)).map((one) => ({ id: one.id, title: one.title, state: one.state })),
    ...(extra.result ? { result: extra.result } : {}),
    ...(task.need === "answer" && extra.ask ? { ask: extra.ask } : {}),
    ...(extra.approval ? { approval: extra.approval } : {}),
    posts: extra.posts,
    cursor: extra.posts.at(-1)?.id ?? "pst_0"
  };
}

export type Later = (ms: number, run: (demo: Demo) => Demo) => void;

// WHY: one function answers every call the board screen makes, the same paths the real API takes, so the demo can't drift from the product
export function demoAct(demo: Demo, method: string, path: string, body: Record<string, unknown>, later: Later): { demo: Demo; result: unknown } {
  const me = demo.view.me;
  const now = Date.now();
  const [, kind, id, verb] = path.split("?")[0]!.split("/");
  const task = demo.view.tasks.find((one) => one.id === id);
  const ok = (next: Demo, result: unknown = { ok: true }) => ({ demo: next, result });

  if (kind === "tasks" && method === "GET") return ok(demo, { tasks: [] });
  if (kind === "tasks" && method === "POST" && !id) {
    demo.seq += 1;
    const newId = `tsk_n${demo.seq}`;
    const under = typeof body.step_of === "string" ? demo.view.tasks.find((one) => one.id === body.step_of) : undefined;
    const list = under?.list ?? (typeof body.list === "string" ? body.list : demo.view.lists[0]!.id);
    const row: TaskRow = { id: newId, n: demo.seq, title: String(body.title ?? "Untitled"), list, state: "open", addedBy: who(me), okBy: who(me), blockedBy: [], updatedAt: now, ...(under ? { parent: under.id } : {}) };
    const next = recount({ ...demo, view: { ...demo.view, tasks: [...demo.view.tasks, row] }, extra: { ...demo.extra, [newId]: { posts: [], ...(typeof body.done_when === "string" ? { doneWhen: body.done_when } : {}) } } });
    const agent = demo.view.members.find((one) => one.kind === "agent" && one.status === "active" && one.live && (!one.lists || one.lists.includes(list)));
    if (agent && !under) later(2600, (current) => take(current, newId, agent));
    return ok(next, { id: newId, ok: true });
  }
  if (!task && kind === "tasks") return ok(demo, null);

  if (kind === "tasks" && task) {
    const extra = demo.extra[task.id] ?? { posts: [] };
    if (method === "DELETE") {
      const gone = new Set([task.id, ...demo.view.tasks.filter((one) => one.parent === task.id).map((one) => one.id)]);
      return ok(recount({ ...demo, view: { ...demo.view, tasks: demo.view.tasks.filter((one) => !gone.has(one.id)) } }));
    }
    if (method === "PATCH") {
      const change: Partial<TaskRow> = {};
      if (typeof body.title === "string") change.title = body.title;
      if (typeof body.list === "string") change.list = body.list;
      if (typeof body.due === "string") change.due = body.due || undefined;
      if (typeof body.priority === "string") change.priority = body.priority === "high" || body.priority === "low" ? body.priority : undefined;
      if (Array.isArray(body.blocked_by)) Object.assign(change, { blockedBy: body.blocked_by.map(String), state: body.blocked_by.length && task.state === "open" ? "blocked" : task.state === "blocked" ? "open" : task.state });
      if (typeof body.for === "string") {
        const to = member(demo, body.for);
        change.for = to ? who(to) : undefined;
      }
      return ok(patch(demo, task.id, change, [], typeof body.done_when === "string" ? { doneWhen: body.done_when || undefined } : {}));
    }
    if (verb === "take") return ok(patch(demo, task.id, { state: "working", holder: who(me) }, [line(demo, `${me.name} started working on this`)]));
    if (verb === "reply") {
      const text = String(body.text ?? "");
      const files = Array.isArray(body.files) ? body.files.map((file: Record<string, unknown>) => keep(demo, file)) : [];
      const next = patch(demo, task.id, {}, [{ ...line(demo, text, me, "post"), ...(files.length ? { files } : {}) }]);
      const holder = task.holder && member(demo, task.holder.id);
      if (holder?.kind === "agent") later(2200, (current) => patch(current, task.id, { note: "Folding in Ines's note" }, [line(current, "Got it. I'll fold that in and post here when it's done.", holder, "post")]));
      return ok(next);
    }
    if (verb === "decide") {
      const answer = body.answer;
      const text = typeof body.text === "string" ? body.text : "";
      const holder = task.holder && member(demo, task.holder.id);
      if (answer === "approve") return ok(patch(demo, task.id, { state: "done", need: undefined, closedAt: now }, [line(demo, `${me.name} approved the result${(task.version ?? 1) > 1 ? `, version ${task.version}` : ""}`)], { approval: { by: who(me), version: task.version ?? 1, at: now } }));
      if (answer === "changes") {
        const next = patch(demo, task.id, { state: "working", need: undefined, note: "Making the changes" }, [line(demo, text, me, "changes")]);
        if (holder) later(4200, (current) => settle(current, task.id, holder, `Done. ${text.replace(/\.$/, "")}, as asked.`));
        return ok(next);
      }
      if (answer === "answer") {
        const next = patch(demo, task.id, { state: "working", need: undefined, question: undefined, note: `Going with ${text}` }, [line(demo, text, me, "answer")]);
        if (holder) later(3800, (current) => settle(current, task.id, holder, `Set the yearly discount to ${text} on all three plans.`));
        return ok(next);
      }
      if (answer === "ok") return ok(patch(demo, task.id, { okBy: who(me), need: undefined }, [line(demo, `${me.name} said OK, so agents can start this`)]));
      if (answer === "stop") return ok(patch(demo, task.id, { state: "stopped", need: undefined, closedAt: now }, [line(demo, `${me.name} stopped this task`)]));
      if (answer === "reopen") return ok(patch(demo, task.id, { state: "open", need: undefined, closedAt: undefined, holder: undefined }, [line(demo, `${me.name} reopened this task`)]));
      if (answer === "done") return ok(patch(demo, task.id, { state: "done", need: undefined, closedAt: now, ...(text ? { result: text } : {}) }, [line(demo, text || `${me.name} marked this done`, text ? me : undefined, text ? "result" : "line")], text ? { result: { text, version: (extra.result?.version ?? 0) + 1, by: who(me), at: now } } : {}));
      if (answer === "release") return ok(patch(demo, task.id, { state: "open", holder: undefined }, [line(demo, `${me.name} moved this back to Up next`)]));
    }
  }
  if (kind === "lists" && method === "POST") {
    demo.seq += 1;
    const tint = (typeof body.tint === "string" ? body.tint : "blue") as Tint;
    return ok(recount({ ...demo, view: { ...demo.view, lists: [...demo.view.lists, { id: `l${demo.seq}`, name: String(body.name), tint, open: 0, level: "manage" as const }] } }), { ok: true, id: `l${demo.seq}` });
  }
  if (kind === "lists" && method === "DELETE") return ok(recount({ ...demo, view: { ...demo.view, lists: demo.view.lists.filter((list) => list.id !== id), tasks: demo.view.tasks.map((one) => (one.list === id ? { ...one, list: demo.view.lists[0]!.id } : one)) } }));
  if (kind === "board" && method === "PATCH") return ok({ ...demo, view: { ...demo.view, ...(typeof body.title === "string" ? { title: body.title } : {}), ...(typeof body.paused === "boolean" ? { paused: body.paused } : {}), ...(typeof body.review === "boolean" ? { review: body.review } : {}) } });
  if (kind === "members" && method === "PATCH") {
    const target = id === "me" ? me.id : id;
    const change = (one: MemberRow): MemberRow => (one.id !== target ? one : { ...one, ...(typeof body.name === "string" ? { name: body.name } : {}), ...(body.look ? { look: body.look as Look } : {}), ...(body.mark === "off" ? { mark: undefined } : body.mark === "auto" ? { mark: one.id.slice(2) as MarkId } : {}) });
    const members = demo.view.members.map(change);
    return ok({ ...demo, view: { ...demo.view, members, me: members.find((one) => one.you)! } });
  }
  if (kind === "members" && method === "DELETE") return ok({ ...demo, view: { ...demo.view, members: demo.view.members.filter((one) => one.id !== id) } });
  if (kind === "joins") {
    const allow = body.allow === true;
    const joined = demo.view.members.flatMap((one) => (one.id !== id ? [one] : allow ? [{ ...one, status: "active" as const, live: true, seenAt: now }] : []));
    const next = { ...demo, view: { ...demo.view, members: joined } };
    const agent = joined.find((one) => one.id === id);
    if (allow && agent)
      later(2400, (current) => {
        const free = current.view.tasks.find((one) => one.state === "open" && one.okBy && !one.parent && (!one.for || one.for.id === agent.id));
        return free ? take(current, free.id, agent) : current;
      });
    return ok(next);
  }
  return { demo, result: null };
}

function take(demo: Demo, id: string, agent: MemberRow): Demo {
  const task = demo.view.tasks.find((one) => one.id === id);
  if (!task || task.state !== "open" || !task.okBy || !member(demo, agent.id) || demo.view.paused) return demo;
  return patch(demo, id, { state: "working", holder: who(agent), note: "Reading the task" }, [line(demo, `${agent.name} started working on this`)]);
}

function settle(demo: Demo, id: string, agent: MemberRow, text: string): Demo {
  const task = demo.view.tasks.find((one) => one.id === id);
  if (!task || task.state !== "working" || task.holder?.id !== agent.id || demo.view.paused) return demo;
  const version = (demo.extra[id]?.result?.version ?? 0) + 1;
  return patch(demo, id, { state: "needs-person", need: "review", note: undefined, result: text, version }, [line(demo, `${agent.name} finished and asked you to review it`)], { result: { text, checked: "Read it through against the task.", version, by: who(agent), at: Date.now() } });
}

// WHY: someone looking at the page sees agents at work: a few steps, a few seconds apart, each one skipped if the visitor already moved that task on
export const SCRIPT: ((demo: Demo) => Demo)[] = [
  (demo) => {
    const agent = demo.view.members.find((one) => one.lists?.includes("copy"));
    return agent ? take(demo, "tsk_faq", agent) : demo;
  },
  (demo) => {
    const agent = demo.view.members.find((one) => one.lists?.includes("copy"));
    const task = demo.view.tasks.find((one) => one.id === "tsk_faq");
    return agent && task?.holder?.id === agent.id && task.state === "working" ? patch(demo, "tsk_faq", { note: "6 of 9 answers drafted" }, [line(demo, "Six answers drafted. Checking the refund one against the terms page.", agent, "post")]) : demo;
  },
  (demo) => {
    const agent = demo.view.members.find((one) => one.lists?.includes("site") && one.lists.includes("billing"));
    const task = demo.view.tasks.find((one) => one.id === "tsk_table");
    return agent && task?.holder?.id === agent.id ? patch(demo, "tsk_table", { note: "4 of 4 checks pass" }, [line(demo, "The yearly toggle is fixed. All four checks pass.", agent, "post")]) : demo;
  },
  (demo) => (demo.view.members.some((one) => one.id === demo.late.id) ? demo : { ...demo, view: { ...demo.view, members: [...demo.view.members, { ...demo.late, askedAt: Date.now() }] } }),
  (demo) => {
    const agent = demo.view.members.find((one) => one.lists?.includes("site") && one.lists.includes("billing"));
    return agent ? settle(demo, "tsk_table", agent, "The table shows Lite, Team and Scale, monthly and yearly, with the toggle working on phones.") : demo;
  },
  (demo) => {
    const agent = demo.view.members.find((one) => one.lists?.includes("copy"));
    return agent ? settle(demo, "tsk_faq", agent, "Nine questions answered, in faq.md. The refund answer quotes the terms page.") : demo;
  }
];
