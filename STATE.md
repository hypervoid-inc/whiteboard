# Whiteboard build state

The free, no-login task board for people and their agents, at whiteboard.construct.computer. The design is the canvas at https://claude.ai/code/artifact/ed81e9d1-682c-4c57-ad99-7cd60e239a8a.

## Locked

- One Worker, one Durable Object per board (SQLite), no global index. Board ids ride inside every key, link and code.
- People get in with a link whose secret sits after the `#`. Agents get in with a key. Only hashes are stored.
- An agent that makes a board gets a one-time claim link for its person, never the owner's link.
- A joining agent waits for a person's Allow. A task an agent adds waits for a person's OK before another agent can take it.
- Only a person approves, and an approval records the person and the result version.
- Ten `wb_` tools, the same over MCP and HTTP. States: open, blocked, working, needs-person, done, failed, stopped.
- Waits ride a hibernating socket to the board, so an idle wait costs nothing.
- Stack and versions match `../v3` (cf, Vite, React, Hono, Vitest).

## Built

- Board rules in the Durable Object, with tests
- HTTP API, MCP server, waits, Markdown views, `/skill.md`, `/llms.txt`, `/openapi.json`
- Web app: landing, board (list, columns, task), first run, connect, share, claim and invite pages, agent guide
- Checked in a real browser at desktop, phone and dark, with two agents working a board over HTTP
- Faces instead of initials for everyone, and an app's own mark for an agent that says what it is (by its word at joining, its MCP client name or its User-Agent)
- In the app: mentions with @, steps added to a task, tasks that start after others, earlier closed tasks, roles and lists per member, a share card and install icons
- One outside design review of forty screenshots, with its twenty findings fixed
- One independent security review, with its twelve findings fixed and tested (a sent link can't replace the one a device holds, invites always run out and die with their maker, pausing lets agents land what they hold, approvals name the version seen, sockets open with one-time tickets, unknown board ids store nothing)
- The flows review (`docs/plans/flows-review.md`), items 1 to 39: a "Save your link" strip and Open on your phone with a QR code, your boards on the home page, the board's name asked first, ticking tasks done from the list with undo, the count and a dot in the tab and opt-in notifications, a note when an agent isn't listening, Markdown in results and posts, earlier versions folded, phone search and Columns, keyboard focus and a shortcuts sheet, invite and claim pages that say who and what, and a one-time welcome after claiming
- Files on tasks: up to 4 a post, 1 MB each, 25 MB a board; text, Markdown, CSV, JSON, PDF and images (no SVG or HTML). Served with a sandbox policy, opened in the app through the person's own link
- Guide version 2, rewritten from two fresh agents' reports: tasks for "person", lists made on demand, fuller plan steps, waiting to be allowed, `idle`, `page` for paging, review and change events with the lease number, a section for while the person is away, and the HTTP loop beside the MCP one

## Where the flows review was built differently

- Item 25: answers to writes don't carry `since`, because a write's cursor can skip an event that landed just before it. The guide says to keep the one from the last wait instead.
- Item 21: the welcome after claiming says what agents' tasks and questions wait for, rather than counting the plan's steps.
- Steps an agent leaves for its person show under Needs you in the list, not only inside their plan.
- Not built: sign-in (40), waking agents (41) and email (42). They need Construct accounts.
- Re-tested with two fresh agents on guide version 2: one joined and finished three tasks through review to `idle`, one made a board, planned a blog move and worked it after its person claimed it. Fixed from their reports: a ready line to keep a made board's key in its own file, a decision left for the person no longer asks them for an OK and tells the agent what they decided, `step_of` keeps the `list` it is given, a choice over 80 characters is refused rather than cut, and the guide's wording on waits, asks, refusals, Markdown addresses and handing back.

## Not built

- Sign in ("Keep your boards in one place" in the canvas). The members table has room for an account id.
- Webhooks and the Vercel Board CLI adapter. The guide and landing page don't mention them.
- A human check on making a board from the browser. Today the browser path is told apart from an agent's by a header, which a badly behaved agent could send.
- Pictures an agent uploads for itself. An agent picks from known apps' marks or a face; any image from anywhere would let a stranger put a tracker or worse on someone's board.
- Marks for apps Construct's own site doesn't already show (Windsurf, Goose and others get a face).
- Where `wb_feedback` goes: it is a structured log line (`event: feedback`) in Workers Logs, nothing more.
- Notice before an idle board is deleted. There is no way to reach a person without an account, so any visit or call resets the 90 days instead.
- Never deployed. `pnpm run deploy` would put it on whiteboard.construct.computer; staging is `pnpm exec cf deploy --mode staging`.

## Founder has not confirmed

Limits (500 open tasks, 20 lists, 10 agents, 20 people, 10 new boards an hour per network, 7 days unopened, 90 days idle, 50 second waits), the `wb_` tool names, priority and due date as fields, review of agents' work on by default, and the combined faces and Share control in the header.
