import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { personToken } from "../src/shared/contract.ts";

const ORIGIN = "https://whiteboard.test";

type Said = Record<string, any>;

async function http(path: string, init: { method?: string; token?: string; json?: object; form?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...init.headers };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.json) headers["Content-Type"] = "application/json";
  if (init.form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  const response = await exports.default.fetch(`${ORIGIN}${path}`, { method: init.method ?? (init.json || init.form ? "POST" : "GET"), headers, ...(init.json ? { body: JSON.stringify(init.json) } : init.form ? { body: new URLSearchParams(init.form).toString() } : {}) });
  const text = await response.text();
  let body: Said | string = text;
  try {
    body = JSON.parse(text) as Said;
  } catch {
    body = text;
  }
  return { status: response.status, body: body as Said, text };
}

async function rpc(method: string, params: object, token?: string, path = "/mcp") {
  const response = await http(path, { json: { jsonrpc: "2.0", id: 1, method, params }, ...(token ? { token } : {}) });
  return response.body.result as Said;
}

const said = (result: Said) => JSON.parse(result.content[0].text) as Said;

async function agentBoard() {
  const made = await http("/api/v1/boards", { form: { title: "Pricing page launch", name: "Builder" } });
  const key = made.body.key as string;
  const code = (made.body.claim as string).split("/claim/")[1]!.replace("#", ".");
  const claimed = await http("/api/v1/claim", { json: { code, name: "Ines" } });
  return { key, code, person: personToken(claimed.body.id, claimed.body.secret), made: made.body };
}

describe("over HTTP", () => {
  it("lets an agent make a board, hands its person a one-time claim, and reads the board as Markdown", async () => {
    const { key, code, person, made } = await agentBoard();
    expect(made).toMatchObject({ board: expect.stringMatching(/^https:\/\/whiteboard\.test\/b\/[A-Za-z0-9]{10}$/), mcp: `${ORIGIN}/mcp` });
    expect((await http("/api/v1/claim", { json: { code, name: "Mallory" } })).status).toBe(403);
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Write the FAQ section" } });
    const board = await http(`${new URL(made.board).pathname}.md`, { token: key });
    expect(board.text).toContain("# Pricing page launch");
    expect(board.text).toContain(`- Take one: wb_task_take { "id": "${added.body.id}" }`);
    expect((await http(`${new URL(made.board).pathname}.md`)).status).toBe(401);
  });

  it("answers an agent in names and plain words, and a refusal with a code and what to do next", async () => {
    const { key, person } = await agentBoard();
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Write the FAQ section", done_when: "Nine questions are answered" } });
    const found = await http("/api/v1/tasks?ready=true", { token: key });
    expect(found.body.tasks).toEqual([{ id: added.body.id, title: "Write the FAQ section", list: "General", state: "open", added_by: "Ines, a person", ok_by: "Ines", ready: true }]);
    const approve = await http(`/api/v1/tasks/${added.body.id}/decide`, { token: key, json: { answer: "approve" } });
    expect(approve.status).toBe(403);
    expect(approve.body.error).toMatchObject({ code: "not_allowed", next: expect.any(String) });
    expect((await http("/api/v1/tasks")).status).toBe(401);
  });

  it("wakes a waiting agent as soon as a task lands for it", async () => {
    const { key, person } = await agentBoard();
    const start = await http("/api/v1/wait?seconds=0", { token: key });
    const started = Date.now();
    const waiting = http(`/api/v1/wait?since=${start.body.since}&seconds=20`, { token: key });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Check the invoices", for: "Builder" } });
    const woke = await waiting;
    expect(woke.body.events).toMatchObject([{ task: added.body.id }]);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("who an agent says it is", () => {
  it("shows the app an agent names when it joins, and ignores a placeholder left unfilled", async () => {
    const { person } = await agentBoard();
    const join = async (agent: string) => {
      const { body } = await http("/api/v1/agents", { token: person, json: { where: "terminal" } });
      await http("/api/v1/join", { form: { code: body.code, agent } });
    };
    await join("Claude Code");
    await join("<your app's name>");
    const board = await http("/api/v1/board", { token: person });
    const pending = board.body.members.filter((member: Said) => member.status === "pending");
    expect(pending.map((member: Said) => [member.name, member.client, member.mark])).toEqual([
      ["Claude Code", "Claude Code", "claude"],
      ["Agent", undefined, undefined]
    ]);
  });

  it("learns the app from an MCP client's own introduction", async () => {
    const { key, person } = await agentBoard();
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "0.44.0" } }, key);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const board = await http("/api/v1/board", { token: person });
    expect(board.body.members.find((member: Said) => member.kind === "agent")).toMatchObject({ client: "Codex", mark: "codex", name: "Builder" });
  });
});

describe("over MCP", () => {
  it("offers one tool without a key and all ten with one", async () => {
    const { key } = await agentBoard();
    expect((await rpc("tools/list", {})).tools.map((tool: Said) => tool.name)).toEqual(["wb_board_new"]);
    expect((await rpc("tools/list", {}, key)).tools).toHaveLength(10);
    expect(said(await rpc("tools/call", { name: "wb_tasks_find", arguments: {} }))).toMatchObject({ error: { code: "not_allowed" } });
  });

  it("carries a task from added to waiting for review", async () => {
    const { key, person } = await agentBoard();
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Write the FAQ section" } });
    const taken = said(await rpc("tools/call", { name: "wb_task_take", arguments: { id: added.body.id } }, key));
    expect(taken.lease).toMatchObject({ epoch: 1, seconds_left: 900 });
    const settled = await rpc("tools/call", { name: "wb_task_settle", arguments: { id: added.body.id, lease: 1, state: "done", result: "Nine questions answered", checked: "Matches the pricing table" } }, key);
    expect(settled.isError).toBe(false);
    expect(said(settled)).toEqual({ ok: true, now: "Waiting for Ines to review" });
  });

  it("works from a connector address that carries the key, for apps that take nothing else", async () => {
    const { person } = await agentBoard();
    const connector = await http("/api/v1/agents", { token: person, json: { where: "chat", name: "Reviewer" } });
    const tools = await rpc("tools/list", {}, undefined, `/mcp?key=${connector.body.key}`);
    expect(tools.tools).toHaveLength(10);
  });
});
