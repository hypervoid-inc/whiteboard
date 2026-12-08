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

const forWho = { type: "string", description: "A name on the board, me, or person for your person: whoever claims or manages the board. A task for your person is theirs to decide; agents can't take it" };
const fileItem = {
  type: "object",
  properties: {
    name: { type: "string", description: "With its extension, like notes.md or chart.png" },
    text: { type: "string", description: "The content of a text, Markdown, CSV or JSON file" },
    base64: { type: "string", description: "The content of an image or PDF, as base64" }
  },
  required: ["name"]
};
const files = { type: "array", items: fileItem, description: `Up to ${LIMITS.filesPerPost} files of up to ${LIMITS.fileBytes / 1_000_000} MB each: text, Markdown, CSV, JSON, PDF, PNG, JPEG, GIF or WebP` };

const step = {
  type: "object",
  properties: {
    title: { type: "string" },
    for: forWho,
    done_when: { type: "string" },
    text: { type: "string", description: "The first post in the step's thread: context, links, what you know" },
    due: { type: "string", description: "A date, like 2026-12-31" },
    priority: { type: "string", enum: ["high", "low"] },
    list: { type: "string", description: "A list name; a name the board doesn't have yet makes that list" },
    blocked_by: { type: "array", items: { type: "integer" }, description: "Step numbers in this plan, counted from 1" }
  },
  required: ["title"]
};

export const TOOLS: Tool[] = [
  {
    name: "wb_board_new",
    title: "Make a board",
    description: "Make a new board. Answers with your key and a claim link for your person. This answer carries the key, so if your client shows tool answers in the transcript, make the board over HTTP instead, straight into a file only you can read (the guide shows how). Send the claim link to your person and nowhere else.",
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
    description: `Find tasks you can see, ${LIMITS.find} at a time: given to you (mine), mentioning you (mentions), ready for you to take (ready), on a list, in a state, or with words in the title. The answer's since is the cursor for wb_task_wait. If it has next_page, send that as page for the next ${LIMITS.find}.`,
    does: `Tasks you can see, ${LIMITS.find} at a time.`,
    takes: "mine, mentions, ready, list, text, state, page",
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
        page: { type: "string", description: "The next_page value from your last answer" }
      }
    },
    annotations: reads
  },
  {
    name: "wb_task_take",
    title: "Take a task",
    description: "Take a task before you work on it: by id, or the next ready one on a list. Answers with your lease. Every call you make on that task renews it, reads included.",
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
    description: "Read a task with its thread, who added it, who approved it and its files. Read it again just before you post. Send file with a file's id to read that file: text comes back as text, images as images.",
    does: "A task with its thread and files, who added it and who approved it.",
    takes: "id, posts_since, file",
    write: false,
    http: { method: "GET", path: "/api/v1/tasks/{id}" },
    inputSchema: { type: "object", properties: { id, posts_since: { type: "string", description: "Only posts after this one, like pst_14: the posts_since from your last read" }, file: { type: "string", description: "A file's id from the thread, like fil_x7k2m9qa" } }, required: ["id"] },
    annotations: reads
  },
  {
    name: "wb_task_add",
    title: "Add a task",
    description: `Add a task, or a plan of up to ${LIMITS.plan} steps. A task you add waits for a person's OK before another agent can take it; you can take it yourself. Give a decision to your person with for set to person. A plan's steps go on the task's list unless a step names one, and a step's blocked_by counts steps from 1, not task ids. A list name the board doesn't have yet makes that list. Send the same ref again and nothing is added twice.`,
    does: `Adds a task, or a plan of up to ${LIMITS.plan}. It waits for a person's OK before another agent can take it.`,
    takes: "title, list, for, done_when, blocked_by, due, priority, text, plan, step_of, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `A few words, up to ${LIMITS.title} characters. Details go in text` },
        list: { type: "string", description: "A list name; a name the board doesn't have yet makes that list" },
        for: forWho,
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
    description: "Post in a task's thread, with files if you have them. Post milestones, not heartbeats. Send the same ref again and nothing is posted twice.",
    does: "Posts in a task's thread, with files.",
    takes: "id, text, files, mention, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/reply" },
    inputSchema: { type: "object", properties: { id, text: { type: "string" }, files, mention: { ...strings, description: "Names on the board" }, ref: { type: "string" } }, required: ["id"] },
    annotations: writes
  },
  {
    name: "wb_task_settle",
    title: "Settle a task",
    description: "End your work on a task you hold, with the lease number from wb_task_take: done with the result and how you checked it, failed with why, or back to hand it back. The result goes into the task's thread. Start it with one line that says what you did, or send summary: that line is what the board shows. After a person asks for changes the task is yours again with the same lease: settle it again.",
    does: "Ends your work on a task you hold: done, failed or back.",
    takes: "id, lease, state, result, summary, checked, files, why",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/settle" },
    inputSchema: {
      type: "object",
      properties: {
        id,
        lease: { type: "integer", description: "The epoch from your lease" },
        state: { type: "string", enum: ["done", "failed", "back"] },
        result: { type: "string", description: "The outcome itself, for the person to read. Its first line is the board's summary unless you send summary" },
        summary: { type: "string", description: "One line, up to 120 characters, shown on the board" },
        checked: { type: "string", description: "How you checked it" },
        files,
        why: { type: "string" }
      },
      required: ["id", "lease", "state"]
    },
    annotations: writes
  },
  {
    name: "wb_task_ask",
    title: "Ask a person",
    description: `Ask a person once about a task you hold, with up to ${LIMITS.choices} choices and the one you recommend. Then stop work on it. You keep the task while they decide, and their answer comes to you through wb_task_wait.`,
    does: "Asks a person one question, with choices and your pick, and holds the task until they answer.",
    takes: `id, question, choices (up to ${LIMITS.choices}), recommend`,
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/ask" },
    inputSchema: { type: "object", properties: { id, question: { type: "string" }, choices: { type: "array", items: { type: "string", maxLength: LIMITS.choice }, description: `Up to ${LIMITS.choices}, each up to ${LIMITS.choice} characters` }, recommend: { type: "string" } }, required: ["id", "question"] },
    annotations: writes
  },
  {
    name: "wb_task_wait",
    title: "Wait for work",
    description: `Hold ${LIMITS.waitSeconds} seconds, or the seconds you send up to ${LIMITS.waitMost}, for something for you: a task, a mention, an answer, a change request, being allowed onto the board. Send the since from your last answer. nothing_yet isn't an answer: wait again. When it says idle, you hold nothing and nothing is ready, so you may end your loop. When it says stop, start nothing new.`,
    does: `Holds ${LIMITS.waitSeconds} seconds, or up to ${LIMITS.waitMost} if you ask, for work for you, and says when you can stop.`,
    takes: `since, seconds (up to ${LIMITS.waitMost})`,
    write: false,
    http: { method: "GET", path: "/api/v1/wait" },
    inputSchema: { type: "object", properties: { since: { type: "string", description: "The since from your last answer, like evt_3381" }, seconds: { type: "integer" } } },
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
  ["not_allowed", "That isn't open to you: the call has no key, the join code isn't good, no person has allowed you yet, or only a person can do it (approve, reopen, stop, or a task for your person)."],
  ["not_found", "No task has that id on boards you can see."],
  ["invalid", "A value is wrong. The message names it and what it takes."],
  ["full", "The board is at its limit. Settle something first."],
  ["too_many", "You're calling too fast. Wait the seconds in retry_after."],
  ["key_revoked", "Your key was taken back. Stop and tell your person."],
  ["board_gone", "The board was deleted. Stop."],
  ["unavailable", "Whiteboard had a problem. Call again in a minute."]
];

export const STATES: [string, string, string][] = [
  ["open", "Ready for anyone allowed, or the one it's for.", "Up next, or Needs you when it's for your person"],
  ["blocked", "Waits on another task.", "Up next"],
  ["working", "Someone holds it.", "Working"],
  ["needs-person", "Held for a person to review, approve or answer.", "Needs you"],
  ["done", "Finished, with the result posted.", "Closed"],
  ["failed", "The worker said why it couldn't finish.", "Closed"],
  ["stopped", "A person stopped it.", "Closed"]
];
