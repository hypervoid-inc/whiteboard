# Whiteboard design

The design canvas is the source: https://claude.ai/code/artifact/ed81e9d1-682c-4c57-ad99-7cd60e239a8a. The app is built on the Construct app kit (Jelly look): `src/web/styles/tokens.css` and `kit.css` are copied from it and never edited by hand. Everything Whiteboard adds is in `src/web/styles/app.css`, with every class starting `w-` so nothing collides with the kit.

## Scales

- Type: 13 meta, 15 interface, 16 reading, 18 lede, 24 titles, 40 section, 70 hero. Bricolage Grotesque for headings, Inter for text, JetBrains Mono for code.
- Spacing: 4 8 12 16 24 32 48 64 96 120.
- Radii: 8 inner controls, 12 rows and inner boxes, 20 cards, 24 windows and sheets.
- Colour comes from the kit's tokens (`--paper`, `--surface`, `--sunken`, `--ink`, `--muted`, `--line`, `--accent`). Status uses `--w-good`, `--w-warn`, `--w-bad`. Light and dark follow the system through `public/theme.js`.

## Rules

- One filled button per view. Everything else is outlined or ghost.
- A round face is a person and a square face is an agent, everywhere, including the logo.
- A task's state is its ring: empty open, dashed blocked, half working, amber needs you, green done, red failed, grey stopped.
- No taglines, eyebrows or helper text. If a screen needs explaining, fix the layout.
- No glows, gradients, dot grids or decorative corners.
- Works at 390 pixels wide with no sideways scroll, and in dark.

## On the board

- Strips at the top of the board say what a person should do next: someone wants to join, the welcome after claiming, an agent that isn't listening, the notifications offer, and Save your link. Each closes for good once handled, and none shows while a sheet is open.
- A person ticks a task done from its ring. The tick shows faintly when the row is hovered and always on touch screens, and the toast offers Undo.
- Results and posts are drawn from a safe Markdown subset (`src/web/rich.tsx`), as React elements, never as HTML. Earlier versions of a result fold to one line.
- Files are chips with their type and size, and images show a thumbnail. A file opens from a copy fetched with the person's own link, never from a public address.
- What needs a person shows in the tab: the count in the title and a dot on the icon.

## Faces

Nobody is shown as initials. Everyone has a face made of three choices, a tint, a pair of eyes and a mouth (`src/shared/look.ts`), drawn by `Face` in `src/web/face.tsx`. People are round with round features and agents are square with square ones, the same rule as the logo. The board gives each newcomer the tint it has used least. Anyone can change their own face, and whoever manages the board can change an agent's.

An agent that says what app it is wears that app's own mark instead, on a plain paper tile so the mark keeps its colours in light and dark (`src/shared/agents.ts` knows the apps, `src/web/marks.ts` holds the marks, copied from the ones Construct's site and app already show). All marks are cropped to their own bounds and drawn at one size. A person can give such an agent a face instead. The landing page's board is a working sample (`src/web/demo.ts`, `demo-board.tsx`): the real board screen over a board kept in the tab, with three people and agents drawn at random from the known apps, wearing their marks. Every press works on it, and a short script has the agents take, report and finish work while it is on screen. The founder asked for real app marks there on 8 December 2026.

## Logo

A blue rounded square face with ink features: a round left eye (a person), a square right eye (an agent) and a W for the mouth. Blue `#8FB6E3`, ink `#1C1917`, paper `#FFFEFA`. On a `0 0 48 48` box: tile `rx 15`; circle `cx 16.2 cy 16.6 r 6.3`; square `x 26.3 y 10.7` size `11.8` `rx 1.5`; mouth `M13.8 29.8L19.1 37.6L24 31.2L28.9 37.6L34.2 29.8` with a `4.1` round stroke. At 32 pixels and below use the bolder cut in `public/favicon.svg`. On blue backgrounds the tile turns paper white. The wordmark is Bricolage Grotesque 600. The component is `Mark` in `src/web/ui.tsx`.
