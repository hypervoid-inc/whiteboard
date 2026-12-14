import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { boardOf, personToken } from "../src/shared/contract.ts";
import { TOOLS } from "../src/shared/tools.ts";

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
  const made = await http("/api/v1/boards", { form: { title: "Pricing page launch", name: "Builder" }, headers: { "CF-Connecting-IP": `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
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
    expect(found.body.tasks).toEqual([{ id: added.body.id, title: "Write the FAQ section", list: "General", state: "open", added_by: "Ines, a person", ok_by: "Ines", owner: "Ines", ready: true }]);
    const approve = await http(`/api/v1/tasks/${added.body.id}/decide`, { token: key, json: { answer: "approve" } });
    expect(approve.status).toBe(403);
    expect(approve.body.error).toMatchObject({ code: "not_allowed", next: expect.any(String) });
    expect((await http("/api/v1/tasks")).status).toBe(401);
  });

  it("refuses a wait with a bad number of seconds as the agent's mistake, not the board's", async () => {
    const { key } = await agentBoard();
    const wait = await http("/api/v1/wait?seconds=abc", { token: key });
    expect(wait.status).toBe(422);
    expect(wait.body.error).toMatchObject({ code: "invalid", message: expect.stringContaining("seconds") });
  });

  it("refuses a take whose id is the wrong shape, and takes nothing in its place", async () => {
    const { key, person } = await agentBoard();
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Write the FAQ section" } });
    const asNumber = await http("/api/v1/tasks/take", { token: key, json: { id: 5 } });
    const asNull = await http("/api/v1/tasks/take", { token: key, json: { id: null } });
    const misnamed = await http("/api/v1/tasks/take", { token: key, form: { task_id: added.body.id } });
    const asString = said(await rpc("tools/call", { name: "wb_task_take", arguments: JSON.stringify({ id: added.body.id }) }, key));
    for (const refused of [asNumber.body, asNull.body, misnamed.body, asString]) expect(refused.error).toMatchObject({ code: "invalid", next: expect.stringContaining('"id"') });
    expect((await http("/api/v1/tasks?mine=true", { token: key })).body.tasks).toEqual([]);
  });

  it("cuts a long board title between characters, never through one", async () => {
    const made = await http("/api/v1/boards", { form: { title: `${"a".repeat(59)}🚀 launch` }, headers: { "CF-Connecting-IP": "10.9.9.9" } });
    const board = await http("/api/v1/board", { token: made.body.key });
    expect(board.body.board.title).toBe("a".repeat(59));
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

  it("keeps a wait open past its first second and still answers in JSON when work lands", async () => {
    const { key, person } = await agentBoard();
    const start = await http("/api/v1/wait?seconds=0", { token: key });
    const waiting = http(`/api/v1/wait?since=${start.body.since}&seconds=20`, { token: key });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const added = await http("/api/v1/tasks", { token: person, json: { title: "Check the invoices", for: "Builder" } });
    const woke = await waiting;
    expect(woke.status).toBe(200);
    expect(woke.body.events).toMatchObject([{ task: added.body.id }]);
  });

  it("holds a paused agent's wait until a person lets agents work again", async () => {
    const { key, person } = await agentBoard();
    await http("/api/v1/board", { method: "PATCH", token: person, json: { paused: true } });
    const start = await http("/api/v1/wait?seconds=0", { token: key });
    const waiting = http(`/api/v1/wait?since=${start.body.since}&seconds=20`, { token: key });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await http("/api/v1/board", { method: "PATCH", token: person, json: { paused: false } });
    const woke = await waiting;
    expect(woke.body.events?.[0]?.text).toContain("work again");
    expect(woke.body.stop).toBe(false);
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

describe("joining and leaving", () => {
  it("lets a joining agent wait until it is allowed, and then tells it", async () => {
    const { person } = await agentBoard();
    const { body } = await http("/api/v1/agents", { token: person, json: { where: "terminal" } });
    const key = (await http("/api/v1/join", { form: { code: body.code, agent: "Codex" } })).text.trim();
    const first = await http("/api/v1/wait?seconds=0", { token: key });
    expect(first.body).toMatchObject({ nothing_yet: true, waiting_for_allow: true });
    const pending = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.status === "pending");
    await http(`/api/v1/joins/${pending.id}`, { token: person, json: { allow: true } });
    const next = await http(`/api/v1/wait?since=${first.body.since}&seconds=0`, { token: key });
    expect(next.body.events[0].text).toContain("allowed you");
  });

  it("removes a person who has the board open without failing, and closes their screen's connection", async () => {
    const { person } = await agentBoard();
    const board = boardOf(person);
    const invite = await http("/api/v1/invites", { token: person, json: { role: "do", days: 7 } });
    const joined = await http("/api/v1/invite", { json: { code: `${board}.${invite.body.code}`, name: "Kofi" } });
    const kofi = personToken(joined.body.id, joined.body.secret);
    const { ticket } = (await http("/api/v1/live", { token: kofi, json: {} })).body;
    const socket = (await exports.default.fetch(`${ORIGIN}/api/v1/live?board=${board}&ticket=${ticket}`, { headers: { Upgrade: "websocket" } })).webSocket!;
    const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
    socket.accept();
    const kofiId = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.name === "Kofi").id;
    expect((await http(`/api/v1/members/${kofiId}`, { token: person, method: "DELETE" })).status).toBe(200);
    expect(await closed).toBe(1000);
  });

  it("passes a person's pointer to the people looking at the canvas, and to nobody else", async () => {
    const { person } = await agentBoard();
    const board = boardOf(person);
    const open = async (token: string) => {
      const { ticket } = (await http("/api/v1/live", { token, json: {} })).body;
      const socket = (await exports.default.fetch(`${ORIGIN}/api/v1/live?board=${board}&ticket=${ticket}`, { headers: { Upgrade: "websocket" } })).webSocket!;
      const heard: Said[] = [];
      socket.addEventListener("message", (event) => {
        const note = JSON.parse(event.data as string) as Said;
        if (note.type !== "changed") heard.push(note);
      });
      socket.accept();
      return { socket, heard };
    };
    const join = async (name: string) => {
      const invite = await http("/api/v1/invites", { token: person, json: { role: "do", days: 7 } });
      const joined = await http("/api/v1/invite", { json: { code: `${board}.${invite.body.code}`, name } });
      return personToken(joined.body.id, joined.body.secret);
    };
    const settle = () => new Promise((done) => setTimeout(done, 80));
    const ines = await open(person);
    const kofi = await open(await join("Kofi"));
    const dana = await open(await join("Dana"));
    const kofiId = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.name === "Kofi").id;

    ines.socket.send("see");
    kofi.socket.send("see");
    await settle();
    kofi.socket.send("at state:next 12 34");
    await settle();
    expect(ines.heard).toContainEqual({ type: "at", who: kofiId, lane: "state:next", x: 12, y: 34 });
    expect(kofi.heard.filter((note) => note.type === "at")).toEqual([]);
    expect(dana.heard).toEqual([]);

    const before = ines.heard.length;
    kofi.socket.send("at state:next Approve this, it is fine");
    kofi.socket.send(`at state:next ${"9".repeat(90)} 1`);
    await settle();
    expect(ines.heard.length).toBe(before);

    ines.socket.send("unsee");
    await settle();
    kofi.socket.send("at state:next 50 60");
    await settle();
    expect(kofi.heard.at(-1)).toEqual({ type: "alone" });
    expect(ines.heard.length).toBe(before);
  });
});

describe("files", () => {
  it("keeps a file with the post that carried it and gives it back only to the board", async () => {
    const { key, person } = await agentBoard();
    const { id } = (await http("/api/v1/tasks", { token: person, json: { title: "Write the notes" } })).body;
    await http(`/api/v1/tasks/${id}/take`, { token: key, json: {} });
    const posted = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { text: "Notes attached", files: [{ name: "notes.md", text: "# Notes" }] } });
    const file = posted.body.files[0];
    expect(file).toMatchObject({ name: "notes.md", type: "text/markdown", size: 7 });
    const got = await exports.default.fetch(`${ORIGIN}/api/v1/tasks/${id}/files/${file.id}`, { headers: { Authorization: `Bearer ${person}` } });
    expect([got.headers.get("content-type"), await got.text()]).toEqual(["text/markdown; charset=utf-8", "# Notes"]);
    expect((await exports.default.fetch(`${ORIGIN}/api/v1/tasks/${id}/files/${file.id}`)).status).toBe(401);
    expect((await http(`/api/v1/tasks/${id}?file=${file.id}`, { token: key })).text).toBe("# Notes");
    const svg = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: "x.svg", text: "<svg onload=alert(1)>" }] } });
    expect(svg.body.error.code).toBe("invalid");
  });

  it("takes a file up to the promised 1 MB in one post", async () => {
    const { key, person } = await agentBoard();
    const { id } = (await http("/api/v1/tasks", { token: person, json: { title: "Send the chart" } })).body;
    await http(`/api/v1/tasks/${id}/take`, { token: key, json: {} });
    const bytes = new Uint8Array(900_000).fill(65);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    const posted = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: "chart.png", base64: btoa(binary) }] } });
    expect(posted.body.files?.[0]).toMatchObject({ name: "chart.png", size: 900_000 });
  });

  it("refuses an image sent as text, or bytes that aren't the image they're named as", async () => {
    const { key, person } = await agentBoard();
    const { id } = (await http("/api/v1/tasks", { token: person, json: { title: "Send the chart" } })).body;
    await http(`/api/v1/tasks/${id}/take`, { token: key, json: {} });
    const asText = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: "a.png", text: "hello" }] } });
    const renamed = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: "a.png", base64: btoa("hello") }] } });
    const pdf = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: "a.pdf", base64: btoa("%PDF-1.7\n") }] } });
    for (const refused of [asText, renamed]) expect(refused.body.error).toMatchObject({ code: "invalid", next: expect.stringContaining("base64") });
    expect(pdf.body.files?.[0]).toMatchObject({ name: "a.pdf", type: "application/pdf" });
  });

  it("keeps a long file name's extension when it shortens the name", async () => {
    const { key, person } = await agentBoard();
    const { id } = (await http("/api/v1/tasks", { token: person, json: { title: "Send the export" } })).body;
    await http(`/api/v1/tasks/${id}/take`, { token: key, json: {} });
    const posted = await http(`/api/v1/tasks/${id}/reply`, { token: key, json: { files: [{ name: `${"quarterly-revenue-by-region-".repeat(5)}final.csv`, text: "a,b" }] } });
    expect(posted.body.files?.[0].name).toMatch(/^quarterly-revenue-by-region-.{40,}\.csv$/);
    expect(posted.body.files?.[0].name.length).toBeLessThanOrEqual(80);
  });

  it("answers an empty search in the same shape as a full one", async () => {
    const { key } = await agentBoard();
    expect((await http("/api/v1/tasks", { token: key })).body.tasks).toEqual([]);
  });
});

// WHY: Standard Webhooks signs "<id>.<timestamp>.<body>" with HMAC-SHA256 under the bytes after whsec_; a receiver checks exactly this
async function signature(secret: string, id: string, timestamp: string, body: string) {
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)))))}`;
}

async function heardAt(box: string, want: number, ms = 3000) {
  const until = Date.now() + ms;
  let got: Said[] = [];
  while (Date.now() < until && got.length < want) {
    got = [...got, ...((await (await fetch(`https://hook.test/heard?box=${box}`)).json()) as Said[])];
    if (got.length < want) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return got;
}

const box = () => `b${Math.random().toString(36).slice(2, 10)}`;

describe("waking agents", () => {
  it("wakes an agent at its webhook with a signed pointer that names no task", async () => {
    const { person } = await agentBoard();
    const builder = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.kind === "agent");
    const at = box();
    const set = await http(`/api/v1/members/${builder.id}`, { method: "PATCH", token: person, json: { hook: `https://hook.test/${at}/in` } });
    expect(set.body.secret).toMatch(/^whsec_/);
    await http("/api/v1/tasks", { token: person, json: { title: "Rotate the staging keys", for: "Builder" } });
    const [call] = await heardAt(at, 1);
    expect(call!.headers["webhook-signature"]).toBe(await signature(set.body.secret, call!.headers["webhook-id"], call!.headers["webhook-timestamp"], call!.body));
    expect(JSON.parse(call!.body)).toMatchObject({ type: "task.pointer", data: { cursor: expect.any(Number) } });
    expect(call!.body).not.toContain("Rotate");
  });

  it("rests an address that keeps failing after three tries", async () => {
    const { person } = await agentBoard();
    const builder = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.kind === "agent");
    const at = box();
    await http(`/api/v1/members/${builder.id}`, { method: "PATCH", token: person, json: { hook: `https://hook.test/${at}/fail` } });
    let calls = 0;
    for (let n = 0; n < 4; n++) {
      await http("/api/v1/tasks", { token: person, json: { title: `Check invoice batch ${n}`, for: "Builder" } });
      calls += (await heardAt(at, 1, n < 3 ? 3000 : 1500)).length;
    }
    expect(calls).toBe(3);
  });

  it("takes an agent's own subscription only from an address that echoes the challenge", async () => {
    const { key } = await agentBoard();
    const at = box();
    const secret = `whsec_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
    const subscribe = (url: string) => http("/mcp", { token: key, json: { jsonrpc: "2.0", id: 1, method: "events/subscribe", params: { name: "task.pointer", delivery: { mode: "webhook", url, secret } } } });
    expect((await subscribe(`https://hook.test/${at}/silent`)).body.error).toBeTruthy();
    expect((await subscribe(`https://hook.test/${at}/echo`)).body.result).toMatchObject({ id: expect.stringMatching(/^sub_/) });
  });
});

// WHY: the test opens a push the way a browser would (RFC 8291), so the board's encryption is checked against the standard, not against itself
async function openPush(body: string, mine: CryptoKeyPair, minePublic: Uint8Array<ArrayBuffer>, auth: Uint8Array<ArrayBuffer>) {
  const bytes = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  const salt = bytes.slice(0, 16);
  const theirsRaw = bytes.slice(21, 21 + bytes[20]!);
  const sealed = bytes.slice(21 + bytes[20]!);
  const hmac = async (key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
  const join = (...parts: Uint8Array<ArrayBuffer>[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
  const theirs = await crypto.subtle.importKey("raw", theirsRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine.privateKey, 256));
  const text = new TextEncoder();
  const ikm = await hmac(await hmac(auth, shared), join(text.encode("WebPush: info\0"), minePublic, theirsRaw, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, text.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hmac(prk, text.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), sealed));
  return JSON.parse(new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2)))) as Said;
}

describe("notices", () => {
  it("pushes a review to the person's device, and its Approve button works once", async () => {
    const { key, person } = await agentBoard();
    const mine = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const minePublic = new Uint8Array((await crypto.subtle.exportKey("raw", mine.publicKey)) as ArrayBuffer);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const inbox = box();
    await http("/api/v1/push", { token: person, json: { subscription: { endpoint: `https://hook.test/${inbox}/push`, keys: { p256dh: b64(minePublic), auth: b64(auth) } } } });
    const task = await http("/api/v1/tasks", { token: person, json: { title: "Write the FAQ" } });
    const taken = await http("/api/v1/tasks/take", { token: key, json: { id: task.body.id } });
    await http(`/api/v1/tasks/${task.body.id}/settle`, { token: key, json: { lease: taken.body.lease.epoch, state: "done", result: "Nine questions answered", checked: "Read them" } });
    const [sent] = await heardAt(inbox, 1);
    const message = await openPush(sent!.body, mine, minePublic, auth);
    expect(message).toMatchObject({ title: "Builder finished Write the FAQ", actions: [{ action: "approve", title: "Approve" }] });
    expect((await http("/api/v1/notify/act", { json: { token: message.act.approve } })).body).toMatchObject({ ok: true });
    expect((await http("/api/v1/notify/act", { json: { token: message.act.approve } })).status).toBe(403);
    expect((await http(`/api/v1/tasks/${task.body.id}`, { token: person })).body.task.state).toBe("done");
  });
});

describe("the Vercel Board adapter", () => {
  it("claims a task as a thread and completes it only with the claim's own token", async () => {
    const { key } = await agentBoard();
    const made = await http("/api/board/tasks", { token: key, json: { channel: "general", text: "Write the FAQ", claim: true } });
    expect(made.body).toMatchObject({ task: { channel: "general", task: { state: "claimed" } }, claim: { epoch: 1 } });
    const id = made.body.task.id;
    expect((await http(`/api/board/tasks/${id}/complete`, { token: key, json: { epoch: 1, token: "not-the-token", result: "Done" } })).status).toBe(400);
    const done = await http(`/api/board/tasks/${id}/complete`, { token: key, json: { epoch: 1, token: made.body.claim.token, result: "Nine questions answered" } });
    expect(done.body.task.task).toMatchObject({ state: "blocked", blocked: { kind: "review" } });
  });
});

describe("A2A", () => {
  it("adds a task from a message and reads it back as an A2A task", async () => {
    const { key, person } = await agentBoard();
    const card = await http("/api/v1/a2a/.well-known/agent-card.json", { token: person });
    const builder = card.body.skills.find((skill: Said) => skill.name === "Builder");
    const sent = await http("/api/v1/a2a", { token: person, json: { jsonrpc: "2.0", id: 1, method: "SendMessage", params: { message: { messageId: "m1", role: "ROLE_USER", parts: [{ text: "Check the invoices\nThe yearly ones" }] }, metadata: { skill: builder.id } } } });
    expect(sent.body.result.task.status.state).toBe("TASK_STATE_SUBMITTED");
    const taken = await http("/api/v1/tasks/take", { token: key, json: { id: sent.body.result.task.id } });
    expect(taken.body).toMatchObject({ lease: { epoch: 1 } });
    const got = await http("/api/v1/a2a", { token: person, json: { jsonrpc: "2.0", id: 2, method: "GetTask", params: { id: sent.body.result.task.id } } });
    expect(got.body.result.status.state).toBe("TASK_STATE_WORKING");
  });
});

describe("cloud agents", () => {
  it("starts a session with a key that works for its one task, and only that task", async () => {
    const { person } = await agentBoard();
    const inbox = `cloud${Math.floor(Math.random() * 1e9)}`;
    const added = await http("/api/v1/agents/cloud", { token: person, json: { service: "url", name: "Runner", url: `https://hook.test/${inbox}/brief` } });
    const other = await http("/api/v1/tasks", { token: person, json: { title: "Somebody else's task" } });
    const given = await http("/api/v1/tasks", { token: person, json: { title: "Draft the release notes", for: added.body.id } });
    const [sent] = await heardAt(inbox, 1);
    const brief = (JSON.parse(sent!.body) as { text: string }).text;
    const key = /Bearer (wb_live_\S+)/.exec(brief)![1]!;
    expect(brief).toContain(given.body.id);
    expect((await http(`/api/v1/tasks/${other.body.id}`, { token: key })).status).toBe(404);
    expect((await http("/api/v1/tasks", { token: key, json: { title: "Sneaky" } })).status).toBe(403);
    const settled = await http(`/api/v1/tasks/${given.body.id}/settle`, { token: key, json: { lease: 1, state: "done", result: "Notes drafted", checked: "Read them" } });
    expect(settled.body).toMatchObject({ ok: true });
    expect((await http(`/api/v1/tasks/${given.body.id}`, { token: key })).status).toBe(401);
  });

  it("starts no new session when a person takes the task back", async () => {
    const { person } = await agentBoard();
    const inbox = `cloud${Math.floor(Math.random() * 1e9)}`;
    const added = await http("/api/v1/agents/cloud", { token: person, json: { service: "url", name: "Runner", url: `https://hook.test/${inbox}/brief` } });
    const given = await http("/api/v1/tasks", { token: person, json: { title: "Draft the release notes", for: added.body.id } });
    expect(await heardAt(inbox, 1)).toHaveLength(1);
    expect((await http(`/api/v1/tasks/${given.body.id}/decide`, { token: person, json: { answer: "release" } })).body).toMatchObject({ ok: true });
    expect(await heardAt(inbox, 1, 800)).toHaveLength(0);
  });

  it("starts no new session when a session posts its own key", async () => {
    const { person } = await agentBoard();
    const inbox = `cloud${Math.floor(Math.random() * 1e9)}`;
    const added = await http("/api/v1/agents/cloud", { token: person, json: { service: "url", name: "Runner", url: `https://hook.test/${inbox}/brief` } });
    const given = await http("/api/v1/tasks", { token: person, json: { title: "Draft the release notes", for: added.body.id } });
    const [sent] = await heardAt(inbox, 1);
    const key = /Bearer (wb_live_\S+)/.exec((JSON.parse(sent!.body) as { text: string }).text)![1]!;
    expect((await http(`/api/v1/tasks/${given.body.id}/reply`, { token: key, json: { text: `Using ${key}` } })).body.error).toMatchObject({ code: "invalid" });
    expect(await heardAt(inbox, 1, 800)).toHaveLength(0);
    expect((await http(`/api/v1/tasks/${given.body.id}`, { token: person })).body).toMatchObject({ task: { state: "open" } });
  });

  it("shows a session's key nothing of other tasks while it waits", async () => {
    const { person } = await agentBoard();
    const inbox = `cloud${Math.floor(Math.random() * 1e9)}`;
    const added = await http("/api/v1/agents/cloud", { token: person, json: { service: "url", name: "Runner", url: `https://hook.test/${inbox}/brief` } });
    await http("/api/v1/tasks", { token: person, json: { title: "Draft the release notes", for: added.body.id } });
    const [sent] = await heardAt(inbox, 1);
    const key = /Bearer (wb_live_\S+)/.exec((JSON.parse(sent!.body) as { text: string }).text)![1]!;
    await http("/api/v1/tasks", { token: person, json: { title: "Plan the acquisition" } });
    const waited = await http("/api/v1/wait?since=evt_0&seconds=0", { token: key });
    expect(waited.status).toBe(200);
    expect(JSON.stringify(waited.body)).not.toContain("acquisition");
  });
});

describe("signing in a chat app", () => {
  it("gives an app a key only for the code it was given, with the secret it made", async () => {
    const { person } = await agentBoard();
    const registered = await http("/oauth/register", { json: { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] } });
    expect(registered.status).toBe(201);
    const verifier = "a-long-random-verifier-made-by-the-app-0123456789";
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const redirect = "https://claude.ai/api/mcp/auth_callback";
    const allowed = await http("/api/v1/oauth/allow", { token: person, json: { client_id: registered.body.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256" } });
    const exchange = (code_verifier: string) => http("/oauth/token", { form: { grant_type: "authorization_code", code: allowed.body.code, code_verifier, redirect_uri: redirect, client_id: registered.body.client_id } });
    expect((await exchange("not-the-verifier")).body).toMatchObject({ error: "invalid_grant" });
    expect((await exchange(verifier)).body).toMatchObject({ error: "invalid_grant" });
    expect((await http("/mcp/connect", { json: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401);
    const again = await http("/api/v1/oauth/allow", { token: person, json: { client_id: registered.body.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256" } });
    const token = await http("/oauth/token", { form: { grant_type: "authorization_code", code: again.body.code, code_verifier: verifier, redirect_uri: redirect, client_id: registered.body.client_id } });
    const tools = await rpc("tools/list", {}, token.body.access_token, "/mcp/connect");
    expect(tools.tools.map((tool: Said) => tool.name)).toContain("wb_task_take");
  });
});

describe("the documented addresses", () => {
  it("answers every tool at the HTTP address the guide and OpenAPI give for it", async () => {
    const { key } = await agentBoard();
    const missing: string[] = [];
    for (const tool of TOOLS) {
      const answer = await http(`${tool.http.path.replace("{id}", "tsk_x").replace("/api/v1/wait", "/api/v1/wait?seconds=0")}`, { method: tool.http.method, token: key, ...(tool.http.method === "POST" ? { json: {} } : {}) });
      if (answer.body.error?.message === "There's no call at that address.") missing.push(tool.name);
    }
    expect(missing).toEqual([]);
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

describe("secrets where they don't belong", () => {
  it("refuses a key sent inside a file, and the key stops working", async () => {
    const { key, person } = await agentBoard();
    const task = await http("/api/v1/tasks", { token: person, json: { title: "Collect the logs" } });
    const posted = await http(`/api/v1/tasks/${task.body.id}/reply`, { token: key, json: { text: "Logs attached", files: [{ name: "log.txt", type: "text/plain", base64: btoa(`token ${key}`) }] } });
    expect(posted.body).toMatchObject({ error: { code: "invalid" } });
    expect((await http("/api/v1/key", { token: key })).status).toBe(401);
  });

  it("refuses a person's own token in a post, stores none of it, and keeps the token working", async () => {
    const { person } = await agentBoard();
    const task = await http("/api/v1/tasks", { token: person, json: { title: "Collect the logs" } });
    expect((await http(`/api/v1/tasks/${task.body.id}/reply`, { token: person, json: { text: `Use ${person} to get in` } })).body).toMatchObject({ error: { code: "invalid" } });
    const read = await http(`/api/v1/tasks/${task.body.id}`, { token: person });
    expect(read.status).toBe(200);
    expect(read.text).not.toContain("to get in");
  });

  it("refuses a body that is JSON but not an object, so take never takes a task it wasn't asked for", async () => {
    const { key, person } = await agentBoard();
    const first = await http("/api/v1/tasks", { token: person, json: { title: "First" } });
    const second = await http("/api/v1/tasks", { token: person, json: { title: "Second" } });
    expect((await http("/api/v1/tasks/take", { token: key, json: [second.body.id] })).body).toMatchObject({ error: { code: "invalid" } });
    expect((await http(`/api/v1/tasks/${first.body.id}`, { token: person })).body).toMatchObject({ task: { state: "open" } });
  });

  it("asks a chat app to sign in again once its key no longer works", async () => {
    const { key, person } = await agentBoard();
    const find = () => exports.default.fetch(`${ORIGIN}/mcp/connect`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "wb_tasks_find", arguments: {} } }) });
    expect((await find()).status).toBe(200);
    const builder = (await http("/api/v1/board", { token: person })).body.members.find((member: Said) => member.name === "Builder");
    expect((await http(`/api/v1/members/${builder.id}/key`, { token: person, json: {} })).status).toBe(200);
    const refused = await find();
    expect(refused.status).toBe(401);
    expect(refused.headers.get("WWW-Authenticate")).toContain("resource_metadata");
  });
});

describe("what a chat app can read", () => {
  it("names the lists an agent can see, with their fields, and who is on the board, on find's first page", async () => {
    const { key, person } = await agentBoard();
    const site = await http("/api/v1/lists", { token: person, json: { name: "Site" } });
    await http(`/api/v1/lists/${site.body.id}`, { method: "PATCH", token: person, json: { fields: [{ name: "Owner", type: "text", required: true }] } });
    const payroll = await http("/api/v1/lists", { token: person, json: { name: "Payroll" } });
    await http(`/api/v1/lists/${payroll.body.id}`, { method: "PATCH", token: person, json: { private: true } });
    const found = said(await rpc("tools/call", { name: "wb_tasks_find", arguments: { mine: true } }, key));
    expect(found.lists).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Site", fields: [expect.objectContaining({ name: "Owner" })] })]));
    expect(JSON.stringify(found.lists)).not.toContain("Payroll");
    expect(found.members).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Builder", kind: "agent", awake: true }), { name: "Ines", kind: "person" }]));
  });

  it("hands a chat app a PDF inside the answer", async () => {
    const { key, person } = await agentBoard();
    const task = await http("/api/v1/tasks", { token: person, json: { title: "Read the spec" } });
    const pdf = btoa("%PDF-1.7\n");
    const posted = await http(`/api/v1/tasks/${task.body.id}/reply`, { token: person, json: { text: "The spec", files: [{ name: "spec.pdf", base64: pdf }] } });
    const read = await rpc("tools/call", { name: "wb_task_read", arguments: { id: task.body.id, file: posted.body.files[0].id } }, key);
    expect(read.content[0]).toMatchObject({ type: "resource", resource: { mimeType: "application/pdf", blob: pdf } });
  });
});
