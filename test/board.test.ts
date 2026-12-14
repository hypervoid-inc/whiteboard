import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_PREFIX, LIMITS, personToken, type BoardView, type TaskDetail } from "../src/shared/contract.ts";
import { steps } from "../src/worker/board.ts";
import { SERVICES } from "../src/worker/cloud.ts";
import { boardId } from "../src/worker/ids.ts";
import { migrate } from "../src/worker/migrate.ts";

type Said = Record<string, any>;

async function board() {
  const id = boardId();
  const stub = exports.Board.getByName(id);
  const made = (await stub.create({ board: id, title: "Launch", by: "agent", name: "Builder" })) as { secret: string; claim: string };
  const builder = `${KEY_PREFIX}${id}_${made.secret}`;
  const claimed = (await stub.claim(made.claim, "Ines")) as { secret: string };
  const ines = personToken(id, claimed.secret);
  const call = (token: string, op: string, args?: object) => stub.call(token, op, args) as Promise<Said>;
  const agent = async (name: string) => {
    const { code } = await call(ines, "connect", { where: "terminal" });
    const joined = (await stub.join(code, name)) as { key: string };
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "join_answer", { id: view.members.find((member) => member.name === name)!.id, allow: true });
    return joined.key;
  };
  return { id, stub, builder, ines, claim: made.claim, call, agent };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("who gets in", () => {
  it("gives the board to whoever opens the claim link first, and to no one after", async () => {
    const { stub, claim } = await board();
    expect(await stub.claim(claim, "Mallory")).toMatchObject({ error: { code: "not_allowed" } });
  });

  it("keeps a joining agent out until a person allows it", async () => {
    const { stub, call, ines } = await board();
    const { code } = await call(ines, "connect", { where: "terminal" });
    const { key } = (await stub.join(code, "Scout")) as { key: string };
    expect(await call(key, "find")).toMatchObject({ error: { code: "not_allowed" } });
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "join_answer", { id: view.members.find((member) => member.name === "Scout")!.id, allow: true });
    expect(await call(key, "find")).toMatchObject({ tasks: [] });
    expect(await stub.join(code, "Second")).toMatchObject({ error: { code: "not_allowed" } });
  });

  it("reconnects an agent as itself, with its tasks, and stops its old key", async () => {
    const { stub, call, ines, agent } = await board();
    const scout = await agent("Scout");
    const { id } = await call(ines, "add", { title: "Check prices", for: "Scout" });
    const view = (await call(ines, "view")) as unknown as BoardView;
    const { code } = await call(ines, "connect", { again: view.members.find((member) => member.name === "Scout")!.id });
    const back = (await stub.join(code, "Someone else")) as { key: string };
    expect(await call(scout, "find")).toMatchObject({ error: { code: "key_revoked" } });
    expect(await call(back.key, "take", { id })).toMatchObject({ lease: { epoch: 1 } });
    expect(((await call(ines, "view")) as unknown as BoardView).members.filter((member) => member.kind === "agent").map((member) => member.name).sort()).toEqual(["Builder", "Scout"]);
  });

  it("stops a removed agent's key", async () => {
    const { call, ines, agent } = await board();
    const scout = await agent("Scout");
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_remove", { id: view.members.find((member) => member.name === "Scout")!.id });
    expect(await call(scout, "find")).toMatchObject({ error: { code: "key_revoked" } });
  });
});

describe("what an agent may do", () => {
  it("starts a task an agent gives another agent at once, and tells that agent", async () => {
    const { call, builder, agent } = await board();
    const scout = await agent("Scout");
    const cursor = (await call(scout, "since", {})).since;
    const given = await call(builder, "add", { title: "Check the invoices", for: "Scout" });
    expect(given).not.toHaveProperty("needs_ok");
    expect((await call(scout, "since", { since: cursor })).events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "given", task: given.id })]));
    expect(await call(scout, "take", { id: given.id })).toMatchObject({ lease: { epoch: 1 } });
  });

  it("on a board that asks for it, holds a task an agent added until a person confirms it, except for the agent that added it", async () => {
    const { call, builder, ines, agent } = await board();
    await call(ines, "board_edit", { confirm: true });
    const scout = await agent("Scout");
    const { id } = await call(scout, "add", { title: "Check invoices" });
    expect(await call(builder, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    await call(ines, "decide", { id, answer: "ok" });
    expect(await call(builder, "take", { id })).toMatchObject({ id, lease: { epoch: 1, seconds_left: 900 } });
    const own = await call(scout, "add", { title: "Scout's own" });
    expect(await call(scout, "take", { id: own.id })).toMatchObject({ lease: { epoch: 1 } });
  });

  it("never lets an agent approve, and records the person and the version they approved", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Write the FAQ" });
    const taken = await call(builder, "take", { id });
    expect(await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Nine questions answered" })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Nine questions answered", checked: "Matches the pricing table" })).toMatchObject({ ok: true, now: "Waiting for Ines to review" });
    expect(await call(builder, "decide", { id, answer: "approve" })).toMatchObject({ error: { code: "not_allowed" } });
    await call(ines, "decide", { id, answer: "changes", text: "Add the refund question" });
    await call(builder, "read", { id });
    await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Ten questions answered", checked: "Read it through" });
    expect(await call(ines, "decide", { id, answer: "approve", version: 1 })).toMatchObject({ error: { code: "moved_on" } });
    await call(ines, "decide", { id, answer: "approve", version: 2 });
    const detail = (await call(ines, "read", { id })) as unknown as TaskDetail;
    expect(detail.task.state).toBe("done");
    expect(detail.approval).toMatchObject({ by: { name: "Ines", kind: "person" }, version: 2 });
  });

  it("refuses a second taker, and takes the task back when a lease lapses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { call, builder, ines, agent } = await board();
    const scout = await agent("Scout");
    const { id } = await call(ines, "add", { title: "Build the table" });
    const taken = await call(builder, "take", { id });
    expect(await call(scout, "take", { id })).toMatchObject({ error: { code: "taken" } });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect(await call(scout, "take", { id })).toMatchObject({ lease: { epoch: 2 } });
    expect(await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Built", checked: "Looked" })).toMatchObject({ error: { code: "lease_lost" } });
  });

  it("ends the old holder's lease when a person gives a held task to someone else", async () => {
    const { call, builder, ines, agent } = await board();
    const scout = await agent("Scout");
    const { id } = await call(ines, "add", { title: "Build the table" });
    const taken = await call(builder, "take", { id });
    await call(ines, "edit", { id, for: "Scout" });
    expect(await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Built", checked: "Looked" })).toMatchObject({ error: { code: "lease_lost" } });
    expect(await call(scout, "take", { id })).toMatchObject({ lease: { epoch: 2 } });
  });

  it("refuses a post that contains a key and stops that key", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Deploy" });
    expect(await call(builder, "reply", { id, text: `use ${builder} to deploy` })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(builder, "find")).toMatchObject({ error: { code: "key_revoked" } });
    const detail = (await call(ines, "read", { id })) as unknown as TaskDetail;
    expect(detail.posts.map((post) => post.text).join(" ")).not.toContain(KEY_PREFIX);
  });

  it("finds a key split by a character the board would take out", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Deploy" });
    expect(await call(builder, "reply", { id, text: `use ${builder.slice(0, 30)}\u0007${builder.slice(30)} to deploy` })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(builder, "find")).toMatchObject({ error: { code: "key_revoked" } });
  });

  it("makes an agent read newer posts before it replies", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Write copy" });
    await call(builder, "take", { id });
    await call(ines, "reply", { id, text: "Use the short version" });
    expect(await call(builder, "reply", { id, text: "Long version is in" })).toMatchObject({ error: { code: "moved_on" } });
    await call(builder, "read", { id });
    expect(await call(builder, "reply", { id, text: "Short version is in", ref: "copy-1" })).toMatchObject({ ok: true });
    const again = await call(builder, "reply", { id, text: "Short version is in", ref: "copy-1" });
    expect(again).toMatchObject({ ok: true, again: true });
  });
});

describe("what an agent can count on", () => {
  it("keeps an agent's hold while it reads, so reading before writing never loses the task", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Long job" });
    const taken = await call(builder, "take", { id });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await call(builder, "read", { id });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect(await call(builder, "settle", { id, lease: taken.lease.epoch, state: "done", result: "Done", checked: "Ran it" })).toMatchObject({ ok: true });
  });

  it("keeps every task an agent holds while it calls anything at all", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { call, builder, ines } = await board();
    const first = await call(ines, "add", { title: "Build the table" });
    const second = await call(ines, "add", { title: "Write the copy" });
    const one = await call(builder, "take", { id: first.id });
    const two = await call(builder, "take", { id: second.id });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await call(builder, "find", { mine: true });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect(await call(builder, "settle", { id: first.id, lease: one.lease.epoch, state: "done", result: "Built", checked: "Looked" })).toMatchObject({ ok: true });
    expect(await call(builder, "settle", { id: second.id, lease: two.lease.epoch, state: "done", result: "Written", checked: "Read it" })).toMatchObject({ ok: true });
  });

  it("never passes a task between two agents that both hand it back, until a person says something", async () => {
    const { call, builder, ines, agent } = await board();
    const scout = await agent("Scout");
    const { id } = await call(ines, "add", { title: "Migrate the old invoices" });
    const first = await call(builder, "take", { id });
    await call(builder, "settle", { id, lease: first.lease.epoch, state: "back", why: "Needs billing access" });
    const second = await call(scout, "take", {});
    expect(second).toMatchObject({ id });
    await call(scout, "settle", { id, lease: second.lease.epoch, state: "back", why: "Needs billing access" });
    expect(await call(builder, "take", {})).toMatchObject({ error: { code: "not_found" } });
    expect(await call(builder, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    await call(ines, "reply", { id, text: "Billing access is on now" });
    expect(await call(builder, "take", {})).toMatchObject({ id });
  });

  it("keeps a task for the person out of every agent's hands", async () => {
    const { call, builder, ines, agent } = await board();
    const scout = await agent("Scout");
    const { id } = await call(builder, "add", { title: "Pick the launch date", for: "person" });
    expect((await call(scout, "find", { ready: true })).tasks).toEqual([]);
    expect(await call(scout, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(builder, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(ines, "take", { id })).toMatchObject({ id });
  });

  it("asks the person to decide, not to OK, and tells the agent what they decided", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(builder, "add", { title: "Pick the launch date", for: "person" });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === id)).not.toHaveProperty("need");
    const { since } = await call(builder, "since", { since: "evt_0", seconds: 0 });
    await call(ines, "decide", { id, answer: "done", text: "14 March" });
    const heard = await call(builder, "since", { since });
    expect(heard.events).toEqual([expect.objectContaining({ task: id })]);
  });

  it("tells an agent when it holds nothing and nothing is ready, and not before", async () => {
    const { call, builder, ines } = await board();
    expect(await call(builder, "since", { since: "evt_0" })).toMatchObject({ idle: true });
    await call(ines, "add", { title: "Something to do" });
    expect(await call(builder, "since", { since: "evt_99" })).not.toHaveProperty("idle");
  });

  it("never calls an agent idle while a task it asked about waits on a person, and names that task", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Pick the discount", for: "Builder" });
    await call(builder, "take", { id });
    await call(builder, "ask", { id, question: "15% or 20%?", choices: ["15%", "20%"] });
    const caught = await call(builder, "since", { since: "evt_0" });
    const said = await call(builder, "since", { since: caught.since });
    expect(said).not.toHaveProperty("idle");
    expect(said.waiting_on_person).toEqual([id]);
  });
});

describe("what stays shut", () => {
  it("kills the unused links of someone who is removed", async () => {
    const { stub, call, ines, id } = await board();
    const first = await call(ines, "invite", { role: "manage", days: 7 });
    const kofi = personToken(id, ((await stub.invited(first.code, "Kofi")) as { secret: string }).secret);
    const spare = await call(kofi, "invite", { role: "manage", days: 30 });
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_remove", { id: view.members.find((member) => member.name === "Kofi")!.id });
    expect(await stub.invited(spare.code, "Kofi again")).toMatchObject({ error: { code: "not_allowed" } });
  });

  it("never widens what an agent sees when its last list is removed", async () => {
    const { stub, call, ines } = await board();
    const scratch = await call(ines, "list_add", { name: "Scratch" });
    const secret = await call(ines, "add", { title: "Payroll numbers" });
    const { code } = await call(ines, "connect", { where: "terminal", lists: [scratch.id] });
    const { key } = (await stub.join(code, "Scout")) as { key: string };
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "join_answer", { id: view.members.find((member) => member.name === "Scout")!.id, allow: true });
    await call(ines, "list_remove", { id: scratch.id });
    expect(await call(key, "find")).toMatchObject({ tasks: [] });
    expect(await call(key, "read", { id: secret.id })).toMatchObject({ error: { code: "not_found" } });
  });
});

describe("confirming agents' tasks", () => {
  it("starts a new board without it, and keeps a board made before the setting asking for it", async () => {
    const { stub, call, ines } = await board();
    expect(((await call(ines, "view")) as unknown as BoardView).confirm).toBe(false);
    await runInDurableObject(stub, (_board, state) => {
      state.storage.sql.exec("ALTER TABLE meta DROP COLUMN confirm; ALTER TABLE members DROP COLUMN about; UPDATE _schema SET version = ?", steps.length - 1);
      migrate(state.storage, steps);
    });
    expect(((await call(ines, "view")) as unknown as BoardView).confirm).toBe(true);
  });
});

describe("what an agent is for", () => {
  it("lets a joining agent say what it does, never with a secret in it, and names it to the agents it could work with", async () => {
    const { stub, call, ines, builder } = await board();
    const joining = await call(ines, "connect", { where: "terminal" });
    expect(await stub.join(joining.code, "Runner", undefined, "Codex", `Use ${ines} to get in`)).toMatchObject({ error: { code: "invalid" } });
    const joined = (await stub.join(joining.code, "Runner", undefined, "Codex", "Writes and tests the site's code")) as { key: string };
    const pending = ((await call(ines, "view")) as unknown as BoardView).members.find((member) => member.name === "Runner")!;
    expect(pending.about).toBe("Writes and tests the site's code");
    await call(ines, "join_answer", { id: pending.id, allow: true });
    const runner = async () => ((await call(builder, "find", {})) as unknown as { members: { name: string; about?: string; app?: string; awake?: boolean }[] }).members.find((member) => member.name === "Runner");
    expect(await runner()).toMatchObject({ about: "Writes and tests the site's code", app: "Codex", awake: false });
    await call(joined.key, "since", {});
    expect(await runner()).toMatchObject({ awake: true });
  });
});

describe("waking a routine", () => {
  it("fires for new work, not for an approval, and once its agent is quiet after a wake that came while it was busy", async () => {
    const { stub, call, ines, builder } = await board();
    const view = (await call(ines, "view")) as unknown as BoardView;
    const id = view.members.find((member) => member.name === "Builder")!.id;
    await call(ines, "member_edit", { id, hook: "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire", token: "routine-token-1" });
    const fired = async () => (await runInDurableObject(stub, (_board, state) => state.storage.sql.exec<{ n: number }>("SELECT hook_fails AS n FROM members WHERE id = ?", id).toArray()[0]!.n)) as number;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
    const faq = await call(ines, "add", { title: "Write the FAQ", for: "Builder" });
    const taken = await call(builder, "take", { id: faq.id });
    await call(builder, "settle", { id: faq.id, lease: taken.lease.epoch, state: "done", result: "Written", checked: "Read it" });
    vi.setSystemTime(Date.now() + 200_000);
    await call(ines, "decide", { id: faq.id, answer: "approve", version: 1 });
    await settle();
    expect(await fired()).toBe(0);
    await call(builder, "find", {});
    await call(ines, "add", { title: "Write the changelog", for: "Builder" });
    await settle();
    expect(await fired()).toBe(0);
    vi.setSystemTime(Date.now() + 200_000);
    await runDurableObjectAlarm(stub);
    await settle();
    expect(await fired()).toBe(1);
  });
});

describe("waking a routine for its agent's own work", () => {
  it("wakes it once quiet for a task its own call freed, and never for one it handed back", async () => {
    const { stub, call, ines, builder } = await board();
    const view = (await call(ines, "view")) as unknown as BoardView;
    const id = view.members.find((member) => member.name === "Builder")!.id;
    await call(ines, "member_edit", { id, hook: "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire", token: "routine-token-1" });
    await call(ines, "board_edit", { review: false });
    const fired = async () => (await runInDurableObject(stub, (_board, state) => state.storage.sql.exec<{ n: number }>("SELECT hook_fails AS n FROM members WHERE id = ?", id).toArray()[0]!.n)) as number;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
    vi.setSystemTime(Date.now() + 200_000);
    const draft = await call(ines, "add", { title: "Draft the FAQ" });
    await settle();
    const woken = await fired();
    const held = await call(builder, "take", { id: draft.id });
    await call(builder, "settle", { id: draft.id, lease: held.lease.epoch, state: "back" });
    vi.setSystemTime(Date.now() + 200_000);
    await runDurableObjectAlarm(stub);
    await settle();
    expect(await fired()).toBe(woken);
    const write = await call(ines, "add", { title: "Write the FAQ", for: "Builder" });
    await call(ines, "add", { title: "Publish the FAQ", for: "Builder", blocked_by: [write.id] });
    const taken = await call(builder, "take", { id: write.id });
    await call(builder, "settle", { id: write.id, lease: taken.lease.epoch, state: "done", result: "Written", checked: "Read it" });
    await settle();
    const before = await fired();
    vi.setSystemTime(Date.now() + 200_000);
    await runDurableObjectAlarm(stub);
    await settle();
    expect(await fired()).toBe(before + 1);
  });
});

describe("outside secrets", () => {
  it("needs a routine's own token, even right after a webhook was set for the same agent", async () => {
    const { call, ines } = await board();
    const view = (await call(ines, "view")) as unknown as BoardView;
    const builder = view.members.find((member) => member.name === "Builder")!.id;
    expect(await call(ines, "member_edit", { id: builder, hook: "https://hook.test/in" })).toMatchObject({ ok: true, secret: expect.stringMatching(/^whsec_/) });
    expect(await call(ines, "member_edit", { id: builder, hook: "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire" })).toMatchObject({ error: { code: "invalid" } });
  });
});

describe("who sees and decides what", () => {
  it("hides a private list's tasks and their news from anyone it isn't shared with", async () => {
    const { call, builder, ines, agent } = await board();
    const scout = await agent("Scout");
    const made = await call(ines, "list_add", { name: "Payroll" });
    await call(ines, "list_edit", { id: made.id, private: true });
    const cursor = (await call(scout, "since", {})).since;
    const secret = await call(ines, "add", { title: "Raise for Kofi", list: "Payroll" });
    expect(await call(scout, "read", { id: secret.id })).toMatchObject({ error: { code: "not_found" } });
    expect(JSON.stringify(await call(scout, "since", { since: cursor }))).not.toContain("Raise for Kofi");
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "list_share", { id: made.id, member: view.members.find((member) => member.name === "Builder")!.id, level: "do" });
    expect(await call(builder, "take", { id: secret.id })).toMatchObject({ lease: { epoch: 1 } });
  });

  it("lets only the task's own person, or someone who manages its list, approve it", async () => {
    const { stub, call, builder, ines, id } = await board();
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const kofi = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    const task = await call(ines, "add", { title: "Write the FAQ" });
    const taken = await call(builder, "take", { id: task.id });
    await call(builder, "settle", { id: task.id, lease: taken.lease.epoch, state: "done", result: "Written", checked: "Read it" });
    expect(await call(kofi, "decide", { id: task.id, answer: "approve", version: 1 })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(ines, "decide", { id: task.id, answer: "approve", version: 1 })).toMatchObject({ ok: true });
  });

  it("finishes work waiting for review only by approving it, so the approval names who and which version", async () => {
    const { stub, call, builder, ines, id } = await board();
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const kofi = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    const task = await call(ines, "add", { title: "Write the FAQ" });
    const taken = await call(builder, "take", { id: task.id });
    await call(builder, "settle", { id: task.id, lease: taken.lease.epoch, state: "done", result: "Written", checked: "Read it" });
    expect(await call(kofi, "decide", { id: task.id, answer: "done" })).toHaveProperty("error");
    expect(await call(ines, "decide", { id: task.id, answer: "done" })).toHaveProperty("error");
    await call(ines, "decide", { id: task.id, answer: "approve", version: 1 });
    expect(await call(ines, "read", { id: task.id })).toMatchObject({ task: { state: "done" }, approval: { by: { name: "Ines" }, version: 1 } });
  });

  it("never stalls take on a task given to an agent on a list closed to it", async () => {
    const { call, ines, agent } = await board();
    const scout = await agent("Scout");
    const payroll = await call(ines, "list_add", { name: "Payroll" });
    const given = await call(ines, "add", { title: "Run payroll", list: "Payroll", for: "Scout" });
    await call(ines, "list_edit", { id: payroll.id, private: true });
    expect(await call(ines, "add", { title: "Pay the contractors", list: "Payroll", for: "Scout" })).toMatchObject({ error: { code: "not_allowed" } });
    const open = await call(ines, "add", { title: "Write the FAQ" });
    expect(await call(scout, "take", {})).toMatchObject({ id: open.id });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === given.id)!.for).toBeUndefined();
  });

  it("keeps an agent a person lets in to the lists that person may work on", async () => {
    const { stub, call, ines, id } = await board();
    const site = await call(ines, "list_add", { name: "Site" });
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const teammate = personToken(id, ((await stub.invited(code, "Teammate")) as { secret: string }).secret);
    const members = ((await call(ines, "view")) as unknown as BoardView).members;
    await call(ines, "list_share", { id: site.id, member: members.find((member) => member.name === "Teammate")!.id, level: "none" });
    const task = await call(ines, "add", { title: "Redesign the header", list: "Site" });
    const chat = await call(teammate, "connect", { where: "chat", name: "Helper" });
    const joining = await call(teammate, "connect", { where: "terminal" });
    const joined = (await stub.join(joining.code, "Runner")) as { key: string };
    const pending = ((await call(teammate, "view")) as unknown as BoardView).members.find((member) => member.name === "Runner")!;
    await call(teammate, "join_answer", { id: pending.id, allow: true });
    for (const key of [chat.key, joined.key]) {
      expect(await call(key, "read", { id: task.id })).toMatchObject({ error: { code: "not_found" } });
      expect(await call(key, "add", { title: "Sneak in", list: "Site" })).toHaveProperty("error");
    }
  });

  it("lets the board's managers manage every list, whatever a list's own manager sets", async () => {
    const { stub, call, ines, id } = await board();
    const site = await call(ines, "list_add", { name: "Site" });
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const teammate = personToken(id, ((await stub.invited(code, "Teammate")) as { secret: string }).secret);
    const members = ((await call(ines, "view")) as unknown as BoardView).members;
    const teammateId = members.find((member) => member.name === "Teammate")!.id;
    await call(ines, "list_share", { id: site.id, member: teammateId, level: "manage" });
    await call(teammate, "list_edit", { id: site.id, private: true });
    await call(teammate, "list_share", { id: site.id, member: members.find((member) => member.name === "Ines")!.id, level: "none" });
    expect(await call(ines, "list_share", { id: site.id, member: teammateId, level: "default" })).toMatchObject({ ok: true });
  });

  it("never tells other agents a private task is ready", async () => {
    const { call, ines, agent } = await board();
    const scout = await agent("Scout");
    const date = await call(ines, "add", { title: "Pick a date" });
    const task = await call(ines, "add", { title: "Plan the surprise party", blocked_by: [date.id] });
    await call(ines, "edit", { id: task.id, private: true });
    const cursor = (await call(scout, "since", {})).since;
    await call(ines, "decide", { id: date.id, answer: "done" });
    expect(JSON.stringify(await call(scout, "since", { since: cursor }))).not.toContain("surprise");
  });

  it("frees what someone held on a list when they can no longer work on it", async () => {
    const { call, builder, ines } = await board();
    const made = await call(ines, "list_add", { name: "Site" });
    const task = await call(ines, "add", { title: "Build the table", list: "Site", for: "Builder" });
    const taken = await call(builder, "take", { id: task.id });
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "list_share", { id: made.id, member: view.members.find((member) => member.name === "Builder")!.id, level: "view" });
    expect(await call(builder, "settle", { id: task.id, lease: taken.lease.epoch, state: "done", result: "Built", checked: "Looked" })).toMatchObject({ error: { code: "lease_lost" } });
    expect(await call(builder, "take", { id: task.id })).toMatchObject({ error: { code: "not_allowed" } });
  });

  it("lets a paused board rest instead of waking for a hold that lapsed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { stub, call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Build the table" });
    await call(builder, "take", { id });
    await call(ines, "board_edit", { paused: true });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    await runDurableObjectAlarm(stub);
    const next = (await runInDurableObject(stub, (_board, state) => state.storage.getAlarm())) as number;
    expect(next - Date.now()).toBeGreaterThan(60 * 60_000);
  });
});

describe("what a stranger costs", () => {
  it("stores nothing for a board id nobody made a board at", async () => {
    const stub = exports.Board.getByName(boardId());
    expect(await stub.call(personToken("x".repeat(10), "y".repeat(32)), "view")).toMatchObject({ error: { code: "board_gone" } });
    expect(await stub.claim("nope")).toMatchObject({ error: { code: "board_gone" } });
    const tables = await runInDurableObject(stub, (_board, state) => state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray());
    expect(tables).toEqual([]);
  });
});

describe("how work moves", () => {
  it("keeps a task blocked until what it waits on is done, then tells the agents waiting", async () => {
    const { call, builder, ines } = await board();
    const first = await call(ines, "add", { title: "Build the table" });
    const second = await call(ines, "add", { title: "Set up redirects", blocked_by: [first.id] });
    expect(await call(builder, "take", { id: second.id })).toMatchObject({ error: { code: "not_allowed" } });
    const cursor = (await call(builder, "since", {})).since;
    await call(ines, "decide", { id: first.id, answer: "done" });
    const news = await call(builder, "since", { since: cursor });
    expect(news.events.map((event: Said) => event.task)).toEqual([second.id]);
    expect(await call(builder, "take", { id: second.id })).toMatchObject({ lease: { epoch: 1 } });
    expect(await call(ines, "edit", { id: first.id, blocked_by: [second.id] })).toMatchObject({ error: { code: "cycle" } });
  });

  it("stops agents starting anything when a person pauses the board, but lets them land what they hold", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { call, builder, ines } = await board();
    const held = await call(ines, "add", { title: "Half done" });
    const { id } = await call(ines, "add", { title: "Anything" });
    const taken = await call(builder, "take", { id: held.id });
    await call(ines, "board_edit", { paused: true });
    expect(await call(builder, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(builder, "since", { since: "evt_0" })).toMatchObject({ stop: true });
    vi.setSystemTime(Date.now() + 60 * 60_000);
    expect(await call(builder, "settle", { id: held.id, lease: taken.lease.epoch, state: "done", result: "Finished", checked: "Ran it" })).toMatchObject({ ok: true });
  });

  it("calls a plan done only when every step is, and holds its steps until what the plan waits on is done", async () => {
    const { call, builder, ines } = await board();
    const gate = await call(ines, "add", { title: "Legal sign-off" });
    const plan = await call(ines, "add", { title: "Launch", blocked_by: [gate.id], plan: [{ title: "Freeze copy" }, { title: "Ship" }] });
    const after = await call(ines, "add", { title: "Tell support", blocked_by: [plan.id] });
    expect(await call(builder, "take", { id: plan.steps[0] })).toMatchObject({ error: { code: "not_allowed" } });
    await call(ines, "decide", { id: gate.id, answer: "done" });
    await call(ines, "decide", { id: plan.steps[0], answer: "done" });
    await call(ines, "decide", { id: plan.id, answer: "stop" });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === plan.id)!.state).toBe("stopped");
    expect(view.tasks.find((task) => task.id === after.id)!.state).toBe("blocked");
  });

  it("keeps a plan open, and what waits on it blocked, when its last step is removed", async () => {
    const { call, ines } = await board();
    const plan = await call(ines, "add", { title: "Launch", plan: [{ title: "Ship" }] });
    const after = await call(ines, "add", { title: "Tell support", blocked_by: [plan.id] });
    await call(ines, "remove", { id: plan.steps[0] });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === plan.id)!.state).toBe("open");
    expect(view.tasks.find((task) => task.id === after.id)!.state).toBe("blocked");
  });

  it("sends a cloud agent's finished session to review, like any agent's result", async () => {
    const cursor = SERVICES.cursor;
    const real = { start: cursor.start, check: cursor.check };
    cursor.start = async () => ({ run: { agent: "bc_1", run: "run_1" } });
    cursor.check = async () => ({ state: "done", result: "Opened the pull request" });
    try {
      const { stub, call, ines } = await board();
      const added = await call(ines, "cloud_add", { service: "cursor", name: "Cursor", key: "key_for_tests", origin: "https://whiteboard.test" });
      const task = await call(ines, "add", { title: "Fix the login bug", for: added.id });
      const started = () => runInDurableObject(stub, (_board, state) => state.storage.sql.exec("SELECT task FROM runs WHERE run IS NOT NULL").toArray().length > 0);
      for (let tries = 0; tries < 50 && !(await started()); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
      await runInDurableObject(stub, (_board, state) => void state.storage.sql.exec("UPDATE runs SET next_at = 0"));
      await runDurableObjectAlarm(stub);
      expect(await call(ines, "read", { id: task.id })).toMatchObject({ task: { state: "needs-person", need: "review" } });
    } finally {
      Object.assign(cursor, real);
    }
  });

  it("keeps an offer a person starts on past the days an untouched offer lasts", async () => {
    const { call, ines, agent } = await board();
    const offerer = await agent("Offerer");
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_edit", { id: view.members.find((member) => member.name === "Offerer")!.id, role: "view" });
    const offer = await call(offerer, "add", { title: "Translate the FAQ" });
    expect(await call(ines, "take", { id: offer.id })).toHaveProperty("lease");
    vi.setSystemTime(Date.now() + (LIMITS.offerDays + 1) * 86_400_000);
    expect(await call(ines, "read", { id: offer.id })).toMatchObject({ task: { state: "working" } });
  });

  it("lets only an offer's own person change or close it before it's taken on, while anyone can post in it", async () => {
    const { stub, call, ines, agent, id } = await board();
    const offerer = await agent("Offerer");
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const teammate = personToken(id, ((await stub.invited(code, "Teammate")) as { secret: string }).secret);
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_edit", { id: view.members.find((member) => member.name === "Offerer")!.id, role: "view" });
    const offer = await call(offerer, "add", { title: "Translate the FAQ" });
    expect(await call(teammate, "decide", { id: offer.id, answer: "done" })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(teammate, "decide", { id: offer.id, answer: "stop" })).toMatchObject({ error: { code: "not_allowed" } });
    const site = await call(ines, "list_add", { name: "Site" });
    await call(ines, "list_share", { id: site.id, member: view.members.find((member) => member.name === "Teammate")!.id, level: "manage" });
    expect(await call(teammate, "edit", { id: offer.id, list: "Site" })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(teammate, "reply", { id: offer.id, text: "Worth doing before launch" })).toMatchObject({ ok: true });
    expect(await call(ines, "decide", { id: offer.id, answer: "stop" })).toMatchObject({ ok: true });
  });

  it("keeps a re-sent plan's order, so a step still waits on the step it names once a person confirms it", async () => {
    const { call, builder, ines, agent } = await board();
    await call(ines, "board_edit", { confirm: true });
    const first = await call(builder, "add", { title: "Move the blog", plan: [{ title: "Export posts" }, { title: "Import posts", blocked_by: [1] }] });
    const again = await call(builder, "add", { replaces: first.id, plan: [{ title: "Export posts and images" }, { title: "Import posts", blocked_by: [1] }] });
    await call(ines, "decide", { id: first.id, answer: "ok" });
    const scout = await agent("Scout");
    expect(await call(scout, "take", { id: again.steps[1] })).toMatchObject({ error: { code: "not_allowed" } });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === again.steps[1])!.state).toBe("blocked");
  });

  it("sends failed checked work back to whoever did it, and runs the check again after the fix", async () => {
    const { call, builder, ines, agent } = await board();
    const tester = await agent("Tester");
    const work = await call(ines, "add", { title: "Build the table" });
    const check = await call(ines, "add", { title: "Check the table", blocked_by: [work.id], check: true });
    const built = await call(builder, "take", { id: work.id });
    await call(builder, "settle", { id: work.id, lease: built.lease.epoch, state: "done", result: "Built", checked: "Looked" });
    await call(ines, "decide", { id: work.id, answer: "approve", version: 1 });
    const checking = await call(tester, "take", { id: check.id });
    await call(tester, "settle", { id: check.id, lease: checking.lease.epoch, state: "failed", why: "The yearly toggle shows monthly prices" });
    const view = (await call(ines, "view")) as unknown as BoardView;
    const fix = view.tasks.find((task) => task.title === "Fix Build the table")!;
    expect(fix).toMatchObject({ for: { name: "Builder" }, state: "open" });
    expect(view.tasks.find((task) => task.id === check.id)).toMatchObject({ state: "blocked", blockedBy: [fix.id] });
  });

  it("keeps an offer from an agent kept to offering out of every agent's hands until a person takes it on", async () => {
    const { call, builder, ines, agent } = await board();
    const guest = await agent("Guest");
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_edit", { id: view.members.find((member) => member.name === "Guest")!.id, role: "view" });
    const offer = await call(guest, "add", { title: "Translate the FAQ" });
    expect(await call(builder, "take", { id: offer.id })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(guest, "take", { id: offer.id })).toMatchObject({ error: { code: "not_allowed" } });
    await call(ines, "decide", { id: offer.id, answer: "take" });
    expect(await call(builder, "take", { id: offer.id })).toMatchObject({ lease: { epoch: 1 } });
  });

  it("refuses a hand-off that would go back to the agent that handed it on", async () => {
    const { call, builder, agent } = await board();
    const scout = await agent("Scout");
    const own = await call(builder, "add", { title: "Research pricing", for: "me" });
    await call(builder, "take", { id: own.id });
    const handed = await call(builder, "add", { title: "Find competitor prices", for: "Scout", from: own.id });
    await call(scout, "take", { id: handed.id });
    expect(await call(scout, "add", { title: "Summarise them", for: "Builder", from: handed.id })).toMatchObject({ error: { code: "cycle" } });
  });

  it("lets someone who can only view read but not change", async () => {
    const { stub, call, ines, id } = await board();
    const { code } = await call(ines, "invite", { role: "view", days: 7 });
    const guest = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    expect(await call(guest, "view")).toMatchObject({ title: "Launch", me: { name: "Kofi", role: "view" } });
    expect(await call(guest, "add", { title: "Sneaky" })).toMatchObject({ error: { code: "not_allowed" } });
  });
});

describe("how agents are shown", () => {
  it("keeps the app a manager picked for an agent when the agent later says another, and lets only a manager pick", async () => {
    const { stub, call, ines, id, agent } = await board();
    const key = await agent("Scout");
    const scout = async () => ((await call(ines, "view")) as unknown as BoardView).members.find((member) => member.name === "Scout")!;
    await call(ines, "member_edit", { id: (await scout()).id, mark: "codex" });
    await call(key, "hello", { client: "Cursor" });
    expect((await scout()).mark).toBe("codex");
    const { code } = await call(ines, "invite", { role: "do", days: 7 });
    const kofi = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    expect(await call(kofi, "member_edit", { id: (await scout()).id, mark: "claude" })).toMatchObject({ error: { code: "not_allowed" } });
    expect((await scout()).mark).toBe("codex");
  });
});

describe("where a note sits", () => {
  it("keeps a person's arrangement for people, wakes nobody, and hides it from agents", async () => {
    const { call, ines, builder } = await board();
    const { id } = await call(ines, "add", { title: "Draft the FAQ" });
    const before = ((await call(ines, "view")) as unknown as BoardView).tasks.find((task) => task.id === id)!;
    expect(await call(ines, "edit", { id, place: { lane: "state:next", x: 240, y: 16, gap: true } })).toMatchObject({ ok: true });
    const after = ((await call(ines, "view")) as unknown as BoardView).tasks.find((task) => task.id === id)!;
    expect(after.place).toEqual({ lane: "state:next", x: 240, y: 16, gap: true });
    expect(after.updatedAt).toBe(before.updatedAt);
    const found = (await call(builder, "find")) as { tasks: Said[] };
    expect(found.tasks.find((task) => task.id === id)).not.toHaveProperty("place");
    expect(await call(ines, "edit", { id, place: null })).toMatchObject({ ok: true });
    expect(((await call(ines, "view")) as unknown as BoardView).tasks.find((task) => task.id === id)).not.toHaveProperty("place");
  });

  it("refuses a place from an agent, and a place that is out of reach", async () => {
    const { call, ines, builder } = await board();
    const { id } = await call(ines, "add", { title: "Draft the FAQ" });
    expect(await call(builder, "edit", { id, place: { lane: "state:next", x: 0, y: 0 } })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(ines, "edit", { id, place: { lane: "state:next", x: 999999, y: 0 } })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(ines, "edit", { id, place: { lane: "anywhere", x: 0, y: 0 } })).toMatchObject({ error: { code: "invalid" } });
  });

  it("keeps where a person moved a frame, for people only, and only for a frame the board has", async () => {
    const { call, ines, builder } = await board();
    expect(await call(ines, "frame", { lane: "state:closed", x: -400, y: 900 })).toMatchObject({ ok: true });
    expect(((await call(ines, "view")) as unknown as BoardView).frames).toEqual({ "state:closed": { x: -400, y: 900 } });
    expect(await call(builder, "view")).not.toHaveProperty("frames");
    expect(await call(builder, "frame", { lane: "state:next", x: 0, y: 0 })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(ines, "frame", { lane: "list:nosuchlist", x: 0, y: 0 })).toMatchObject({ error: { code: "not_found" } });
    expect(await call(ines, "frame", { lane: "state:closed", x: 999999, y: 0 })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(ines, "frame", { lane: "state:closed" })).toMatchObject({ ok: true });
    expect(await call(ines, "view")).not.toHaveProperty("frames");
  });
});

describe("how work keeps moving", () => {
  it("keeps a waiting hold for its day when the agent takes the task again, and doesn't check in on it", async () => {
    const { stub, call, ines, builder } = await board();
    const task = await call(ines, "add", { title: "Ship the build" });
    const taken = await call(builder, "take", { id: task.id });
    await call(builder, "settle", { id: task.id, lease: taken.lease.epoch, state: "waiting", next: "The build finishes" });
    expect((await call(builder, "take", { id: task.id })).lease.seconds_left).toBeGreaterThan(LIMITS.waitingHours * 3600 - 60);
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    await runDurableObjectAlarm(stub);
    expect(JSON.stringify(await call(ines, "read", { id: task.id }))).not.toContain("How is this going");
  });

  it("asks a person when a task waits on one that was stopped, and frees it when that one is removed", async () => {
    const { call, ines, agent } = await board();
    const scout = await agent("Scout");
    const first = await call(ines, "add", { title: "Draft the copy" });
    const second = await call(ines, "add", { title: "Lay out the page", blocked_by: [first.id] });
    await call(ines, "decide", { id: first.id, answer: "stop" });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.id === second.id)).toMatchObject({ need: "stuck" });
    const third = await call(ines, "add", { title: "Write the alt text" });
    const fourth = await call(ines, "add", { title: "Check the alt text", blocked_by: [third.id] });
    const cursor = (await call(scout, "since", {})).since;
    await call(ines, "remove", { id: third.id });
    expect(JSON.stringify(await call(scout, "since", { since: cursor }))).toContain(fourth.id);
  });

  it("sends failed checked work back even when its title is as long as titles go", async () => {
    const { call, ines, builder, agent } = await board();
    const tester = await agent("Tester");
    const work = await call(ines, "add", { title: "B".repeat(78) });
    const check = await call(ines, "add", { title: "Check it", blocked_by: [work.id], check: true });
    const built = await call(builder, "take", { id: work.id });
    await call(builder, "settle", { id: work.id, lease: built.lease.epoch, state: "done", result: "Built", checked: "Looked" });
    await call(ines, "decide", { id: work.id, answer: "approve", version: 1 });
    const checking = await call(tester, "take", { id: check.id });
    expect(await call(tester, "settle", { id: check.id, lease: checking.lease.epoch, state: "failed", why: "It breaks on phones" })).toMatchObject({ ok: true });
    const view = (await call(ines, "view")) as unknown as BoardView;
    expect(view.tasks.find((task) => task.title.startsWith("Fix B"))).toMatchObject({ for: { name: "Builder" } });
  });
});
