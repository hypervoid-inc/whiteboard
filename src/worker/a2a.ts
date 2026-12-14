import { Hono, type Context } from "hono";
import { LIMITS, isRefusal, type BoardView, type State, type TaskDetail } from "../shared/contract.ts";
import { isRecord } from "./input.ts";
import { NO_KEY, acted, bearer, call } from "./service.ts";

// WHY: an A2A client works a board with a key, the way an agent does: the card lists the board's agents and "your person" as skills, SendMessage adds a task for one of them (or replies when it names a task), and GetTask reads one
const PROTOCOL = "1.0";
const BODY_MOST = 64 * 1024;
const TASK_NOT_FOUND = -32001;
const UNSUPPORTED = -32004;
const CONTENT_TYPE = -32005;
const VERSION_UNSUPPORTED = -32009;

const STATES: Record<State, string> = {
  open: "TASK_STATE_SUBMITTED",
  blocked: "TASK_STATE_SUBMITTED",
  working: "TASK_STATE_WORKING",
  "needs-person": "TASK_STATE_INPUT_REQUIRED",
  done: "TASK_STATE_COMPLETED",
  failed: "TASK_STATE_FAILED",
  stopped: "TASK_STATE_CANCELED"
};

const LEFT_OUT = new Set(["SendStreamingMessage", "ListTasks", "CancelTask", "SubscribeToTask", "CreateTaskPushNotificationConfig", "GetTaskPushNotificationConfig", "ListTaskPushNotificationConfigs", "DeleteTaskPushNotificationConfig", "GetExtendedAgentCard"]);

type C = Context<{ Bindings: Env }>;
type Id = string | number | null;

const rpc = (id: Id, body: object, status = 200) => Response.json({ jsonrpc: "2.0", id, ...body }, { status, headers: { "Cache-Control": "no-store" } });
const fault = (id: Id, code: number, message: string, data?: object) => rpc(id, { error: { code, message, ...(data ? { data } : {}) } });
const ctxOf = (c: C) => c.executionCtx as unknown as ExecutionContext;

function taskOf(detail: TaskDetail) {
  const row = detail.task;
  const said = detail.result?.text ?? detail.ask?.question ?? detail.posts.findLast((post) => post.kind !== "line")?.text;
  const done = row.state === "done";
  return {
    id: row.id,
    contextId: row.id,
    status: { state: STATES[row.state], ...(said ? { message: { messageId: `${row.id}-status`, role: "ROLE_AGENT", taskId: row.id, contextId: row.id, parts: [{ text: said }] } } : {}), timestamp: new Date(row.updatedAt).toISOString() },
    ...(done && detail.result ? { artifacts: [{ artifactId: `${row.id}-result`, name: "Result", parts: [{ text: detail.result.text }] }] } : {})
  };
}

async function read(ctx: ExecutionContext, token: string, id: string): Promise<{ task: ReturnType<typeof taskOf> } | { error: { code: number; message: string; data?: object } }> {
  const got = await call(ctx, token, "read", { id });
  if (isRefusal(got)) return { error: { code: got.error.code === "not_found" ? TASK_NOT_FOUND : -32602, message: got.error.message, data: got.error } };
  return { task: taskOf(got as TaskDetail) };
}

export const a2a = new Hono<{ Bindings: Env }>()
  .get("/.well-known/agent-card.json", async (c) => {
    const token = bearer(c.req.raw);
    if (!token) return Response.json(NO_KEY, { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="whiteboard"' } });
    const view = await call(ctxOf(c), token, "view", {});
    if (isRefusal(view)) return Response.json(view, { status: 403 });
    const board = view as BoardView;
    const origin = new URL(c.req.url).origin;
    const agents = board.members.filter((member) => member.kind === "agent" && member.status === "active" && member.id !== board.me.id);
    return c.json(
      {
        name: board.title,
        description: `A Whiteboard board. Send a message to add a task: its first line is the title and the rest its first post. Put a skill id in the request's metadata as skill to give it to that agent, or to person for a decision only a person makes. Read it again with GetTask.`,
        supportedInterfaces: [{ url: `${origin}/api/v1/a2a`, protocolBinding: "JSONRPC", protocolVersion: PROTOCOL }],
        provider: { organization: "Construct Computer", url: origin },
        version: "1.0.0",
        documentationUrl: `${origin}/skill.md`,
        capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
        securitySchemes: { key: { httpAuthSecurityScheme: { scheme: "Bearer", description: "Your Whiteboard key" } } },
        securityRequirements: [{ schemes: { key: { list: [] } } }],
        defaultInputModes: ["text/plain"],
        defaultOutputModes: ["text/plain"],
        skills: [...agents.map((agent) => ({ id: agent.id, name: agent.name, description: `Give ${agent.name} a task`, tags: ["whiteboard", "tasks"] })), { id: "person", name: "Your person", description: "Leave a decision for the person who manages the board", tags: ["whiteboard", "decision"] }]
      },
      200,
      { "Cache-Control": "private, max-age=300" }
    );
  })
  .post("/", async (c) => {
    const text = await c.req.text();
    if (text.length > BODY_MOST) return fault(null, -32600, `Send at most ${BODY_MOST / 1024} KB.`);
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return fault(null, -32700, "That isn't JSON.");
    }
    if (!isRecord(message) || typeof message.method !== "string") return fault(null, -32600, "That isn't a JSON-RPC request.");
    const id: Id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
    const version = c.req.header("a2a-version");
    if (version && !version.split(",").some((one) => one.trim().startsWith("1."))) return fault(id, VERSION_UNSUPPORTED, `Whiteboard speaks A2A ${PROTOCOL}.`, { supported: [PROTOCOL] });
    const token = bearer(c.req.raw);
    if (!token) return rpc(id, { error: { code: -32600, message: NO_KEY.error.message, data: NO_KEY.error } }, 401);
    const params = isRecord(message.params) ? message.params : {};
    const ctx = ctxOf(c);
    if (message.method === "GetTask") {
      if (typeof params.id !== "string" || !/^tsk_[a-z0-9]{1,20}$/.test(params.id)) return fault(id, -32602, "Send the task's id, exactly as the board gave it.");
      const got = await read(ctx, token, params.id);
      return "task" in got ? rpc(id, { result: got.task }) : rpc(id, got);
    }
    if (message.method === "SendMessage") {
      const sent = isRecord(params.message) ? params.message : null;
      const parts = sent && Array.isArray(sent.parts) ? sent.parts : [];
      if (parts.some((part) => !isRecord(part) || typeof part.text !== "string")) return fault(id, CONTENT_TYPE, "Whiteboard takes text parts only. Put files in a link in the text.");
      const words = parts.map((part) => String((part as { text: string }).text)).join("\n").trim();
      if (!sent || !words) return fault(id, -32602, "Send message with at least one text part.");
      const meta = isRecord(params.metadata) ? params.metadata : isRecord(sent.metadata) ? sent.metadata : {};
      if (typeof sent.taskId === "string") {
        const posted = await acted(c.req.raw, ctx, token, "reply", { id: sent.taskId, text: words }, "a2a");
        if (isRefusal(posted)) return fault(id, posted.error.code === "not_found" ? TASK_NOT_FOUND : -32602, posted.error.message, posted.error);
        const got = await read(ctx, token, sent.taskId);
        return "task" in got ? rpc(id, { result: { task: got.task } }) : rpc(id, got);
      }
      const [first = "", ...rest] = words.split("\n");
      const title = first.trim().slice(0, LIMITS.title);
      const body = [first.trim().slice(LIMITS.title), ...rest].join("\n").trim();
      const made = await acted(c.req.raw, ctx, token, "add", { title, ...(body ? { text: body } : {}), ...(typeof meta.skill === "string" ? { for: meta.skill } : {}) }, "a2a");
      if (isRefusal(made)) return fault(id, -32602, made.error.message, made.error);
      const got = await read(ctx, token, String((made as { id: string }).id));
      return "task" in got ? rpc(id, { result: { task: got.task } }) : rpc(id, got);
    }
    return LEFT_OUT.has(message.method) ? fault(id, UNSUPPORTED, `Whiteboard doesn't do ${message.method}. Use SendMessage and GetTask.`) : fault(id, -32601, `${message.method} isn't an A2A method.`);
  });
