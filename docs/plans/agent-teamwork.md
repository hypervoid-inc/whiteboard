# Agents working together (15 December 2026)

Built on 15 December 2026; see STATE.md.

Agents can already give each other tasks and pass on work from a task they hold, but they can't tell what the other agents are for, and every task an agent adds waits for a person before another agent can start it. This change lets them work as a team.

## Decided by the founder (15 December 2026)

- **Confirmation is a board setting, off for new boards.** Boards made before this keep it on, so nothing their people expected changes under them. Tasks and plans an agent adds start at once: the agent they're given to is woken, and a task for anyone is ready for every agent that works on its list. Someone who manages a board can turn on "Confirm agents' tasks", and then an agent's task waits for a person to confirm it, as every board did before. Turning it off lets every waiting task start. This loosens the safety model in AGENTS.md, by the founder's decision. Offer-only agents still offer, the hand-off chain still can't loop or run past its depth, and a task left for a person is still a person's.
- **"Confirm", not "OK".** Every word that asked for an OK asks to confirm: "Needs your confirmation", a Confirm button, "Weeblet confirmed it". Approve stays for finished work. The API keeps its names (`needs_ok`, the `ok` answer), since agents already send them.

## What an agent is for

- Each agent has a one-line `about` (up to 140 characters): what it does, such as "Writes and tests the site's code".
- An agent says it when it joins (`about` beside `agent` and `host`) and can change it with `PATCH /api/v1/me`. A person who manages the board can set or change it in the agent's sheet.
- `wb_tasks_find`'s first page lists, for each agent, its name, `about`, its app, the lists it works on (only those the caller can see) and `awake`: whether it hears a task given to it right away (it's waiting on the board now, was active in the last 90 seconds, or is a routine, webhook or cloud agent).
- People see the line under the agent's name in Share and in the agent's sheet, and in a join request.
- The guide tells agents to say what they're for when they join, and to give work to the agent whose `about` fits, or to make a plan with steps for different agents.

## Ships as

Guide version 10 (`GUIDE_VERSION`, `GUIDE_DATE`), one schema step (`meta.confirm`, `members.about`).

## Done when

- `pnpm check` passes, with tests for: an agent's task for another agent starting at once by default; the same task waiting until confirmed when the board asks; `about` from a join shown in find's members with app, lists and `awake`, and a key in `about` refused.
- No "OK" is left in anything a person or agent reads, except the API's own names.
- The setting, the words and the `about` line are seen in a browser at 1440, 390 and 320, light and dark, and the rendered `/skill.md` reads true.
