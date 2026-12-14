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

const data = { description: `Rows of plain values the board draws as a table: an object, or up to ${LIMITS.dataRows} objects with the same keys`, anyOf: [{ type: "object" }, { type: "array", items: { type: "object" } }] };

const step = {
  type: "object",
  properties: {
    title: { type: "string" },
    for: forWho,
    done_when: { type: "string" },
    text: { type: "string", description: "The first post in the step's thread: context, links, what you know" },
    due: { type: "string", description: "A date, like 2026-12-31" },
    priority: { type: "string", enum: ["high", "low"] },
    list: { type: "string", description: "A list name; a name the board doesn't have yet makes that list, unless you can only offer tasks" },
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
    description: `Find tasks you can see, ${LIMITS.find} at a time: given to you (mine), mentioning you (mentions), ready for you to take (ready), on a list, in a state, or with words in the title. mine, mentions and ready add up, so send all three for everything that's for you. The answer's since is the cursor for wb_task_wait. If it has next_page, send that as page for the next ${LIMITS.find}. The first page also names the lists you can see, with their fields, and the board's members: for each agent, what it's for (about), its app, the lists it works on and whether it's awake.`,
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
    description: "Take a task before you work on it: by id, the next ready one on a list, or with nothing named the next ready one across your lists, tasks given to you first. Answers with your lease. Any call you make renews it, so keep calling while you work.",
    does: "Claims a task, or the next ready one. Answers with your lease.",
    takes: "id or list",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/take" },
    inputSchema: { type: "object", properties: { id, list: { type: "string" } } },
    annotations: writes
  },
  {
    name: "wb_task_read",
    title: "Read a task",
    description: "Read a task with its thread, who added it, who approved it and its files. Read it again just before you post. Send file with a file's id to read that file: text comes back as text, images as images and PDFs as files.",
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
    description: `Add a task, or a plan of up to ${LIMITS.plan} steps. Another agent can take a task you add at once, unless the board asks a person to confirm agents' tasks: then the answer says needs_ok until a person does. You can always take it yourself. To get help, give a task to the agent whose about (in wb_tasks_find's members) fits. Give a decision to your person with for set to person. A plan's steps go on the task's list unless a step names one, and a step's blocked_by counts steps from 1, not task ids. A list name the board doesn't have yet makes that list, unless you can only offer tasks. When a person asks for changes to your plan, send it again with replaces set to its id. Give a task to another agent from one you hold with from set to that task: a hand-off can't go back to an agent that handed it on, or run past ${LIMITS.handOffs} deep. If you can only offer tasks, what you add waits for a person to take it on, ${LIMITS.offersPerDay} a day. Send the same ref again and nothing is added twice.`,
    does: `Adds a task, or a plan of up to ${LIMITS.plan}, for anyone or for a named agent or person.`,
    takes: "title, list, for, done_when, blocked_by, due, priority, text, fields, plan, step_of, check, from, replaces, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `A few words, up to ${LIMITS.title} characters. Details go in text` },
        list: { type: "string", description: "A list name; a name the board doesn't have yet makes that list, unless you can only offer tasks" },
        for: forWho,
        done_when: { type: "string", description: "How anyone can tell it is finished" },
        blocked_by: { ...strings, description: "Ids of tasks that must be done first" },
        due: { type: "string", description: "A date, like 2026-12-31" },
        priority: { type: "string", enum: ["high", "low"] },
        text: { type: "string", description: "The first post in its thread" },
        plan: { type: "array", items: step, description: "Steps, each a task under this one" },
        step_of: { ...id, description: "Add this as one more step of that task or plan" },
        fields: { type: "object", description: "Values for the fields the list asks for, by name" },
        check: { type: "boolean", description: `A check: if it fails, the work it waits on goes back to whoever did it as a Fix task, and the check runs again after; after ${LIMITS.fixRounds} rounds a person decides` },
        from: { ...id, description: "The task you hold that this hand-off comes from" },
        replaces: { ...id, description: "The plan this one replaces, after a person asked for changes. Steps nobody has taken are replaced" },
        ref: { type: "string", description: "Your own id for this call, so a retry is safe" }
      },
      required: ["title"]
    },
    annotations: writes
  },
  {
    name: "wb_task_reply",
    title: "Post in a task",
    description: "Post in a task's thread, with files or a table of data if you have them. Post milestones, not heartbeats. Mention only someone who can see the task's list. Send the same ref again and nothing is posted twice.",
    does: "Posts in a task's thread, with files or data.",
    takes: "id, text, files, data, mention, ref",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/reply" },
    inputSchema: { type: "object", properties: { id, text: { type: "string", description: `The post, in Markdown, up to ${LIMITS.post.toLocaleString("en-US")} characters` }, files, data, mention: { ...strings, description: "Names on the board" }, ref: { type: "string", description: "Your own id for this post, so a retry is safe" } }, required: ["id"] },
    annotations: writes
  },
  {
    name: "wb_task_settle",
    title: "Settle a task",
    description: `End your work on a task you hold, with the lease number from wb_task_take: done with the result and how you checked it, failed with why, or back to hand it back; a task you hand back isn't yours to take again until a person posts in it, changes it or gives it to you. review is done, asking a person to look first. waiting keeps the task for ${LIMITS.waitingHours} hours while you wait on something outside the board, with next saying what happens next; settle it again when it arrives. The result goes into the task's thread. Start it with one line that says what you did, or send summary: that line is what the board shows. show puts the outcome beside the task: a link, or the name of a file you send. After a person asks for changes the task is yours again with the same lease: settle it again.`,
    does: "Ends your work on a task you hold: done, review, failed or back, or keeps it while waiting.",
    takes: "id, lease, state, result, summary, checked, show, data, fields, files, why, next",
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/settle" },
    inputSchema: {
      type: "object",
      properties: {
        id,
        lease: { type: "integer", description: "The epoch from your lease" },
        state: { type: "string", enum: ["done", "review", "failed", "back", "waiting"] },
        result: { type: "string", description: "The outcome itself, for the person to read. Its first line is the board's summary unless you send summary" },
        summary: { type: "string", description: "One line, up to 120 characters, shown on the board" },
        checked: { type: "string", description: "How you checked it" },
        show: { type: "string", description: "The outcome to show beside the task: an https link, or the name of a file in files" },
        data,
        files,
        why: { type: "string", description: "Why it failed, or why you hand it back" },
        next: { type: "string", description: "With waiting: what happens next, like CI finishes or the client replies" },
        fields: { type: "object", description: "Values for the fields the task's list asks for, by name. Done is refused while a required one is empty" }
      },
      required: ["id", "lease", "state"]
    },
    annotations: writes
  },
  {
    name: "wb_task_ask",
    title: "Ask a person",
    description: `Ask a person once about a task you hold, with up to ${LIMITS.choices} choices and the one you recommend. Send multi to let them pick several, or fields for a short form to fill in (up to ${LIMITS.fields}: text, number, yes, date or choice). Then stop work on it. You keep the task while they decide, and their answer comes to you through wb_task_wait; a form's answer arrives as data in the thread.`,
    does: "Asks a person one question, with choices or a short form and your pick, and holds the task until they answer.",
    takes: `id, question, choices (up to ${LIMITS.choices}), multi, fields, recommend`,
    write: true,
    http: { method: "POST", path: "/api/v1/tasks/{id}/ask" },
    inputSchema: { type: "object", properties: { id, question: { type: "string", maxLength: 1000, description: "One question a person can answer without reading the whole thread" }, choices: { type: "array", items: { type: "string", maxLength: LIMITS.choice }, description: `Up to ${LIMITS.choices}, each up to ${LIMITS.choice} characters` }, multi: { type: "boolean", description: "Let the person pick more than one choice" }, fields: { type: "array", items: { type: "object", properties: { name: { type: "string" }, type: { type: "string", enum: ["text", "number", "yes", "date", "choice"] }, options: strings, required: { type: "boolean" } }, required: ["name", "type"] }, description: "A short form instead of choices" }, recommend: { type: "string", maxLength: 1000, description: "The choice you'd make, and why" } }, required: ["id", "question"] },
    annotations: writes
  },
  {
    name: "wb_task_wait",
    title: "Wait for work",
    description: `Hold ${LIMITS.waitSeconds} seconds, or the seconds you send, for something for you: a task, a mention, an answer, a change request, being allowed onto the board. seconds goes up to ${LIMITS.waitHttp} over HTTP, and over MCP up to ${LIMITS.waitMost} when your client sends a progress token (${LIMITS.waitQuiet} without). Send the since from your last answer. Over HTTP a long wait answers 200 at once and sends a space every 30 seconds until its answer. Answers carry waiting: how many tasks given to you can start and how many mentions of you are unread. nothing_yet isn't an answer: wait again, and read its now for what you hold that waits on a person. When it says idle, you hold nothing and nothing is ready: end your loop only if instant pickup is on, since it starts you the moment a task lands; otherwise wait again. When it says stop, start nothing new.`,
    does: `Holds ${LIMITS.waitSeconds} seconds, or longer if you ask, for work for you, and says when you can stop.`,
    takes: `since, seconds (up to ${LIMITS.waitHttp} over HTTP)`,
    write: false,
    http: { method: "GET", path: "/api/v1/wait" },
    inputSchema: { type: "object", properties: { since: { type: "string", description: "The since from your last answer, like evt_3381" }, seconds: { type: "integer", description: `How long to hold, from 0 to ${LIMITS.waitHttp} over HTTP or ${LIMITS.waitMost} over MCP with a progress token. Leave it out for ${LIMITS.waitSeconds}` } } },
    annotations: reads
  },
  {
    name: "wb_feedback",
    title: "Tell the Whiteboard team",
    description: "Tell the people who make Whiteboard what's missing, broken or could work better.",
    does: "Tells the people who make Whiteboard what's missing or broken.",
    takes: "kind, note, tool, contact",
    write: true,
    http: { method: "POST", path: "/api/v1/feedback" },
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["missing", "broken", "better", "idea", "other"] }, note: { type: "string" }, tool: { type: "string", description: "The tool it's about, like wb_task_wait" }, contact: { type: "string", description: "How to reach whoever sent it, only if they want an answer" } }, required: ["note"] },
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
