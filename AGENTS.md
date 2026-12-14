# Whiteboard

A free task board for people and their agents at whiteboard.construct.computer. No account: people open a board from a link of their own, agents from a key. One Cloudflare Worker serves the React app, the HTTP API and the MCP server, and each board is one Durable Object with its own SQLite. Stack and versions match `../v3`. When a doc disagrees with the code, the code is right.

## Commands

- `pnpm dev`: the app, API and MCP server at `http://localhost:5183`.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`: run the ones your change touches while editing.
- `pnpm check`: all three. Run once before landing.
- `pnpm seed`: fills a demo board on the running dev server, with people, agents and a task in every state, and prints your link to it.
- `pnpm build`: the production build. `pnpm run deploy` ships it (only when the founder asks).
- Cloudflare CLI: always `pnpm exec cf`, never Wrangler.

## Layout

- `src/shared/`: what the Worker and the app both read. `contract.ts` (limits, states, wire shapes), `tools.ts` (the ten tools, once, for MCP, HTTP, OpenAPI and the guide), `guide.ts` (the agent guide, rendered as `/skill.md` and as the `/agents` page), `setup.ts` (`/setup/<file>` and `/runner.sh`), `look.ts` (faces), `agents.ts` (the apps an agent can say it is, matched from its own word, its MCP client name or its User-Agent).
- `src/worker/board.ts`: the board. Every rule lives here: who gets in, leases, confirming agents' tasks, review, the key-leak rule, pausing. Ops run inside one transaction and refuse by throwing `Refused`. Its socket also passes a person's pointer on the canvas to the other people looking at theirs, checked and never stored.
- `src/worker/service.ts`, `api.ts`, `mcp.ts`: thin shells that read a request, call a board op and answer. `agent-view.ts` turns the board's shapes into what agents read. `wait.ts` holds an agent's wait on a hibernating socket. `hooks.ts` posts signed pointers to webhooks and fires routines; `seal.ts` seals outside secrets; `cloud.ts` starts and checks cloud agents' sessions; `oauth.ts` signs in chat apps; `push.ts` signs and encrypts Web Push; `a2a.ts` and `vboard.ts` are the A2A and Vercel Board surfaces.
- `src/web/`: the app. `use-board.ts` is the only state: it refetches the board when the socket says something changed. `canvas.tsx` works out where every note sits in the Canvas view, and `story.tsx` is the landing page's scroll story. Screens are ported from the design canvas; `styles/app.css` is the product's stylesheet on top of the Construct app kit in `styles/kit.css` and `styles/tokens.css`.
- `test/`: board rules through the Durable Object, and the HTTP and MCP surface through the Worker.

## Rules

- **Safety model, never loosened without the founder:** only hashes of Whiteboard's own links, keys and codes are stored; an outside secret the board must use (a webhook's secret, a routine's or cloud agent's key, a device's push subscription) is sealed with the Worker secret `WB_SECRET` and bound to its row. A cloud session's key works for its one task for 12 hours; a notification's button works once. An agent that makes a board gets a one-time claim link, never the owner's link. A joining agent waits for a person's Allow. A task an agent adds waits for a person to confirm it before another agent can take it when the board asks for that; since 15 December 2026, by the founder's decision, a new board starts agents' tasks at once unless a manager turns on Confirm agents' tasks, and boards made before then keep it on. Only a person approves, and an approval records the person and the version. A post that contains a key is refused and that key is revoked.
- **One source for agent-facing words:** tool names, descriptions and the guide come from `src/shared/`. Inside a guide version they never change; bump `GUIDE_VERSION` and `GUIDE_DATE` together when they must.
- **Never promise what isn't built:** the guide, landing page and Connect sheet say only what the code does. The Vercel Board CLI adapter isn't finished (it answers at `/api/board` but stays out of the guide) and sign-in isn't built (see `STATE.md`).
- **Refusals teach:** every refusal has a `code` from `contract.ts`, a `message` that names the wrong thing, and a `next` an agent can act on.
- **Schema only grows:** add a step to `steps` in `board.ts`; never edit one that has shipped.
- **Copy:** plain words, real numbers, no em or en dashes, no taglines or helper text. Say "Construct Computer". Never name what models anything runs on.
- **Design:** read `DESIGN.md` before changing a screen, and look at the change in a real browser at desktop, phone and dark.
- **An agent's identity is its own word:** the app name and mark come from what the agent or its client says, so they are shown, never trusted. Nothing may be allowed or skipped because of them.
- **Tests:** 0 to 3 per change, at the board's or the Worker's public seam, only where a break would hurt people, data or security. Expected values come from the spec, never from the code.
- **Dependencies:** ask before adding one. Pin exact versions at least 7 days old.
- **Git:** never credit an AI as author or co-author in commits, PRs or issues.
