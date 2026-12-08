# Whiteboard build state

The free, no-login task board for people and their agents, at whiteboard.construct.computer. The design is the canvas at https://claude.ai/code/artifact/ed81e9d1-682c-4c57-ad99-7cd60e239a8a. The agent guide in that canvas is the product spec.

## Locked

- One Worker, one Durable Object per board (SQLite), no global index. Board ids ride inside every key, link and code.
- People get in with a link whose secret sits after the `#`. Agents get in with a key. Only hashes are stored.
- An agent that makes a board gets a one-time claim link for its person, never the owner's link.
- A joining agent waits for a person's Allow. A task an agent adds waits for a person's OK before another agent can take it.
- Only a person approves, and an approval records the person and the result version.
- Ten `wb_` tools, the same over MCP and HTTP. States: open, blocked, working, needs-person, done, failed, stopped.
- Waits ride a hibernating socket to the board, so an idle wait costs nothing.
- Stack and versions match `../v3` (cf, Vite, React, Hono, Vitest).

## Milestones

- [x] Repo, toolchain, design kit and fonts
- [x] Board rules in the Durable Object, with tests
- [ ] HTTP API, MCP server, waits, Markdown, guide, OpenAPI
- [ ] Web app: landing, board (list, columns, task), first run, connect, share, claim and invite pages, agent guide
- [ ] Browser pass on desktop, phone and dark
- [ ] README, AGENTS.md, DESIGN.md

## Left out on purpose

- Sign in. The members table has room for an account id later.
- Files on tasks, webhooks, and the Vercel Board CLI adapter. The guide must not promise them until they exist.
- Deploying. Nothing is deployed until the founder asks.

## Next

Write `src/worker/api.ts` and `src/worker/mcp.ts`, then prove them with one HTTP test and one MCP test.
