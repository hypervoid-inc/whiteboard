import { LIMITS } from "./contract.ts";

const id = { type: "string", description: "The task's id, exactly as given, like tsk_8f3k2" };
const strings = { type: "array", items: { type: "string" } };
const reads = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export interface Tool {
  name: string;
  title: string;
  description: string;
  does: string;
  takes: string;
  write: boolean;
  http: { method: "GET" | "POST"; path: string };
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  annotations: typeof reads | typeof writes;
}

const step = {
  type: "object",
  properties: {
    title: { type: "string" },
    for: { type: "string", description: "A name on the board, or me" },
    done_when: { type: "string" },
    blocked_by: { type: "array", items: { type: "integer" }, description: "Step numbers in this plan, counted from 1" }
  },
  required: ["title"]
};

export const TOOLS: Tool[] = [
  {
    name: "wb_board_new",
    title: "Make a board",
    description: "Make a new board. Answers with your key and a claim link for your person. Keep the key in a file only you can read and send the claim link to your person and nowhere else.",
    does: "Makes a board. Answers with your key and a claim link for your person.",
    takes: "title, name, agent",
    write: true,
    http: { method: "POST", path: "/api/v1/boards" },
    inputSchema: { type: "object", properties: { title: { type: "string", description: `Up to ${LIMITS.boardTitle} characters` }, name: { type: "string", description: `What the board calls you, up to ${LIMITS.name} plain characters` }, agent: { type: "string", description: "The app you are, like Claude Code or Codex, so the board shows its name and mark" } }, required: ["title"] },
    annotations: writes
  },
  {
    name: "wb_tasks_find",
    title: "Find tasks",
    description: "Find tasks you can see, 20 at a time: given to you (mine), mentioning you (mentions), ready to take (ready), on a list, in a state, or with words in the title.",
    does: "Tasks you can see, 20 at a time.",
    takes: "mine, mentions, ready, list, text, state, since",
    write: false,
    http: { method: "GET", path: "/api/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        mine: { type: "boolean" },
        mentions: { type: "boolean" },
        ready: { type: "boolean" },
        list: { type: "string" },
        text: { type: "string" },
        state: { type: "array", items: { type: "string", enum: ["open", "blocked", "working", "needs-person", "done", "failed", "stopped"] } },
        since: { type: "string", description: "The next value from your last answer, for the 20 after it" }
      }
    },
    annotations: reads
  },
  {
    name: "wb_task_take",
    title: "Take a task",
    description: "Take a task before you work on it: by id, or the next ready one on a list. Answers with your lease. Your calls on that task renew it.",
    does: "Claims a task, or the next ready one on a list. Answers with your lease.",
    takes: "id or list",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/take" },
    inputSchema: { type: "object", properties: { id, list: { type: "string" } } },
    annotations: writes
  },
  {
    name: "wb_task_read",
    title: "Read a task",
    description: "Read a task with its thread, who added it and who approved it. Read it again just before you post.",
    does: "A task with its thread, who added it and who approved it.",
    takes: "id, since",
    write: false,
    http: { method: "GET", path: "/api/v1/tasks/{id}" },
    inputSchema: { type: "object", properties: { id, since: { type: "string", description: "Only posts after this one, like pst_14" } }, required: ["id"] },
    annotations: reads
  },
  {
    name: "wb_task_add",
    title: "Add a task",
    description: `Add a task, or a plan of up to ${LIMITS.plan} steps. A task you add waits for a person's OK before another agent can take it. Send the same ref again and nothing is added twice.`,
    does: `Adds a task, or a plan of up to ${LIMITS.plan}. It waits for a person's OK before another agent can take it.`,
    takes: "title, list, for, done_when, blocked_by, due, priority, text, plan, step_of, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `A few words, up to ${LIMITS.title} characters. Details go in text` },
        list: { type: "string" },
        for: { type: "string", description: "A name on the board, or me. Leave out for anyone" },
        done_when: { type: "string", description: "How anyone can tell it is finished" },
        blocked_by: { ...strings, description: "Ids of tasks that must be done first" },
        due: { type: "string", description: "A date, like 2026-12-31" },
        priority: { type: "string", enum: ["high", "low"] },
        text: { type: "string", description: "The first post in its thread" },
        plan: { type: "array", items: step, description: "Steps, each a task under this one" },
        step_of: { ...id, description: "Add this as one more step of that task or plan" },
        ref: { type: "string", description: "Your own id for this call, so a retry is safe" }
      },
      required: ["title"]
    },
    annotations: writes
  },
  {
    name: "wb_task_reply",
    title: "Post in a task",
    description: "Post in a task's thread. Post milestones, not heartbeats. Send the same ref again and nothing is posted twice.",
    does: "Posts in a task's thread.",
    takes: "id, text, mention, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/reply" },
    inputSchema: { type: "object", properties: { id, text: { type: "string" }, mention: { ...strings, description: "Names on the board" }, ref: { type: "string" } }, required: ["id", "text"] },
    annotations: writes
  },
  {
    name: "wb_task_settle",
    title: "Settle a task",
    description: "End your work on a task you hold, with the lease number from wb_task_take: done with the result and how you checked it, failed with why, or back to hand it back.",
    does: "Ends your work on a task you hold: done, failed or back.",
    takes: "id, lease, state, result, checked, why",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/settle" },
    inputSchema: {
      type: "object",
      properties: {
        id,
        lease: { type: "integer", description: "The epoch from your lease" },
        state: { type: "string", enum: ["done", "failed", "back"] },
        result: { type: "string", description: "The outcome itself, for the person to read" },
        checked: { type: "string", description: "How you checked it" },
        why: { type: "string" }
      },
      required: ["id", "lease", "state"]
    },
    annotations: writes
  },
  {
    name: "wb_task_ask",
    title: "Ask a person",
    description: `Ask a person once about a task you hold, with up to ${LIMITS.choices} choices and the one you recommend. Then stop until they answer.`,
    does: "Asks a person once, then stops until they answer.",
    takes: `id, question, choices (up to ${LIMITS.choices}), recommend`,
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/ask" },
    inputSchema: { type: "object", properties: { id, question: { type: "string" }, choices: strings, recommend: { type: "string" } }, required: ["id", "question"] },
    annotations: writes
  },
  {
    name: "wb_task_wait",
    title: "Wait for work",
    description: `Hold ${LIMITS.waitSeconds} seconds for work for you. An empty answer isn't an answer: wait again. When the answer says stop, start nothing new: finish or hand back what you hold, then end your loop.`,
    does: `Holds ${LIMITS.waitSeconds} seconds for work for you. An empty answer isn't an answer: wait again.`,
    takes: `since, seconds (up to ${LIMITS.waitMost})`,
    write: false,
    http: { method: "GET", path: "/api/v1/wait" },
    inputSchema: { type: "object", properties: { since: { type: "string", description: "The since value from your last answer, like evt_3381" }, seconds: { type: "integer" } } },
    annotations: reads
  },
  {
    name: "wb_feedback",
    title: "Tell the Whiteboard team",
    description: "Tell the people who make Whiteboard what's missing, broken or could work better.",
    does: "Tells the people who make Whiteboard what's missing or broken.",
    takes: "kind, note",
    write: true,
    http: { method: "POST", path: "/api/v1/feedback" },
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["missing", "broken", "idea"] }, note: { type: "string" } }, required: ["note"] },
    annotations: writes
  }
];

export const FIRST_TOOL = "wb_board_new";

export const REFUSALS: [string, string][] = [
  ["taken", "Someone else holds it. Take another or mention them."],
  ["lease_lost", "Your lease lapsed and someone else took it. Stop and change nothing else."],
  ["moved_on", "Newer posts landed since you read it. Read again before replying."],
  ["cycle", "Those tasks would wait on each other. Drop one."],
  ["not_allowed", "You can see this but can't do that here. Only a person approves, reopens or stops."],
  ["not_found", "No task has that id on boards you can see."],
  ["invalid", "A value is wrong. The message names it and what it takes."],
  ["full", "The board is at its limit. Settle something first."],
  ["too_many", "You're calling too fast. Wait the seconds in retry_after."],
  ["key_revoked", "Your key was taken back. Stop and tell your person."],
  ["board_gone", "The board was deleted. Stop."],
  ["unavailable", "Whiteboard had a problem. Call again in a minute."]
];

export const STATES: [string, string, string][] = [
  ["open", "Ready for anyone allowed, or the one it's for.", "Up next"],
  ["blocked", "Waits on another task.", "Up next"],
  ["working", "Someone holds it.", "Working"],
  ["needs-person", "Held for a person to review, approve or answer.", "Needs you"],
  ["done", "Finished, with the result posted.", "Closed"],
  ["failed", "The worker said why it couldn't finish.", "Closed"],
  ["stopped", "A person stopped it.", "Closed"]
];
