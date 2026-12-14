# End-to-end review, checked (14 December 2026)

The first review (written by another model on 13 December, kept outside the repo at `~/.t3/userdata/providers/antigravity/.../whiteboard-e2e-review.md`) listed 19 critical, 26 high and 37 medium or low issues. Every claim in it was checked against `main` at 009c675 by seven reviewers, each told to disprove what it was given. Where it mattered the proof is a run, not a reading: probe tests at the board's and the Worker's seams (deleted afterwards), the real `runner.sh` and the real `claude` CLI against fake local servers (no model called), the real `redacted()` and `rich.tsx` functions, and test pages in headless Chromium for zoom and contrast. The worst findings were then read again by hand.

Severity in this file: **P0** breaks work or safety for everyone now. **P1** will hurt people, agents, data or money soon. **P2** is an edge case with real harm. **P3** is cosmetic or hygiene.

## The short version

- Two things are broken for everyone today. On Claude Code, the runner has never started a working session (2.1). The app's analytics can send board secrets and person tokens to PostHog (1.3.1).
- About fifteen more are real P1s: a plan can't be sent back with changes, setup hides Add task on Canvas, image thumbnails are blank in production, review can be skipped two ways, an offer a person takes is deleted with its posts after 3 days, a restricted person can mint an agent with full access, and Release on a cloud agent's task starts a new paid session at once.
- Of the review's 19 "critical" items, 2 are P0, 7 more hold a P1 inside them, and 10 are P2 or P3.
- Several of its proposed fixes are wrong and would break things (see "Fixes not to take").
- The reviewers found about twenty bugs the first review missed, marked **(new)** below. Three are P1.

## The 19 "critical" items, re-rated

| Item | Holds? | Severity | Note |
|---|---|---|---|
| 1.1 Shared `NO_SPARE` | 2 of 3 parts | P2 | A webhook's secret is saved as a routine's token when the token is left out; a bad push subscription re-stores the old device. No leak across boards. |
| 1.2 CSP | The `blob:` part | P1 | Thumbnails are blank in production. `connect-src` is fine under CSP3. |
| 1.3 PostHog redaction | Fail-open, yes | P0 | Reproduced with the real function. The compression and clipboard parts don't leak today. |
| 1.4 `checkRuns()` | Yes | P1 | A vendor's "done" skips review on every board, and review is on by default. |
| 1.5 List grants | Mostly | P1 | Escalation through connect and a stuck `take {}` are P1. The proposed fix is unsafe. |
| 1.6 Private leaks | Yes | P2 | Private task titles reach agents in ready and mention events. |
| 1.7 Empty plans | Last step, yes | P1 | Deleting a plan's last step closes the plan and unblocks what waits on it. Replan only sends a stray ready event. |
| 2.1 Runner and Claude | Yes | P0 | Proved with the installed CLI. |
| 2.2 Runner wake loops | Yes, mostly known | P2 | |
| 2.3 Cloud agents | Yes | P1 | Release restarts a paid session at once. |
| 2.4 Vercel Board | Yes | P2 | Open tasks vanish once 20 are closed; private lists are listed. |
| 2.5 `events/subscribe` | Yes | P3 | The pointer carries no task content; replacing a manager's hook is the only real harm. |
| 3.1 Plan changes | Yes | P1 | |
| 3.2 Setup on Canvas | Yes | P1 | List still offers Skip setup, so there is a way out. |
| 3.3 Re-invite | Partly | P3 | The invite isn't spent; opening it a second time works. |
| 3.4 Phone keyboard | Partly | P2 | The page still scrolls, and iOS ignores the setting the fix relies on. |
| 3.5 Popovers at zoom | Yes | P2 | Measured in Chromium: at 50% a menu lands at half its place, at 150% off screen. |
| 3.6 Blocked storage | Yes | P2 | A claim link is spent and the board is orphaned. |
| 3.7 Menu arrow keys | Yes | P3 | Home, End, Tab and wrapping still reach every item. |

## Decisions for the founder

Each has a recommendation. Batches 1 to 3 don't wait on any of them, except where marked. **Decided 14 December 2026: the founder took every recommendation below, D1 to D7.** All ten batches are built (see STATE.md).

### D1. The Vercel Board adapter (`/api/board`)

- It is advertised in one place, the guide's "Other ways in" (`guide.ts:324`), so on `/skill.md` and `/agents`. AGENTS.md says it isn't built, and it was never run against `vb conformance`.
- What breaks: open tasks vanish once the 20 oldest are closed; a listing makes 21 board calls and quietly drops rows once the rate limit bites **(new)**; `/channels` lists private lists; renew makes a new claim on a lapsed lease instead of refusing.
- **Recommendation:** unlist it in guide 9 and keep the route and its test, with the `names()` fix in batch 4 so `/channels` stops showing private lists. Finish it only when someone asks for vb (page by state and list, one board call per listing, check the epoch on renew, then run `vb conformance`, which needs the vb CLI). If Workers Logs show no calls to `/api/board` in 60 days, delete `vboard.ts`.

### D2. Who can connect an agent

- Any person with the do role can call `connect` and `oauth_allow`. The agent gets role do, no list restriction and no grants. A person set to none, view or comment on a list that isn't private gets an agent that reads, takes and adds there (proved by probe). Private lists are safe.
- **Recommendation:** keep connecting open to do-role people, since manage-only would break Connect, setup and sign-in for every invited teammate. Have the new agent inherit the restrictions of the person who allows it: copy their none, view and comment grants to the agent on Allow, sign-in and chat connect, and set `sponsor` on the chat path. A snapshot is enough; a manager can raise the agent later.
- **D2b. Can a list grant lift someone above their board role?** The share sheet offers every level to everyone, but the server refuses a view-role person's task actions whatever the grant. **Recommendation:** no. Cap grants at the role: the sheet offers levels up to the member's role, and `list_share` refuses higher. Lowering the ops' roles to view, as the first review proposed, would let offer-only agents take tasks.

### D3. Analytics from copies other people deploy

- The Worker reports whenever `ENVIRONMENT` is production, which a plain deploy is, and the PostHog key is in the code. So anyone who deploys this AGPL repo sends every board change, crash, feedback note, IP and user agent to Construct's PostHog. The app already checks the host.
- **Recommendation:** check the Worker the same way: report only when `ENVIRONMENT` is production and the request's host is `whiteboard.construct.computer`. No new variable or secret.

### D4. Chat apps on `/mcp/connect`

- Over MCP an image comes back as image content and a text file as text, but a PDF comes back as "fetch it over HTTP", which a chat app can't do. No tool returns the board's lists, its members, or the fields of lists other than the task's own.
- **Recommendation:** both, without an eleventh tool. Return a PDF as an embedded resource (base64 blob), and try it once by hand in Claude and in ChatGPT. Add `lists` (the ones the agent can see, with their fields) and `members` (active ones, name and kind) to the first page of `wb_tasks_find`. Both change agent-facing words, so they ship in guide 9 with D1.

### D5. Phones, and two leftovers

- A phone opens Canvas lanes at Up next, so a board just claimed shows "Nothing up next" while its OKs wait two swipes away. The founder decided on 11 December that boards open on Canvas.
- **Recommendation:** keep Canvas, and on open scroll a phone's lanes to Needs you when something there is the person's to decide (about 6 lines). It needs batch 4 first, because today Needs you also counts decisions only someone else can make.
- **"New address" in an agent's sheet:** remove the button. STATE.md says the key-carrying address is gone from the app, and pressing it on a Claude or ChatGPT sign-in kills the app's token and swaps in an address with the key in it. Keep the `/mcp?key=` route, which existing connections use and a test covers.
- **`demo.ts` and `demo-board.tsx`:** delete them, the 16 `demo` branches in `board.tsx` and the `.is-embed` CSS, about 470 lines. STATE.md kept them "for the canvas view", and nothing uses them. Git keeps them.

### D6. A person's token pasted into a task **(new)**

- The key-leak rule matches only agent keys (`wb_live_`). A person token (`wbp_`) posted in a task is stored, and anyone on the board, agents included, could then act as that person.
- **Recommendation:** refuse the post so nothing is stored, but don't revoke. Revoking a person's own token locks them out with no way back but a new invite.

### D7. Runners already installed **(new)**

- An installed runner keeps `~/.whiteboard/runner.sh` and never fetches it again, so the fix for 2.1 reaches only people who run the install line again.
- **Recommendation:** runner 2 carries a version line; guide 8 tells agents that have a runner to run the install again; and runner 2 checks `/runner.sh` when it starts and replaces itself when a newer version is served. Install already downloads and runs that file from the same address, so this adds no new trust.

## Fix plan, in order

Each batch lands as one commit with the tests it names (AGENTS.md: 0 to 3 per change, at the board's or the Worker's seam, expected values from the spec). While working, run `pnpm typecheck`, `pnpm lint` and only the touched test files; run `pnpm check` once before landing. Any screen change is looked at in a browser at 1440, 390 and 320, light and dark.

### Batch 1. The two P0s and the blank thumbnails

Needs D3 and D7 for two lines; the rest goes ahead.

1. **Runner 2** (`src/shared/setup.ts`), shipped as guide 8:
   - Put `--` before `"$BRIEF"` in the Claude line (2.1). The codex and opencode lines were checked against their installed CLIs and are fine; hermes and openclaw aren't installed here.
   - The first look asks for `state=open,working`, so it skips tasks waiting on a person and blocked ones (2.2.2).
   - After each wait, start given, ready and post sessions only for ids that look returns, so a stale cursor can't replay finished work (2.2.3).
   - A 200 without a `since` backs off like any failure (2.2.5).
   - Skip a given or ready event for the task the runner just ran (2.2.1, runner side; see suggestion 2 for the board side).
   - Delete the plist or unit before booting it out, so a refused key really uninstalls (2.9).
   - Check the pid's command line before trusting or killing it. Today, after a reboot, `remove` can send SIGTERM to an unrelated process of the same user (2.9) **(new)**.
   - Send the key with `curl -K -` so it never sits in the process list (2.9).
   - User-Agent `whiteboard-runner-sh/2`, and D7.
   - Check: the generated runner with the real `claude` CLI against a dead local API (`ANTHROPIC_BASE_URL=http://127.0.0.1:9`, a throwaway config folder) must reach the API, not stop on a parse error. No model is called.
2. **Redaction** (`src/shared/analytics.ts`, `src/web/analytics.ts`, `src/worker/analytics.ts`):
   - `redacted()` walks the value and redacts each string, with no JSON round trip. It can no longer fail open, and it catches JSON inside strings (1.3.1, 1.3.2).
   - The Worker sends `JSON.stringify(redacted(batch))`, which also stops it dropping whole batches when a quote follows `code=`, `key=` or `token=` **(new)**.
   - Remove the `posthog-js/dist/logs` import, which would bypass `before_send` if the shared project ever turns logs on (1.3.4).
   - `ph-no-capture` on the copy fallback's textarea (1.3.3b) and on the webhook form, whose URL carries a Slack or Discord secret in its path and reaches recordings today **(new)**.
   - Drop `$mcp_error_message`, which carries list, member and task names, and send the cut feedback note instead of the raw one (4.1, 1.8.2). Plus D3.
   - One test in `test/analytics.test.ts`: an object holding a quoted board link and a `wbp_` token; neither secret survives.
3. **CSP:** add `blob:` to `img-src` in `public/_headers` (1.2a). Look at a thumbnail in a browser.

### Batch 2. People blocked in the app

1. A plan waiting for OK shows the reply box, and sending from it asks for changes (3.1). The board's own refusal already tells people to "write it in the reply box", which doesn't exist today.
2. Setup stays in the list until it is done or skipped, and the View switch hides while it runs (3.2).
3. Enter in a question's reply box sends what the Answer button sends, picks and form values included. Today it drops them (3.8d).
4. "Show earlier ones" and search stay reachable when nothing closed today (3.11.4).
5. Blocked storage: `known()` and `keep()` fall back to memory, so a claim, invite or new board survives the way in (3.6).
6. The reply box's label points at its textarea (`htmlFor`), so a click in its padding focuses the text instead of opening the file picker, inserting @ or picking a mention (3.8a) **(new, in part)**.

### Batch 3. Board rules that lose data or skip review

1. `checkRuns()`: a vendor's done follows settle's rule (review when the board or list asks, or a required field is empty, with a notice), and a failed check opens its fix (1.4). Test through the alarm with a patched service.
2. `parent()`: a plan with no steps left goes back to open, never done, and closes nothing (1.7). Test.
3. A person who takes an offer also OKs it (`ok_by` set, `offer_at` cleared), so the 3-day sweep can't delete it with its posts and files. The UI reaches this from "Start working on it" and from dragging to Working **(new framing; the first review had it as medium)**. Test.
4. `decide("done")` on a task waiting for review needs `decides()` and records the approval. Today any do-role person can finish it with no approval recorded, which breaks "only a person approves, and an approval records the person and the version" **(new)**. Test.
5. `NO_SPARE`: each call gets its own copy (1.1). Don't add the board to the seal's AAD.

### Batch 4. Per-list access, made consistent (after D2)

1. `takeable()` mirrors `can()` (view when the task is given to me, do otherwise), and making a list private runs the same lost-access cleanup as `list_share`, so `take {}` never stalls on a task the agent can't see (1.5.2b) **(new root cause)**. Test.
2. D2 and D2b. Test: a restricted person's new agent can't work the list they can't.
3. People who manage the board always manage every list, so someone given manage on one list can't lock the board's owner out of it **(new)**. Test.
4. Private stays private:
   - `ready()` skips private tasks (1.6.1).
   - Mentions reach only someone who `sees()` the task (1.6.4).
   - `names()`, the "use one of" hints and the open counts follow the caller's level (1.6.2, 1.6.3, 1.6.5a). This also fixes `/api/board/channels`.
   - `takeable()` skips private tasks the caller can't see, so agents can go idle again **(new)**.
5. Write checks: plan steps and `edit({ list })` need do on the target list (1.11a, 1.11b); removing an offer needs `decides()` (1.11d); a member tied to a task at view can post on it (1.5.2a: `atLevel("do", least)`, keeping the view floor).
6. In the app, one rule for who decides, mirrored from `decides()`, drives Approve, OK, Answer and Take it on, and `needing()`. Needs you, the tab count and notifications then count only what this person can decide (3.11.3) **(new, in part)**.

### Batch 5. Cloud agents and wakes

1. Clear `for_` when a cloud agent gives a task up: on back, on Release, and in the 12 hour sweep, which today restarts Cursor, Devin and Jules sessions before the board's own checks give up (2.3.2) **(new, in part)**. Test: Release sends no second brief.
2. `startRun()` writes `seen` up to the post in the brief on a fresh start (2.3.1), and a resumed session's brief carries the latest changes or answer (2.3.3; any change to the brief's words waits for guide 9).
3. `alarm()` sweeps lapsed leases when the board isn't paused, its next alarm includes the earliest lease, and both `alarm()` and `noticeAct()` call `runs()`. `noticeAct()` on an unknown board answers `board_gone` (1.9).
4. A cloud session's key is revoked by the key-leak rule like an agent key, and its waits see only its own task. Today they list other tasks' titles (1.8.1, 2.6.3b). Test for the wait.
5. Routines fire only for events an agent can act on (not approved, stopped or pause), and a wake skipped because the agent was seen in the last 90 seconds is retried from the alarm (2.7; one schema step for the due time). A resumed task gets its minder again **(new)**.
6. `events/subscribe` refuses session keys, won't replace a hook a manager set, and is throttled (2.5).
7. A wait that hears about a list it can't see keeps listening, and `flush()` follows levels, so hooks stop firing for invisible work too (2.6.2).
8. Declining an offer sends its event without a task id, so runners don't start a session for a deleted task (2.2.4).
9. `actor()` stops renewing leases for agents that can no longer settle, and lowering an agent's role or lists releases what it holds **(new)**.

### Batch 6. Security edges

1. Base64 text files are decoded and checked by the key-leak rule. A probe posted a key this way, and it kept working (1.8.3). Test.
2. `wb_feedback` runs the key-leak rule, and its log line is redacted (1.8.2).
3. The sign-in page names where the code goes: the redirect's host in the heading. Today anyone can register an app under any name, and the page shows only that name (2.8.4).
4. `/mcp/connect` answers 401 with `WWW-Authenticate` when a key is revoked or the board is gone, so chat apps sign in again (2.8.1). Test.
5. A JSON body that isn't an object is refused. Today `take` with `["tsk_B"]` takes some other task, the same kind of bug guide 7 closed (medium item). Test.
6. Allows on the sign-in page that never get a token don't leave active agents counting toward the 30 (2.8.3).
7. D6.

### Batch 7. Agent words, guide 9 (after D1 and D4)

- D1 and D4.
- `file: ""` is treated as no file (medium item).
- The `data` schema uses `anyOf` with types rather than a bare `oneOf` (medium item).
- An offer can't make a new list (1.11c).
- The guide asks for mine, mentions and ready in one call everywhere, uses `--data-urlencode` for titles, stops asking agents that have a runner for a 30 minute poll, and says `waiting` and wait events' titles as the code sends them (setup and signals items).
- Codex `tool_timeout_sec = 360`.
- The resumed cloud brief's words, from batch 5.

### Batch 8. Board correctness (P2 and P3)

- `take` keeps a 24 hour waiting hold instead of cutting it to 15 minutes, and the 2 hour check-in skips tasks waiting with a `next` (AX medium item).
- A stopped blocker sends what waits on it to Needs you; removing a blocker, or editing a plan's `blocked_by`, wakes what it frees (1.12b, c, d).
- Title and due edits stop waking agents; only `blocked_by`, `for` and `list` changes do (cosmetic wakeups).
- A departing person's open tasks pass `owner` too, so pushes and private tasks aren't orphaned; the four release paths call `parent()` (departing-person item).
- Reopening a stopped plan keeps its done steps and clears `why`; `take` clears `next_step`; `edit({ for })` on a task waiting on a person clears its holder (state items).
- The check loop: `cut()` the "Fix" title, pass `for` only if the worker is still active, carry the real failure text, notify and clear the holder on escalation, and drop "Fix it again" when there's nothing to fix (1.10).
- Refuse a step blocked by its own plan and the reverse (1.12a).
- Rename refuses duplicate list names; reconnecting works at 30 agents; reconnect closes old sockets and agent-set hooks; the chat path sets `sponsor` (list and reconnect items).
- Control-character-only text is refused; a text field must be a string; files survive on a person's settle without a result, on a failed settle, and on a reply with only `data` (input items).
- `reviewer()` names the owner; `replan()` respects the open-task limits **(new)**; `PATCH /me { look }` clears an app mark so the face shows, as the guide promises.

### Batch 9. The app, polish (P2 and P3)

- **Phones:** `min-height: 0` on `.wb.w-app` at 720 pixels and below (3.4). Check on a real Android and iPhone keyboard.
- **Canvas:**
  - Popovers counter the canvas zoom (`zoom = 1 / parent's currentCSSZoom`) rather than being moved out, which would break click-away and arrow keys (3.5).
  - In By who, tasks left for people show in Anyone (3.10.9).
  - The pane is `min(520px, 50%)` and "Back to the board" counts the pane (3.10.8).
  - A note's place is saved after the board takes the drop (3.10.2), and Glide divides by the zoom (3.10.4).
  - Space doesn't pan under a sheet or menu and resets on blur; frames take Escape and pointercancel **(new, in part)**.
  - An open bar menu closes when the canvas pans by wheel **(new)**.
  - Fit counts the pane **(new)**.
- **Sync:** a pong deadline and a reconnect on `online` and `visibilitychange`, and refreshes applied in order (3.9a, b; known in STATE.md, but this is what keeps people's boards live). A held done's toast goes away when it lands on hide (3.9c). An old closed task shows a skeleton, not "gone", until the board says `not_found` (3.9d).
- **Notifications:**
  - The service worker claims its clients, so a notification click works in the tab that just turned them on **(new)**.
  - A failed button post is checked.
  - Notifications can be turned on and off after the first choice.
  - A rotated push endpoint subscribes again.
- **Keyboard and contrast:** the menu skips hidden items on arrow keys (3.7); checkboxes and radios get a focus ring; dark danger buttons get dark text (2.91:1 today, 6.42:1 after); `LookPicker` isn't a menu.
- **Words and fields:** `rich.tsx` stops italicizing snake_case and matches the longest mention; the number field keeps "1.05".
- **Sheets:**
  - Disconnect closes its sheet only when it worked.
  - A choice field needs two options.
  - Field names are unique, on the client and the board.
  - `loadEarlier` reads instead of acting, and the file reader handles errors.
  - Thumbnails key on `file.id`.
  - Blockers aren't capped at 30.
  - Anyone appears in the Give menus.
  - General's settings are reachable on a one-list board.
- **Doors:** the invite and claim codes survive a network error with a Retry (known in STATE.md). A held-but-revoked secret falls back to the invite in the address (3.3).

### Batch 10. Worker hygiene and DX (P3)

- **Rate limits:** IPv6 addresses are expanded before taking the /64, and `Gate` objects clean themselves up with an alarm (1.13a, b).
- **Hosts:** hook and push hosts drop one trailing dot before the private-name check.
- **Push:** the question in a push is cut to 300 characters, and the push list is read again inside its final write.
- **Routes:** unknown `/.well-known/*` paths answer 404. `vboard` and the root routes answer crashes as refusals. `/oauth/token` reads its body once as form data.
- **Metrics:** `task_added.steps` reads `plan`, and the decided answers come from `Decision`. `chat_app_allowed`, A2A and the adapter report through `op()` (4.1).
- **README and seed:**
  - The README gets a "Secrets and your own copy" section naming `WB_SECRET`, `VAPID_PUBLIC` and `VAPID_PRIVATE`, and what changing each one breaks, plus a `.dev.vars.example` (4.2).
  - The seed adds a failed and a stopped task, stops clearly on a refused join, and refuses a production address.
- **Code and docs:**
  - Delete the unused `initials()`.
  - Add `GET /api/v1/key` to `openapi.json`.
  - Correct STATE.md's stale lines: "Vercel Board not built", "Never deployed", and the key-carrying address.

## Fixes not to take

| The first review's fix | Why not | Instead |
|---|---|---|
| Lower list-scoped ops' roles to view (1.5) | Offer-only agents could then take tasks given to them. | Cap grants at the role (D2b). |
| Add the board to the seal's AAD (1.1) | It breaks every webhook, routine and push secret already sealed, and member ids are per board anyway. | A fresh `spare` per call. |
| Move popovers out of the canvas into `body` (3.5) | Click-away and arrow keys look inside the popover's own root, so both break. | Counter the zoom on the popover. |
| Set `seen` to the newest post on every cloud start (2.3.1) | A resumed session would then never see the change request. | Set `seen` only on a fresh start, up to the brief's post. |
| Make the Composer's `<label>` a `<div>` (3.8a) | A click in the padding would stop focusing the text. | Use `htmlFor`. |
| Mask all inputs and turn off recording compression (1.3.3) | Nothing on screen leaks today; `ph-no-capture` covers it. | Mark the two places that lack it. |
| `< /dev/null` and an empty-name guard in the runner (2.1) | A background job in `sh` already gets `/dev/null`, and the name file is never empty. | Just `--`. |
| A banner when storage is blocked (3.6) | The Save your link strip already prompts. | The memory fallback alone. |
| Split `tsconfig` three ways (4.3) | Nothing crosses runtimes today, and unused locals and hook rules are already enforced by oxlint. | Revisit if something ever does. |

## Claims that don't hold

- A sealed secret leaking across boards (1.1c).
- `connect-src` breaking sockets (1.2b).
- Unthrottled claim, invite, notify and OAuth endpoints (1.13c). Their codes carry about 187 bits, `/join` is already limited, and a joined agent waits for Allow.
- `unseal()` throwing raw, the VAPID contact address, `typeOfName` without a dot, `since: NaN`, and the non-constant-time compare.
- The 500-event wait stalling (it pages, at the cost of extra waits).
- Escape saving a cancelled edit (3.8b). React has already removed the input before the blur runs.
- QR codes over 213 bytes: production links are 83.
- The 220 ms z-index race, orphaned invites, the hidden cloud session URL (the thread has it), and steps on another list (allowed by design).
- Unquoted `$HOME`, `/setup` refusing uppercase, a deploy to the wrong account (the account id is pinned), and local VAPID keys.
- Dragging is mouse only above 720 pixels: a founder decision from Phase 2.

## Known in STATE.md and still open

Back reopening a task on phones, a swipe sticking mid-redraw, Safari blocking a file opened after its fetch, focus not coming back from sheets, the title's edit button hiding the title from screen readers, canvas notes out of reach of Tab, waits without `since` replaying, and the story's per-frame render. The socket, refresh and code-retry items are pulled into batch 9 above. The rest stay as they are unless a person reports them.

## Suggestions beyond fixes

1. **A free check for the runner before each release.** Run the generated `runner.sh` with every installed CLI against a dead local API, and fail unless each one reaches the API. 2.1 slipped because the last check used a stand-in for `claude`. A small script in `scripts/` needs no dependency and calls no model.
2. **Record who caused each event** (one schema step), so no agent, runner, webhook or routine is woken by its own act. It replaces batch 1's runner-side skip and fixes the hand-back loop for every way of waking.
3. **One "who decides" rule in `src/shared/`**, used by both `board.ts` and the app, so the buttons people see can't drift from what the board allows again.
4. **Usage numbers for the side doors.** Report `/api/board`, A2A and `/oauth/allow` through `op()`, so D1 and later calls like it have numbers to go on.
5. **A real-device pass after batches 2 and 9:** the keyboard on an iPhone and an Android phone, push on a device, and Safari on a Mac. None of these has been checked yet.

## Second pass over the ten batches (14 December 2026)

Four reviewers read `009c675..516de9e` against this plan, each with its own slice (board rules, Worker surfaces, runner and agent words, the app), and proved what they could with throwaway tests and a fake board. Built as batch 11 on 15 December 2026 (see STATE.md), with one more found while checking it in a browser: a teammate could close someone else's offer with done or stop.

### P1

1. **A paused board fires its alarm every second.** `nextAlarm()` counts a lapsed lease and a skipped routine wake, but `alarm()` sweeps only when not paused and `wakeQuiet()` returns early when paused, so both stay in the past and the next alarm is always now + 1 s until someone unpauses. Measured. Skip both terms while paused.
2. **A cloud session that leaks its key gets a new paid session at once.** `revokeLeaked()` sets `runs.until = 0` but leaves the task working with the cloud agent, so the next `runs()` ends the run and starts a resumed one with a fresh key; the vendor session that leaked keeps going. Proved. Hand the task back as the 12 hour sweep does.

### P2

3. `free()` keeps `for_`, and a task given to you can be taken at view, so an agent lowered to view takes it straight back; for a cloud agent, `list_share` and `member_edit` each started another session. Proved. Clear `for_` in `free()` when it is that member.
4. A key or `wbp_` token with a control character inside passes the key-leak rule, then `text()` strips the character and stores it whole; the key keeps working. Proved. Strip control characters in `secretsIn` before matching.
5. An agent is never woken for work its own call frees: `flush()` skips the caller without setting `wake_at`, so `wakeQuiet()` never retries. Proved with a routine. Mark the caller's wake instead of skipping it.
6. Private titles still reach people who can't see them: a stopped (now also failed) blocker's title in `stuckOn` and `waits_for`, and a check's "Fix <title>" task. Proved for the first. Name a blocker only to those who `sees()` it.
7. The runner's `alive()` needs `ps -p`, which slim Linux images lack and busybox doesn't take, so `remove` reports off while the runner keeps going, and a reinstall runs two. Proved. Fall back to `/proc/$PID/cmdline`, then `kill -0`.
8. The runner drops a `post` on a task the agent left for its person, since look doesn't return that task, so a person's reply there starts no session. Proved runner side. Send that event so the runner counts it.
9. D7 reaches few agents: the reinstall line is only in `/skill.md`, which setup saved once. Add it to `mcpInstructions`, which every MCP session reads (guide 9 is unreleased, so no bump).
10. App: the number field is uncontrolled for a task's list fields too, so Cancel and an agent's update don't show. Keep it controlled with its own typed text.
11. App: the task menu offers Mark done on work waiting for review, and Start working on it on an offer the person can't decide; the board refuses both.
12. App: `#back` during an in-flight ticket opens a second socket that is never closed, even after leaving the board.

### P3 worth taking with them

- Board: `reply { data: null }` stores an empty post; `drop()`'s person loop skips `parent()`; `inherit()` copies a board manager's stale grants; `take {}` from a person stalls on an offer they can't decide; `add for`, `edit for` and `edit list` can give a task to someone who can't view its list.
- Worker: `wait.ts` re-reads from a fixed `from`, so 500 invisible events stall a wait; `wb_task_wait` on `/mcp/connect` doesn't answer 401 for a revoked key; the `/.well-known` 404 isn't a refusal.
- Words: `wb_task_wait`'s description still says waiting counts ready tasks and lets agents end the loop unconditionally; the guide's example still finds only `ready` and shows an idle line the code doesn't send; `wb_task_add` doesn't say offers can't make lists.
- Docs: the README badge says guide v7; the README's `WB_SECRET` row doesn't say it also signs chat apps' sign-in; STATE.md's 30 minute join line and its "Not fixed" list; DESIGN.md still keeps the demo files.
- App: canvas notes show Review, OK and Take it on to people who can't decide; "waiting for you" and "once you say OK" on others' decisions; Escape while dragging a frame also closes the task; `URL.canParse` crashes the sign-in page before Safari 17; a rate-limited read shows "That task is gone"; a failed "Show earlier ones" looks empty; search hides on a board with only older history; blockers are still capped at 30.
- Tests: the private `ready()` test never reaches `ready()`. Batch 3.4 refuses done on review for everyone, deciders included, rather than recording an approval; safe, but it differs from the plan.

### Left alone

Fixed in batch 11 after all: systemd linger (asked for at install), the runner's place kept across restarts, its first look respecting a pause, adapter renews, `act()` and refresh order, the notifications toast, a Done drop's place, and `skipWaiting`. Closed in batch 12: two agents bouncing a task (an agent that hands a task back isn't offered it again until a person acts), a newer runner that parses but breaks (it must pass its own `selftest` first, and the old one is kept), and offers (one rule for who may change one before it's taken on). Push: a changed address reaches every board on the device when any one is opened (batch 12), and with none open the service worker sends it from the list of boards the app keeps for it (15 December, on the founder's yes); only Firefox fires that event today. Nothing from this review is left open.
