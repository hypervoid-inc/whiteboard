# Landing polish, 11 December 2026

The founder asked for a plan to make the landing page look more premium, polished and professional, and easier to understand, with as few words and as little jargon as possible, clear motion and one centred look. The page was looked at in a headless Chromium at 1440 by 900, 390 by 844 and 320, in light and dark, scrolled through every beat of the story. The pages came from the dev server on 5185, because the one on 5183 hangs on its Vite deps.

Two earlier decisions stand and nothing here undoes them: the story is told by scrolling (picked on 10 December 2026), and it has no words of its own (the founder took the captions out).

## What a visitor sees today

- **First screen.** The headline, New board and Copy the prompt, then four list windows. It is centred, has one filled button and sits on the dotted ground. It works.
- **The story, at rest.** Each beat's end state is clear: four lists, one board, agents on their notes, your answer.
- **The story, in between.** This is where it looks unfinished. While the lists gather, notes are see-through and pile on each other, the mono list text shows through the pen titles, and the dark terminal window fades into a grey veil over the notes (`src/web/story.tsx:188`, `:230`). Cursor pills cover the words on the notes they rest on ("Codex has it", the question), and at the refusal Claude Code's pill sits beside Codex's and spills onto the Needs you note.
- **How it works.** Four good small pictures, then four paragraphs of two or three lines each, retelling what the story just showed.
- **Start from your agent.** The prompt card is the right thing. Under it sit the ten `wb_` tool names and a raw JSON exchange. That is the page's jargon, and the agent guide at `/agents` already carries all of it. The landing page's tool descriptions (`src/web/landing.tsx:74`) are also a second copy of agent-facing words, which `AGENTS.md` asks to keep in one place.
- **Alignment.** The hero is centred; every section after it is left-aligned, so the page changes axis after the story.

## The plan, in order

### 1. Choose how the story is framed

Three versions are built behind a picker at `http://localhost:5191/` (keys 1 to 3, arrows, R to replay). All three keep the scroll story and the four beats and add no words. Each has the craft pass in step 2.

| | Version | What changes | Right when | Its cost |
| --- | --- | --- | --- | --- |
| 1 | Refined | Today's layout with every in-between frame cleaned up | The story already reads and only the craft was missing | Least new; the empty board still floats on the ground |
| 2 | In the app | The board is drawn inside the app's own window (header with the board's name and who is on it, the tools); the four lists float on it, then pour in; each agent's face joins the header and its cursor comes down from there | The page should look like the product and feel premium at a glance | Taller stage; the window's chrome adds a little visual weight |
| 3 | Spotlight | A camera moves in on the lead of each beat (the three problems, the refusal, your answer) and dims the rest | Easiest to follow with no words, for people who have never seen a task board | Most motion; zoomed frames repaint while they scale; phones get the dimming without the camera |

The prototype lives in the session's scratchpad and reads the repo's code and styles without changing them. Whichever is chosen is built into `src/web/story.tsx`, and the prototype is deleted.

### 2. Story craft pass (whichever version)

- A note moves by `transform` and `opacity` only. It is its real size from the moment it lifts and grows from 58%, instead of animating `width`, `height`, `background` and `box-shadow` every scroll frame (`src/web/story.tsx:230-233`).
- A list row hands off to its note: the row fades in the first fifth of the flight while the opaque note appears in its place, so the two texts never overlap.
- Each list window fades once its last row has left (in 4% of the scroll), not all four together while their notes are still inside them.
- The copy written twice flies into the first one and merges into it with a small bump, which is the clearest picture of "the same task, done twice".
- Notes say only their title, with their state ring at the top right as on the board. The cursor resting on a note already says who has it, so the "Codex has it" lines go.
- The question note shows its two answers, 15% and 20%. You arrive under the note, never over the choices, and 15% fills when you answer.
- At the refusal, Claude Code's pill sits under the FAQ note with an amber ring and says "Codex has it".
- Agents' cursors rise from their chips ("Claude Code on your laptop"), so it is clear they stay where they run.
- Lane counts tick up as notes land, in tabular figures.
- One dot slides between the four steps (240 ms, strong ease out) instead of four dots swapping colour.
- On a phone, a cursor on the right-hand column rests further left so its pill stays on screen at 320.
- One entrance on load, once per visit: the headline, then the buttons 90 ms later, then the picture 200 ms later, rising 10 pixels over 640 ms on the kit's strong ease out. Under reduced motion it is a fade.

### 3. Below the story: fewer words, no jargon, one axis

- Centre every section heading, and the How it works row under it, so the whole page shares the hero's centre line.
- How it works: keep the four pictures; give each step one short sentence instead of two or three.
- Start from your agent: keep the heading, the prompt and Copy prompt, and Read the agent guide. Take the ten tool names and the JSON exchange off the landing page; they are on `/agents` already. The section becomes one centred card.
- Questions: keep the eight, folded, in two columns under a centred heading.

### 4. Phones first: sideways scroll and a jumping stage

These are today's real bugs, measured below, and they come before any look.

- Clip the story sideways (`overflow-x: clip` on `.w-story`, which keeps the pin sticky), and start cursors inside the stage. Today a phone page is 112 pixels wider than the screen.
- Size the stage from `clientWidth` and a `100svh` probe instead of `innerWidth` and `innerHeight`, and ignore resizes that change only the height, so the pinned stage stops jumping when a phone's toolbar hides.
- Preload `jetbrains-mono.woff2` and `shantell-sans.woff2` beside Inter and Bricolage in `index.html`, so the list text doesn't visibly swap fonts above the fold.
- Give Inter and Bricolage fallback faces with matched metrics, so a late font never moves the nav, the buttons or the questions.

### 5. Motion and performance

- Render the stage once and write each element's `transform` and `opacity` from the scroll handler through refs, instead of re-rendering the whole `Stage` in React every frame. That is about 60% of a frame's main-thread time and shows the stage one frame late.
- Read the scroll position from `scrollY` minus an offset cached on resize, not `getBoundingClientRect()` every frame.
- Pause the cursors' drift (kept, as the founder chose) unless a cursor is shown and the story is on screen.
- Keep reduced motion as it is: two still pictures and no drift.

## Done when

- The chosen version is in `src/web/story.tsx` and `src/web/styles/app.css` (new rules at the end of the file), and the prototype is deleted.
- Every frame of the story, scrolled at 1440, 390 and 320 in light and dark, has no text over text and no pill over a note's words.
- A scroll frame of the story changes only `transform` and `opacity`, and holds 60 frames a second with the CPU slowed four times.
- Below the story, the page has no `wb_` names and no JSON, and every heading sits on the centre line.
- No layout shift on load or after a click, at 1440 and 390; the page is exactly as wide as the screen at 390, 360 and 320; and the pinned stage stays put when only the window's height changes.
- `DESIGN.md`'s landing section says what was built. Safari and a real phone are still to be checked by a person.

## Measured

Measured on 11 December 2026 on the dev server (5185), Slow 4G with the cache off for loads, and the CPU slowed four times. Dev React overstates what production costs. Scripts, traces and screenshots were kept in the session's scratchpad.

**Layout shift.** A real throttled load scored 0 at 1440 and 390.

| When | What moves | How much | Cause |
| --- | --- | --- | --- |
| Always, on a phone | The whole page scrolls sideways | 112 px at 390, 115 at 360, 6 at 1024 | Hidden cursors start past the 342 px stage (`src/web/story.tsx:279`) |
| A phone's toolbar hides mid-story | The pinned stage | 152 px at 390 by 844; 82 px and a rescale at 375 by 667 | `fit()` reads `innerWidth` and `innerHeight`, inflated by the overflow, on every resize (`src/web/story.tsx:314-318`, `:340`) |
| A late font, simulated | The second column of questions | 25 px down | No metric-matched fallback for Inter |
| Scrolling the story | The done tick | 3 to 10 px a frame | It is anchored to a note whose size changes every frame (`src/web/story.tsx:230-231`) |

The Copy buttons keep their width through Copied, a question opens only on a tap, and the recent-boards row is there on the first render, so none of them shift.

**Frame cost while scrolling the story** (milliseconds of main thread per frame):

| | Normal CPU | Four times slower | Phone, four times slower |
| --- | --- | --- | --- |
| Average | 2.5 | 7.4 to 8.2 | 5.5 |
| Worst | 5.7 | 13.2 to 16.6 | 13.5 |
| React | 1.7 | 5.0 to 5.4 | 3.7 |

No frame went over 16.7 ms at 60 Hz. On a 120 Hz screen, 39 to 56 of 123 frames would miss. Animating `width`, `height`, the background and the shadow per frame costs less than it looks: all three together are within run-to-run noise. The cost is React re-rendering the whole stage (step 5).

**Other.** On load, the cursors' drift restyles five elements on every frame, even while they are hidden or off screen. On desktop, JetBrains Mono and Shantell Sans arrive 1.1 to 1.3 s after the page renders.

The prototype had the same sideways scroll on phones, 20 to 77 px. `overflow-x: clip` on the story fixed it in all three versions, measured at 390 and 360.

## Built, 11 December 2026

The founder picked Refined and asked for the headline and its buttons to move with the story. Built in `src/web/story.tsx`, `src/web/landing.tsx`, the story's block in `src/web/styles/app.css` and two font preloads in `index.html`:

- [x] Step 1: Refined, with the headline and its buttons riding in the pinned frame on a wide screen. On a phone there is no room for both, so the headline scrolls away first, as before.
- [x] Step 2: the whole craft pass, including the one entrance on load.
- [x] Step 4: no sideways scroll (the page is exactly 390 and 320 wide), the stage sized from the small viewport height, and JetBrains Mono and Shantell Sans preloaded.
- [ ] Step 4: metric-matched fallback faces for Inter and Bricolage. Not built.
- [x] Step 5: the scroll position read from `scrollY` against a start measured only when the layout changes, and the cursors' drift paused while hidden or off screen.
- [ ] Step 5: writing transforms through refs instead of re-rendering the stage in React each frame. Not built; it holds 60 frames a second without it.
- [x] Step 3, below the story, after the founder found it too wordy: headings centred; How it works cut to one line a step; Start from your agent one centred column with the agents' marks and the prompt, with the ten tool names and the JSON gone to `/agents`; every question starts closed.

Seen in a headless Chromium at 1440 by 900, 1280 by 720, 390 and 320, in light, dark and reduced motion, scrolled through every beat, with no console errors. Typecheck and lint pass. Not checked: Safari, a real phone and its toolbar.
