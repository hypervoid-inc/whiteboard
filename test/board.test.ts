import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_PREFIX, personToken, type BoardView, type TaskDetail } from "../src/shared/contract.ts";
import { boardId } from "../src/worker/ids.ts";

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

  it("stops a removed agent's key", async () => {
    const { call, ines, agent } = await board();
    const scout = await agent("Scout");
    const view = (await call(ines, "view")) as unknown as BoardView;
    await call(ines, "member_remove", { id: view.members.find((member) => member.name === "Scout")!.id });
    expect(await call(scout, "find")).toMatchObject({ error: { code: "key_revoked" } });
  });
});

describe("what an agent may do", () => {
  it("holds a task an agent added until a person OKs it, except for the agent that added it", async () => {
    const { call, builder, ines, agent } = await board();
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

  it("refuses a post that contains a key and stops that key", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Deploy" });
    expect(await call(builder, "reply", { id, text: `use ${builder} to deploy` })).toMatchObject({ error: { code: "invalid" } });
    expect(await call(builder, "find")).toMatchObject({ error: { code: "key_revoked" } });
    const detail = (await call(ines, "read", { id })) as unknown as TaskDetail;
    expect(detail.posts.map((post) => post.text).join(" ")).not.toContain(KEY_PREFIX);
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

  it("lets someone who can only view read but not change", async () => {
    const { stub, call, ines, id } = await board();
    const { code } = await call(ines, "invite", { role: "view", days: 7 });
    const guest = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    expect(await call(guest, "view")).toMatchObject({ title: "Launch", me: { name: "Kofi", role: "view" } });
    expect(await call(guest, "add", { title: "Sneaky" })).toMatchObject({ error: { code: "not_allowed" } });
  });
});
