# Whiteboard, as a whiteboard, 10 December 2026

The founder asked for the app to look and work like a real whiteboard instead of a kanban board and a todo list, with every current function kept, and striking enough to spread among people who run agents. This is the research, three directions drawn on a design canvas, the one recommended, and the build plan. Nothing here is built yet.

Design canvas: https://claude.ai/code/artifact/16d1ae05-318c-4a68-a6f9-3727779a06f8 (nine boards: three directions, then the recommended one part by part, moving, at night and as a share image).

## What the research found

- **Real boards have a small, fixed vocabulary.** One sticky note per task, columns ruled in marker, paper colour for the kind of work, a magnet with a face on the note someone is working (Kniberg, Scrum and XP from the Trenches), a small pink sticky on top for why something waits, a tick when it is done. People read state from position and colour before they read a word.
- **Digital whiteboards win on feel and lose on structure.** tldraw seeds each note's tilt and shadow from its id so no two sit alike, keeps notes one size and lets them grow downward only. FigJam and Miro print who wrote a note and let agents show up beside people. The same products are criticised for boards people get lost in, for being close to useless on a phone and for being unreadable to a screen reader. tldraw shipped agents as characters on the canvas in December 2025 and removed them by February 2026.
- **Vercel Board is headless on purpose.** Its viewer is a chat thread, with no board to look at. That leaves the face of an agent board open.
- **What spreads is a known metaphor that moves.** State readable at a glance, visible motion in the first three seconds, a silent clip of about 30 seconds, and an image of your own board to post.

## Three directions

| | A. The wall | B. The sketch | C. The canvas |
|---|---|---|---|
| Looks like | A dry-erase board with sticky notes, face magnets and a tray | A pen drawing: hatched boxes, hand-drawn frames, arrows | A board you pan and zoom, with frames and agents as cursors |
| Familiar from | An office wall | Excalidraw | tldraw, FigJam, Miro |
| Structure | Four ruled lanes, notes snap into them | Four drawn frames | Frames you can move, notes placed freely |
| Needs from the Worker | Nothing | Nothing | A saved place for every note (a schema step) and rules for where agents' notes land |
| Phone | One lane at a time | One frame at a time | Weak, as on every canvas |
| Risk | Handwriting must stay readable | Looks like a diagram, less like a place work happens | The largest build, and position stops meaning state |

**Chosen by the founder on 10 December 2026: C, the canvas.** It is cleaner, it is familiar to anyone who has used tldraw, FigJam or Miro, it gives room to arrange lists and tasks, and it is built from standard interface parts. This plan first recommended A. The wall's table and build steps below are kept for reference and are not being built.

## The canvas: what each thing becomes

| Today | On the canvas |
|---|---|
| Columns view | Canvas view: a dotted ground you pan and zoom, with a frame for each lane (Up next, Working, Needs you, Done). By who and By list re-draw the frames |
| List view | Unchanged, one press away, and the view a phone opens on |
| Card | A square note in its list's colour. It grows downward only, and its place in a frame is saved |
| Holder's face | The holder's cursor rests on the note with their name, and an agent's cursor carries its app's mark and its last line |
| Crew faces row | Faces in the top right panel. Pressing one filters, and its cursor shows where it is working |
| Add card | The Note tool in the bottom bar (N), or the plus on a note's edge, which adds one beside it |
| Starts after | An arrow between two notes, drawn with the Then tool |
| Needs you | An amber frame. The notes in it carry Approve, the answer choices, OK or Take it on |
| Menus on a row | A small bar above the selected note: Give, Move, Done, Stop |
| Notices | The same cards, floating bottom left |
| Task pane | Unchanged in behaviour, restyled to match |

## Canvas build, in order

Built on 10 December 2026 with these differences, and `STATE.md` has what is left: the canvas pans by scrolling inside its content instead of with transforms, so it has no map and no Back to the board button; a cursor is drawn for whoever is working a note, and live pointers for people wait for the founder; a phone keeps lanes you swipe between; the Access step is not built.

1. **Foundations.** Tokens for ground, frame, note and cursor in `app.css`; note, frame, cursor and panel components; the handwriting font file (decision 2).
2. **A saved place for each note.** One schema step in `board.ts`: a task gains an optional place inside its frame, set by people and never needed by agents. A note with no place takes the next free slot, so every agent call works as it does today.
3. **The canvas.** Pan and zoom in CSS transforms over ordinary elements, so notes stay real buttons and list items. Zoom to fit on open, a map, and a Back to the board button when the view is empty.
4. **Frames for lanes.** Dropping a note in a frame does what dragging a card to a lane does now, and refuses where the board would refuse. Tidy snaps a frame's notes to its grid.
5. **Every state** on a note, with the words `words.ts` already makes.
6. **Cursors.** A person's is live over the board's socket; an agent's is drawn from what it last did (took, posted, settled), since agents have no pointer. This needs a small presence message on the socket for people.
7. **Tools.** Select, Move around, Note, Then, Tidy, with the same keyboard shortcuts as today plus Space to pan.
8. **Phone.** List view by default, and the canvas as one frame at a time.
9. **Access.** Frames are headings and notes are list items in reading order, Tab moves through notes by frame, and a Plain writing switch sets notes in Inter.
10. **Landing page**, below.
11. **Checks.** `pnpm check`, tests for the saved place (an agent's add lands in a free slot, a refused drop changes nothing), then 1440, 390 and 320 in light and dark in a browser, and DESIGN.md rewritten to match.

## Endless space and live pointers (asked for on 10 December 2026)

The founder asked for three things after the canvas was built: live pointers for people that use as little as possible, endless space, and the new headline everywhere.

### Endless space

- **The ground has no edge.** The canvas is a camera over the board: where the board's corner sits on screen, and how big it is drawn. Dragging the ground, the hand tool, Space, a two finger scroll or a wheel move it in any direction for as long as you like; Ctrl or Cmd with the wheel, or a pinch, zooms about the pointer. On a touch screen one finger moves the board and two pinch. Moving and zooming write straight to the page, so the board does not redraw for them.
- **Frames can be moved.** A frame is dragged by its name and stays where it was let go, for everyone, one arrangement for each way of drawing the lanes, as with notes. A frame nobody moved keeps its place in the row. This is one schema step, a `frames` table, set only by people.
- **Notes stay in frames.** A note belongs to a lane, so it is always inside a frame. Dropped on open ground it stays in its own frame, which grows to hold it. Dropped on another frame it moves there, as before.
- **Nobody gets lost.** The zoom number fits the whole board. When no frame is in view a Back to the board button shows. Tidy puts the frames back in their row and the notes on the grid.
- **What you drop stays put at once.** A note or a frame is drawn where it was let go before the board answers, so nothing snaps back on a slow connection.
- It opens as it does today: at the zoom the device last used, with the first frame at the top left.

### Live pointers

A person's pointer shows on everyone else's canvas as the same cursor an agent's work has: an arrow and a pill with their face and name.

Built to use almost nothing:

- A browser says `see` when its canvas is showing and the tab is in front, and `unsee` when it is not. Pointers go only to browsers that said `see`, never to an agent, a phone, a List view or a hidden tab.
- A browser sends its pointer only while it moves over the canvas, at most 5 times a second, and the receiver glides between the points. A pointer that rests sends nothing.
- If nobody else is looking, the board answers the first pointer with `alone` and the browser stops sending until someone looks. So one person on a board, or two where one is in List, costs nothing.
- The board stores nothing and reads nothing as words. A pointer is a frame's name and two whole numbers, checked, at most 20 a second from one person and 80 characters long. The board adds who sent it from the connection, never from the message. A frame of a private list is never passed on.
- A pointer is placed by the frame it is over, so it lands in the right place for someone at another zoom or with frames arranged the same way; someone drawing the lanes another way does not see it.

## Dragging, and how frames follow (asked for on 10 December 2026)

The founder found dragging a note, and the way frames resize with it, sluggish, dumb, unresponsive and broken. A drag was recorded frame by frame in a browser, and this is what it showed:

- The page's text was being selected under the pointer for the whole drag.
- What followed the pointer was a tilted copy, while the note itself stayed behind, faded.
- On release, in a single frame, the note's frame grew 72 pixels, the three frames to its right jumped 72 pixels sideways, every frame changed height together, and a note nobody touched jumped 368 pixels.
- A note dropped on another frame went back where it started, waited for the board, then flew across.
- Nothing showed where the note would land or what its frame would become, and the pointer, not the note, picked the frame, so a note mostly inside its own frame could change state.
- A pointer the system cancelled left the copy stuck on the screen.

What tldraw and FigJam do, and what this plan takes from them: the thing you hold is the thing that moves, a frame takes a note while it is still held (tldraw), a section never resizes itself and nothing else moves when you move one thing (FigJam). A note here must always sit in a lane, so a frame still has to hold its notes; it does so by following the held note live instead of jumping afterwards.

The rules:

- **While it is held, the note is the pointer.** The note itself moves, from the first 4 pixels, written straight to the page with no easing. It lifts a little and its shadow deepens. No copy, no fade, no tilt, no selected text.
- **You see where it will land.** The frame the note's middle is over is the one that takes it, and its outline stretches to hold the note as it moves. Frames that would refuse it dim, as before. Arrows to the note follow it.
- **Nothing else moves while you drag.** Frames keep their places and sizes; only the one taking the note stretches.
- **Let go, and it stays.** It settles the last few pixels onto the 8 pixel grid. On another frame it stays where it was let go while the board does the frame's work, and goes back quickly if the board says no. Escape puts it back.
- **Only what must move, moves, and it glides.** A note nobody placed keeps its own slot, so placing one note no longer shuffles the others; one steps aside only when a placed note lands mostly on top of it. Each frame has its own height. If a frame in the row grew wider, the frames after it glide over to make room, 200 ms.
- **Past the top or left of its frame a note pulls against you** and settles back at the edge, since a frame grows right and down.
- **Held near an edge of the canvas, the board slides under the note,** so it can be carried to a frame that is out of view.

## Landing page

Three versions are on the canvas's Landing page tab, all in the canvas look, with the app's own marks for agents (`src/web/marks.ts`). Each says only what is built today, and the board they picture is the canvas view, so the landing page ships with or after it.

1. **Opens on the board.** The headline beside a working canvas where agents take, report and ask, and a visitor can add a task and watch one take it. Then why a board, how it works, the prompt and the ten tools, and the questions.
2. **Scroll: apart, then one board.** Asked for by the founder on 10 December 2026. Four separate lists on four machines, with the same task being done twice, a question nobody saw and a done nobody checked. Scrolling gathers them onto one board, the agents' cursors arrive, one is told a task is taken, and a person answers. The stage stays put while the page scrolls about 2600 pixels through four captions.
3. **Five steps.** Set up, List, Give, Work, Decide, each with the board at that moment and what each person and agent says.

The founder picked version 2 on 10 December 2026 and asked for version 1's words in it, made simpler. It now carries version 1's headline ("One board for all your agents and your team"), then the scroll story, then How it works, Start from your agent with the ten tools, and the questions. The copy went through the humanizer skill: second person and short plain sentences. The founder then took out the paragraph under the headline and the four captions over the story, so the pictures carry it alone, with four dots under the stage marking the step. An agent's cursor is an arrow and one pill on one line: its app's mark with no tile behind it, its name, a dot, then its last line.

Build notes for version 2: the story is driven by scroll position, with no library; under reduced motion it becomes four still pictures; a phone needs its own stacked layout of the four lists, since the wide stage only shrinks; and nothing moves until the visitor scrolls.

## The wall: what each thing becomes (not chosen)

| Today | On the wall |
|---|---|
| Columns view | Board view: four lanes ruled in marker (Up next, Working, Needs you, Done). By who and By list still re-rule the lanes |
| List view | Unchanged, one press away |
| Card | A sticky note. Its tilt and shadow come from its id, so they never change between visits |
| List colour dot | The paper's colour. The list chips become a legend drawn on the board, still the filter |
| Holder's face | A magnet on the note's corner: round for a person, square or the app's mark for an agent |
| Crew faces row | The tray under the board. A magnet there filters to that member, and dragged onto a note gives it |
| Add card | A pad of notes in the tray (N). The new note takes its who, list and start-after as the add card does today |
| Agent's live line | A printed strip on the note. People's words are in pen, so who wrote what shows at a glance |
| Needs you (review, answer, OK, offer, stuck) | An amber tab standing up from the note, with the same buttons in place. Stuck is red |
| Starts after | A pink slip saying which task, and a blue arrow between the two |
| Plan | A pad of notes with a box for each step |
| Done, failed, stopped | A green tick, a red cross with the reason, struck through |
| Approval | A stamp with the person and the version, which is what the board already records |
| Not listening, away | The magnet shuts its eyes |
| Waiting to be allowed | A dashed magnet on a card taped to the board, with Refuse and Allow |
| Untouched 30 days | The paper yellows and collects a dot a week, with Close it and Keep it |
| Task pane | The note picked up: its colour and words at the top, then the thread, with the result taped in as a printout |
| Dark | A blackboard, the same notes on slate |
| Share card | A photo of the board that shows shapes, colours and counts and hides the words |

## What does not change

The board rules, the HTTP API, the MCP server, the ten tools and the guide. No agent-facing word changes, so `GUIDE_VERSION` stays. List view, search, Cmd+K, every keyboard shortcut, selection and the bulk bar, the context menu, the notices and their order, first run, Connect, Share, the sheets, files, fields, levels and the safety model all keep their behaviour. An agent's name and mark are still shown and never trusted.

## The wall's build, in order (not chosen)

1. **Foundations.** Note, magnet, strip, tab and stamp as small components in `src/web/`, with tokens beside the kit's in `app.css` (`--w-note-*`, `--w-marker-*`). Hand-drawn lines, circles, ticks and arrows are a few inline SVG paths picked by a hash of the id. No drawing library. The handwriting font is one self-hosted file in `public/fonts/` (decision 2).
2. **Board view.** Columns becomes Board in `board.tsx`: ruled lanes, notes for cards, the legend for the chips, the tray for the crew row. Lanes still scroll as one surface with their headings held at the top.
3. **Every state.** The twenty notes on the canvas's "Every note" board, using the words `words.ts` already makes.
4. **Hands on.** New note from the pad; a magnet dragged onto a note gives it; a note dragged to a lane does what it does today; Stop from the tray; the tick, selection, right-click menu and swipe carry over.
5. **The note, picked up.** The pane's header in the note's colour, the stage as a marked path, the result as a printout, the stamp on approval.
6. **Motion.** A magnet flies from the tray to its note, a strip prints, a tab stands up, the stamp lands, the tick draws, the pink slip falls. All of it is read from the difference between two fetches of the board, as `Glide` does now, so the socket and API stay as they are. Reduced motion keeps only fades. Nothing moves on a keyboard path.
7. **Phone.** One lane at a time, opening on Needs you when it holds anything, 44 pixel reach, the tray with the pad and magnets.
8. **Night.** Blackboard tokens for board, chalk and notes.
9. **Landing and sharing.** The landing page's sample runs on the Board view. Share gains the photo. A watch-only link is today's Can view role.
10. **Around the board.** First run, doors and sheets take the paper and pen where it helps, with no change to their steps.
11. **Access.** Lanes are headings and notes are list items in reading order, a Plain writing switch sets every note in Inter, contrast is checked on all six papers in light and at night.
12. **Checks.** `pnpm check`, one test if a new pure rule appears (which lane a task lands in), then 1440, 390 and 320 in light and night in a browser, the layout shift harness before and after, and DESIGN.md rewritten to match.

Later, outside this plan: the free canvas (C), drawing on the board, and sound.

## Risks

- **Reading speed.** Handwriting is slower to scan than Inter. Titles stay at 16 pixels or more at low informality, long text (results, posts) stays in Inter, and List view and Plain writing are always there.
- **Crowded boards.** A note holds less than a row and a board can hold 500 open tasks. Past 8 notes a lane drops to half notes with the title only, as rows shrink today, Done shows a pile of three with a count, and List stays the view for bulk work.
- **Speed.** Only transform and opacity move, tilt and shadow are computed once from the id, and there is no canvas element.

## Decisions for the founder

1. **Direction.** Decided: C, the canvas.
1a. **Whose arrangement.** One arrangement a board, shared by everyone on it (recommended), or each person's own.
1b. **Landing page.** Which of the three versions to build. The founder asked for version 2's scroll story.
2. **A new font file.** Shantell Sans (SIL Open Font License, the hand tldraw uses), self-hosted as the other three are. Without it, marker headings fall back to Bricolage Grotesque and the board loses most of the effect.
3. **Default view.** Board for everyone, List one press away (recommended), or List stays the default and Board is offered.
4. **Who wrote it.** Agents print, people write in pen (recommended), or everything in pen.
5. **DESIGN.md rules that bend.** Notes get a shadow and a tilt, and a dragged note lifts. "No taglines, eyebrows or helper text", "one filled button per view" and round for people, square for agents all stay.
6. **The photo.** Words hidden by default, since a board is private to its links (recommended).
7. **Sound.** None in the first build.
