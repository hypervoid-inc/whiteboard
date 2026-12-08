import type { BoardView, MemberRow, TaskDetail, TaskRow, Who } from "../shared/contract.ts";
import type { Look } from "../shared/look.ts";

const at = (hour: number, minute: number) => new Date(2026, 11, 8, hour, minute).getTime();
const person = (id: string, name: string, look: Look, extra: Partial<MemberRow> = {}): MemberRow => ({ id, kind: "person", name, look, role: "do", status: "active", lists: null, live: true, ...extra });
const agent = (id: string, name: string, look: Look, lists: string[], extra: Partial<MemberRow> = {}): MemberRow => ({ id, kind: "agent", name, look, role: "do", status: "active", lists, where: "terminal", live: true, ...extra });

const ines = person("p_ines", "Ines Okafor", { tint: "blue", eyes: "dot", mouth: "smile" }, { role: "manage", you: true });
const kofi = person("p_kofi", "Kofi Brandt", { tint: "lemon", eyes: "smile", mouth: "grin" });
const builder = agent("a_builder", "Builder", { tint: "mint", eyes: "tall", mouth: "w" }, ["site", "billing"]);
const reviewer = agent("a_reviewer", "Reviewer", { tint: "peach", eyes: "dot", mouth: "flat" }, ["copy"], { where: "chat" });
const scout = agent("a_scout", "Scout", { tint: "rose", eyes: "wide", mouth: "smile" }, ["billing"], { where: "server", live: false, seenAt: at(13, 52) });
const who = (member: MemberRow): Who => ({ id: member.id, kind: member.kind, name: member.name, look: member.look });

let n = 0;
const task = (id: string, title: string, list: string, extra: Partial<TaskRow>): TaskRow => ({ id, n: ++n, title, list, state: "open", addedBy: who(ines), blockedBy: [], updatedAt: at(13, 0), ...extra });

const steps: TaskRow[] = Array.from({ length: 9 }, (_, index) => task(`tsk_step${index}`, `Step ${index + 1}`, "site", { parent: "tsk_plan1", state: index < 4 ? "done" : index < 7 ? "working" : "open", ...(index === 4 ? { holder: who(builder) } : index === 5 ? { holder: who(ines) } : {}) }));

const tasks: TaskRow[] = [
  task("tsk_2c9d1", "Approve the new pricing copy", "copy", { state: "needs-person", need: "review", holder: who(reviewer), result: "Reviewer checked all three plans against the billing sheet", version: 2, due: "2026-12-11", priority: "high" }),
  task("tsk_5b8n4", "Pick the yearly discount", "billing", { state: "needs-person", need: "answer", holder: who(scout), question: "15% like most of the field, or 20%?" }),
  task("tsk_4h2m9", "Build the pricing table", "site", { state: "working", holder: who(builder), note: "3 of 4 checks pass", priority: "high" }),
  task("tsk_6m3q8", "Write the plan comparison for docs", "copy", { state: "working", holder: who(kofi), due: "2026-12-14" }),
  task("tsk_plan1", "Launch checklist", "site", { state: "working", plan: { done: 4, total: 9 } }),
  ...steps,
  task("tsk_8f3k2", "Write the FAQ section", "copy", {}),
  task("tsk_7k1p3", "Set up redirects from /plans", "site", { state: "blocked", blockedBy: ["tsk_4h2m9"], for: who(builder) }),
  task("tsk_9d2c7", "Check invoices show the new plan names", "billing", { addedBy: who(scout), okBy: who(ines) }),
  task("tsk_d1", "Compare our plans with five others", "billing", { state: "done", holder: who(scout), result: "A table of five pricing pages and what each puts first", closedAt: at(11, 40) }),
  task("tsk_d2", "Draft three headlines", "copy", { state: "done", holder: who(kofi), result: "Ines picked the second", closedAt: at(10, 15) }),
  task("tsk_d3", "Move the old pricing page to /archive", "site", { state: "done", holder: who(builder), result: "Live, with the old address pointing to it", closedAt: at(9, 30) }),
  task("tsk_d4", "Pull last quarter's plan mix", "billing", { state: "failed", holder: who(builder), why: "Builder couldn't reach the billing export", closedAt: at(9, 12) })
];

export const DEMO_VIEW: BoardView = {
  id: "demo",
  title: "Pricing page launch",
  paused: false,
  review: true,
  claimed: true,
  me: ines,
  members: [ines, kofi, builder, reviewer, scout],
  lists: [
    { id: "site", name: "Site", tint: "sea", open: 3 },
    { id: "copy", name: "Copy", tint: "mint", open: 3 },
    { id: "billing", name: "Billing", tint: "peach", open: 2 }
  ],
  tasks,
  closed: { done: 3, failed: 1, stopped: 0 },
  invites: 0,
  cursor: 3381
};

export const DEMO_DETAIL: TaskDetail = {
  task: tasks[0]!,
  doneWhen: "Ines has approved the copy for Lite, Team and Scale.",
  children: [],
  blockers: [],
  result: { text: "All three plans match the billing sheet. I changed two lines on Team so the seat limit reads the same in both places.\n\npricing-copy.md", checked: "compared every price and limit with Billing sheet v7.", version: 2, by: who(reviewer), at: at(14, 5) },
  posts: [
    { id: "pst_1", by: who(reviewer), kind: "post", text: "Scale's yearly price was a month off in the draft. Fixed, with a note left in the sheet.", at: at(13, 48) },
    { id: "pst_2", kind: "line", text: "Reviewer posted version 2 and asked for approval", at: at(14, 5) }
  ],
  cursor: "pst_2"
};
