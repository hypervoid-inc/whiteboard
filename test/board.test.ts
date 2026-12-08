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
    await call(ines, "decide", { id, answer: "approve" });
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

  it("stops agents when a person pauses the board", async () => {
    const { call, builder, ines } = await board();
    const { id } = await call(ines, "add", { title: "Anything" });
    await call(ines, "board_edit", { paused: true });
    expect(await call(builder, "take", { id })).toMatchObject({ error: { code: "not_allowed" } });
    expect(await call(builder, "since", { since: "evt_0" })).toMatchObject({ stop: true });
  });

  it("lets someone who can only view read but not change", async () => {
    const { stub, call, ines, id } = await board();
    const { code } = await call(ines, "invite", { role: "view", days: 7 });
    const guest = personToken(id, ((await stub.invited(code, "Kofi")) as { secret: string }).secret);
    expect(await call(guest, "view")).toMatchObject({ title: "Launch", me: { name: "Kofi", role: "view" } });
    expect(await call(guest, "add", { title: "Sneaky" })).toMatchObject({ error: { code: "not_allowed" } });
  });
});
