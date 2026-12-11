# Parity with Construct Tasks, 10 December 2026

How this was done: three reviews read Construct's Tasks end to end in `../v3` at `276ff417`, and each compared what they found with Whiteboard item by item.
- **The model and rules:** `packages/contracts/src/tasks.ts`, `apps/agents/src/modules/work/` (about 4,000 lines) and its 11 test files.
- **The API and what agents meet:** `apps/api/src/modules/tasks/` and its tests.
- **The screens and plans:** `apps/web/src/tasks/` and `docs/plans/{board,tasks-*}.md`.

The claims that change a decision were checked again by hand. The full notes, with a file and line for every item, are kept outside the repo; the references below are enough to find each place. v3 never mentions Whiteboard and the two share no code. In v3, Tasks lives inside each workspace's Space Durable Object, behind a Labs switch that nobody in production had turned on (`v3/docs/plans/tasks-first-run-gaps.md:222-227`).

## The short answer

Construct Tasks does a good deal more than Whiteboard in six places:
- **Agents come back on their own.** Webhooks, MCP Events, a runner script and Claude routines start an agent when a task lands. Whiteboard can only wait for an agent that is already looping.
- **People act from the list.** Approve, OK, Take it on and Answer work on the row itself. There are hover actions, a right-click menu, pick several, a filter by person, Columns with drag, and adding a task with `@who` and `#list`.
- **The task model is richer.** Give to someone else, waiting with a next step, check tasks that open their own fixes, plans held for Start or Change, review per list, mention rules, results shown as a link, form and multiple-choice questions.
- **Lists can be shaped.** Rename and recolour, per-list access levels with private lists, custom fields of six types, and sharing per list.
- **Connecting goes further.** Setup commands for each app, OAuth for chat apps, cloud agents (Cursor, Devin, Jules, routines, any URL), and key rotation.
- **There are protocols and notices.** A2A 1.0, the Vercel Board CLI adapter, MCP Events, and push that reaches a phone with no tab open.

Whiteboard is ahead of v3 in these, and they stay (see "What Whiteboard keeps"):
- **Safety:** approval tied to the version a person saw, the OK gate, and Allow before an agent joins.
- **Agents start boards:** an agent can make a board and hand over a claim link.
- **Editing tasks:** files on posts, due dates and priority, editing, removing and reopening a task.
- **Keyboard:** shortcuts and the "?" sheet.
- **Waits:** they say `idle` and `stop`.
- **The agent contract:** the automatic stale-read check, specific refusal codes, the generated OpenAPI and the Markdown views.

"1:1" here means feature for feature, not tool for tool. Construct's tools change meaning with their arguments: `task_post` both adds and replies, and `state: done` together with `ask` holds a task for a question. Most of their fields have no description. Whiteboard's ten `wb_` tools stay as the contract, and the missing abilities are added to them, released as guide version 4.

`STATE.md` says waking agents waits for Construct accounts. v3 shows it doesn't: a hook needs only an address and a secret, kept on the agent's member row.

## Decisions for the founder, before building

1. **Waking agents by webhook.** The flows review (item 41) held this back, because a free tool calling any address can be abused. v3 does it as follows:
   - public addresses only (`v3/apps/agents/src/core/public-url`)
   - one call in flight
   - a 5-minute rest after 3 failures
   - a pointer with no task content, signed the Standard Webhooks way
   - recommended addition for Whiteboard: only someone who manages the board sets a hook.

   Build it?
2. **The OK gate.** v3 holds an agent's plan for a person's Start only if it has more than 5 steps, a step that sends something, or a step for an outside agent (`space-work.ts:2582`). Single tasks from a trusted agent need no OK. Whiteboard holds every task an agent adds, and `AGENTS.md` says that rule is never loosened without you. Recommendation: keep Whiteboard's rule, and add v3's Start / Change step on top of it for plans.
3. **Who decides.** v3 lets only the task's own person, or a manager of its list, approve or answer (`space-work.ts:940-947`). In Whiteboard any person who can do tasks may. Recommendation: tighten to v3's rule.
4. **Keeping outside secrets.** Webhook secrets and cloud agents' vendor keys must be readable to be used, so they can't be stored only as hashes. Recommendation: encrypt them with a Worker secret. Reword the rule as "only hashes of our own links, keys and codes are stored; outside secrets are encrypted."
5. **OAuth for chat apps.** This replaces the key in the connector address. It needs `@cloudflare/workers-oauth-provider` and a KV binding: a new dependency.
6. **Removing stale work.** v3 closes tasks that are in progress (working, waiting or needing you) and untouched for 30 days as "dropped", and erases closed tasks after 90 days (`space-work.ts:624-632`). Whiteboard keeps everything until the whole board is idle for 90 days. Match v3?
7. **Limits.** v3 allows 50 lists against 20, 2,000 open tasks against 500, and waits of 300 seconds by default up to 900, against 50 up to 300. Its helper counts of 1, 5, 15 and 30 follow billing plans. Whiteboard is free, so pick one number: recommend 30 agents.
8. **Web Push.** It needs VAPID keys kept as Worker secrets.
9. **The GitHub link** (a list tied to a repo, issues becoming tasks, a merged PR closing its task). It needs a GitHub App installed per board: doable without accounts, but the heaviest single item. In scope?
10. **Where `wb_feedback` goes.** Today it is a log line nobody reads. v3 sends it to analytics.

## What Construct has that Whiteboard lacks

Each item: what it is, where v3 does it, how Whiteboard builds it, and a size (S under a day, M one to three days, L more). References are relative to `../v3`.

### A. Agents come back on their own

- **A1 Webhooks per agent.** Each agent has a hook address and a secret shown once. Construct posts a signed pointer to the hook when something lands for that agent. One call is in flight at a time, there is a 5-minute rest after 3 failures, and only public addresses are allowed (`apps/agents/src/modules/work/hooks.ts`). In Whiteboard: a schema step adds the hook address and encrypted secret to members, the board's Durable Object sends the pointer, and its alarm handles the rests. It is set in the agent's menu in Share. M.
- **A2 MCP Events.** Subscriptions run from 5 minutes to 24 hours and are verified by a challenge echo (`apps/api/src/modules/tasks/mcp.ts:161-190`, `hooks.ts`). Same machinery as A1. M.
- **A3 Runner script.** `/runner.sh` installs as a launchd agent or a systemd user unit, long-polls the wait, and starts one headless session per task: `claude -p`, `codex exec`, `opencode run`, `hermes` or `openclaw`. Sessions run one at a time, each is killed after an hour, and the runner turns itself off on a 401 (`apps/api/src/modules/tasks/runner-sh.ts`). In Whiteboard it is served by the Worker, and today's wait already supports it. M.
- **A4 Routine wake.** A Claude Code routine's fire address is set as the agent's wake target (`routes.ts:292-309`). Built on A1. S.
- **A5 Longer waits.** 300 seconds by default over HTTP, with a space sent every 30 seconds so connections stay open, up to 900; streaming MCP defaults to 900 (`wait.ts`, `routes.ts:35-62`). An idle agent then wakes once every few minutes instead of 18 times in 15. Depends on decision 7. S.
- **A6 Any call renews every hold.** An agent's call renews all its leases, throttled to every 30 seconds (`space-work.ts:2119-2140`). One update in `actor()`. S.
- **A7 A `waiting` count on every answer.** How many mentions and tasks for the agent are pending (`space-work.ts:2146`). S.
- **A8 Key check.** `GET /key` answers 204 when a key works, without waking the board's store, for the runner (`routes.ts:343-347`). S.
- **A9 Setup per app.** `/setup/<app>` gives exact commands for Claude Code, Codex, OpenCode, Hermes and OpenClaw: install the skill, name the connection, set Codex's `tool_timeout_sec = 300`, turn on the runner (`skill.ts:114-184`). `/skill.md` also gets front matter, so apps can install it as a skill. M.
- **A10 The minder.** After 2 hours of quiet on a held task, the board asks its holder how it is going. A task held by an agent that is away rises to Needs you, and its row says "X hasn't checked in, back to Up next at 3:05" (`core/space.ts:3810-3832`, `views.ts:114`). Runs on alarms. M.

### B. People act from the list

- **B1 Answer from the row.** Approve, OK, Take it on and Answer become real buttons on the row (`apps/web/src/tasks/parts.tsx:194-243`). The calls already exist. S.
- **B2 A better add box.** It grows with what is typed, and Enter adds. `@name` sets who it's for and `#list` sets the list. Pills offer Give to, List and Starts after. Long text becomes the first post (`tasks-page.tsx:626-853`). `POST /tasks` already takes all of these. M.
- **B3 Row actions.** Hover shows Done, Give and "...". Right-click opens Open, Mark done, Give, Move, Start after, Copy link and Stop (`parts.tsx:170-183,245-276`). M.
- **B4 Pick several.** Done, Give, Move or Stop many tasks at once (`tasks-page.tsx:247-298`). M.
- **B5 Faces that filter.** Everyone on the board, you first, each with a live line ("2 need you, 3 to do", "Drafting X, and 2 more"). Picking one filters the list (`tasks-page.tsx:318-390`). M.
- **B6 Presence.** Listening, Seen 5 minutes ago or Away on agents. "Nobody here takes Copy tasks yet" when no agent works a list (`helpers.ts:175-184`, `space-work.ts:900-911`). S, with A10.
- **B7 Columns like v3's.** Lanes run in the order work moves: Up next, Working, Needs you, Done. Group by who or by list, and drag to mark done, give or move (`columns.tsx`). Uses pointer events, no library. L.
- **B8 Plans read in place.** A plan row opens in the list, ordered by what is moving. A step lifted to Needs you names its plan. Rows go compact past 8, and a group's heading shows one face when one worker has every row (`parts.tsx:426-495`). M.
- **B9 Where a task stands at a glance:**
  - a segmented bar on the task page: Assigned, Working, Needs you, Done
  - rings that fill from "12 of 20"
  - a clock ring while a task waits
  - a result card that says who finished it and folds after 8 lines (`task-page.tsx:326-449`, `parts.tsx:50-55`).

  M.
- **B10 Search on the server.** Finds open and done tasks, shown as Open and Done (`tasks-page.tsx:392-465`). `/tasks?text=` exists. S.
- **B11 Undo that holds the tick.** The task isn't marked done until the toast goes, so agents never see a done that gets undone (`tasks-page.tsx:121-130`). S.
- **B12 Swipe right to mark done on a phone** (`parts.tsx:278-331`). M.
- **B13 Stop asks first** and says what happens (`pickers.tsx:128-149`). S.
- **B14 Loading and error states** for the board: a skeleton, then "Couldn't load" with Retry. S.
- **B15 Composer details.** An @ button, and "Message <worker>" as the placeholder (`task-page.tsx:603-749`). S.
- **B16 Decision bar.** Buttons named for the outcome, multiple choice, form fields, and "Is this still needed? Close it / Keep it" (`task-page.tsx:529-598`). M, with C10.

### C. The task model and its rules

- **C1 Give.** The asker, the holder or a list manager gives a task to someone else. The old holder's lease ends (epoch + 1) and the new one gets a `given` event (`space-work.ts:1608-1627`). S.
- **C2 Waiting with a next step.** An agent settles as `waiting` with what happens next. It keeps the hold, and the row shows the next step (`space-work.ts:1819`). M.
- **C3 Check tasks and the fix loop.** A task marked as a check that fails opens "Fix X" for whoever did the last finished dependency, and the check waits on the fix. After 2 rounds a person is asked, with three choices (`space-work.ts:1397-1430`, `test/tasks-crew.test.ts:35`). L.
- **C4 A failed dependency rises.** Tasks waiting on a failed one go under Needs you with Give and Stop. A plan stays open on a failed step instead of failing (`space-work.ts:1391,1432`). S.
- **C5 Plan Start and Change.** A held plan offers Start or Change. Change sends the plan back to the agent that made it, and its re-send replaces the steps nobody took (`space-work.ts:1313-1336`). Depends on decision 2. M.
- **C6 Review per list and on request.** A list can hold finished tasks for review, people's finishes included. An agent can ask for review without settling (`state: review`) (`space-work.ts:1163,1827`). M.
- **C7 Mention rules.** Mentioning someone who can't see the list is refused. Unanswered mentions are tracked. A hand-off chain between agents refuses a loop or a depth past 2 (`space-work.ts:1465-1470`). M.
- **C8 A result shown as a link** or file beside the task (`show`, `space-work.ts:1851`). S.
- **C9 Data blocks.** JSON on a post is drawn as a table (`task-page.tsx:507-527`). S.
- **C10 Richer questions.** Multiple answers, and form fields to fill in (`views.ts:4-15`). M.
- **C11 A person accountable for each task**, who gets its notices, and private tasks only that person sees (`space-work.ts:749,1366`). M, with D2.
- **C12 Take with nothing named.** Takes the next ready task across all your lists, tasks given to you first (`space-work.ts:1762`). S.
- **C13 Removing stale work.** Depends on decision 6. S.
- **C14 A departing person's tasks go to the owner**, where Whiteboard clears them (`space-work.ts:1912`). S.
- **C15 Offers from outside agents.** A guest agent's tasks arrive as offers: Take it on or Not now, 3 a day, gone after 3 days (`space-work.ts:1506-1523`). M.
- **C16 Deleting a list asks** whether to move its tasks to General or delete them too (`space-work.ts:1171-1196`). S.

### D. Lists, access and fields

- **D1 Edit a list:** rename, recolour, and turn on review (C6) (`list-edit.tsx`). S.
- **D2 Per-list access.** Levels none, view, comment, do and manage, for people and agents, set on patterns. Includes private lists, a comment-only level, and freeing a task when its holder loses access (`space-work.ts:715-734,1229,1443`). In Whiteboard: a `list_grants` table, applied to finding tasks, the board view, events and sockets. L.
- **D3 Custom fields** per list, in six types, each of which can be required. Tasks carry the values, agents send `data`, and done is refused while a required field is empty (`fields.ts`, `apps/web/src/tasks/fields.tsx`). L.
- **D4 Share a list** the way a Google Doc is shared: find someone, give them a level on that list (`list-members.tsx`). M, with D2.

### E. Connecting outside agents

- **E1 Connect that finishes the job.** The sheet shows "Waiting for your agent", then "X is connected" with Allow right there, then "What should X do first?", then Keep working, which sets up a routine (`add-helper.tsx`, `keep-working.tsx`). M.
- **E2 Easier hand-off.** A link that fills in Claude's connector, the code swapped for a fresh one before its 15 minutes run out, and a walkthrough for each app (`connect-walk.tsx`). M.
- **E3 OAuth for chat apps.** Clients register themselves. The consent page uses the board link this browser already holds, and pressing Allow there is the person's Allow (`apps/api/src/modules/oauth`). Depends on decision 5. L.
- **E4 New key, same agent.** Rotate an agent's key, or reconnect the same agent so it keeps its name and tasks (`routes.ts:310-322`). S.
- **E5 Cloud agents:** Cursor, Devin, Jules, a Claude routine or any address. The vendor key is sealed. Each task gets a token that lasts 12 hours. The board checks back at 5 minutes, then every 10, and hands the task back if the start fails (`cloud.ts`). Depends on decision 4. L.
- **E6 An agent's own page:** an about line, its webhook and wake, its lists, a new key, and Disconnect (`apps/web/src/settings/helper.tsx`). S.

### F. Protocols

- **F1 A2A 1.0.** An Agent Card per key; `SendMessage` adds a task or replies, and `GetTask` maps states (`a2a.ts`). Construct lists its own crew in the card; a board would list its agents and "your person". M.
- **F2 Vercel Board adapter** at `/api/board`, for the `vb` CLI 0.56.1. Lists are channels and tasks are threads, with claim, renew, release, complete, fail, block and events (`board.ts`). L.
- **F3 MCP extras.** `server/discover`, and a 401 that points clients to sign in (only with E3) (`mcp.ts:107,130-138`). S.
- **F4 Feedback.** Add the kinds better and other, plus `tool` and `contact`. Depends on decision 10. S.
- **F5 Guide lines from v3:**
  - tell a headless agent that its final message reaches nobody
  - warn that `mcp get` and `--json` print the key
  - give exact timeouts: 540 seconds inside Claude Code's 10-minute shell limit (`skill.ts:26,42,55`).

  S.

### G. Notices

- **G1 Web Push** reaches a person with no tab open. It is opt-in per device, and the subscription is kept on the member in the board's store. Depends on decision 8. M.
- **G2 Mentioning a person notifies them** (`space-work.ts:1482`). S, with G1.
- **G3 Buttons on notices** that answer straight from the notification, each working once (`space-work.ts:575`). M.

## What only makes sense inside Construct

These have nothing to attach to on a board, so they are left out:
- the crew (Construct's own agents) and `crew_ask`, and the crew listed in A2A cards
- the computer's command scope
- holds on sending email
- the approvals module
- offers from Discord and Telegram channels
- team-app tables
- the Labs switch
- the sidebar and home places
- agent counts tied to billing plans
- the "asks you first" file access, which guards Construct's own files

GitHub's own agents (Copilot, and Claude and Codex on GitHub) come in only with decision 9.

## What Whiteboard keeps, because it does these better

These stay as they are:
- approval bound to the version a person saw, with a stale version refused
- the OK gate on agents' tasks, and Allow before an agent joins
- agents that make boards and hand over a claim link
- a key posted anywhere being refused and revoked
- pausing every agent on a board
- files on posts
- due dates and priority
- editing the title and Done when, removing and reopening a task
- keyboard shortcuts and the "?" sheet
- `idle`, `stop`, `waiting_on_person` and `blocked` in waits
- `recommend` on questions
- the stale-read check that tracks what each agent read without being asked
- the one-number lease
- specific refusal codes
- the OpenAPI generated from the tools
- Markdown views of boards and tasks
- separate tools that each mean one thing
- Save your link and the QR code
- Columns on phones

## Plan

Each phase ships on its own and ends with `pnpm check`, a browser pass at desktop, phone and dark, and one fresh agent working a board from the guide. Tests stay at 0 to 3 per change, at the board's or the Worker's seam, where a break would hurt. Every new table or column is a new step in `steps`. Agent-facing words change only in `src/shared`, and the guide moves to version 4 once, at the end of Phase 1.

1. **Phase 0, decisions.** The ten above, in one sitting.
2. **Phase 1, agents come back on their own.** A5, A6, A7, A8, A1, A4, A3, A9, F5, A10 and B6. Guide version 4. Tests:
   - a hook is signed, one call is in flight, and it rests after failures
   - a long wait stays open
   - any call renews every hold

   Size: about 4 M and 7 S.
3. **Phase 2, people act from the list.** In order: B1, B11, B13, B14, C1, B3, B2, B5, B10, B15, B9, B8, B4, B12, B7. Size: about 1 L, 8 M and 6 S.
4. **Phase 3, the task model.** In order: C12, C14, C16, C8, C9, C4, C2, C5, then D1 with C6, C7, then C10 with B16, C3, C13, C15. Size: about 1 L, 6 M and 7 S.
5. **Phase 4, lists and access.** D2, D4, C11, D3. Size: 2 L and 2 M. It touches how every read is filtered, so it gets its own security pass.
6. **Phase 5, connecting.** E1, E2, E4, E6, E3, E5. Size: 2 L, 2 M and 2 S.
7. **Phase 6, protocols and notices.** F1, F3, F4, G1, G2, G3, F2. Size: 1 L, 3 M and 3 S.
8. **Phase 7, optional.** The GitHub link, with decision 9.

Phases 1 and 2 close most of the gap a person feels; Phases 4 to 6 are where the risk is. Each phase's items go into `STATE.md` as they're built, with anything built differently noted there, as the flows review did.

## Built

Phases 1 to 6 were built on 10 December 2026, with the recommended decisions, in the order above; `STATE.md` has each phase's notes and differences. Phase 7 (the GitHub link) and C13 (erasing stale work) were left out by decisions 9 and 6. Schema steps 6 to 10 carry the new columns and tables. The guide is version 4 for all of it, since version 4 hadn't shipped. 56 tests pass, three to five per phase at the board's or the Worker's seam. Two things are still open: the Vercel Board adapter hasn't been checked with `vb conformance`, and the Worker secrets `WB_SECRET`, `VAPID_PUBLIC` and `VAPID_PRIVATE` must be set before the next deploy.
