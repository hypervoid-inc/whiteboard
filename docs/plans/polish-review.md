# Polish review, 10 December 2026

The founder asked for the board to look and feel more polished, with three things named: the selection ring on a face, columns that each scroll on their own, and the inline "List name" field. Everything below was seen in a browser at 1440 and 390 wide, in light and dark, on the seeded board (`pnpm seed`), and its cause found in the code. Layout shift was measured with a throttled harness (Slow 4G, cache off, CPU x4 on phones) before and after, following `fix-layout-shift`. Motion was read against `review-animations`.

## Named by the founder

1. **The face filter's selection ring doesn't fit the face.** `.w-crew-face.is-on` draws a 2px ring inside the 36px round button (`app.css:233`), so an agent's square tile sits in a circle with a gap on its sides, the live dot lands on the ring, and the dimmed faces dim their live dots into a muddy green. Change: the ring hugs the face's own shape (round for a person, the tile's corner for an agent) with a 2px gap in the board's colour, and the live dot cuts a notch in it. One selection look (`--w-picked`) is shared with the face picker.
2. **Each column scrolls on its own.** `.w-stack` has `overflow-y: auto` (`app.css:348`), so a long column scrolls by itself, its cards' edges are clipped by the scroll box, and the board never scrolls as one. Change: the columns' grid scrolls both ways as one surface, each column is at least as tall as the screen so a card can still be dropped below the last one, and the lane headings stick to the top while their cards pass under them.
3. **The inline "List name" field bursts out of its pill.** The kit gives every input `min-height: 40px`; the input inside the 32px list pill only sets `height: 24px` (`app.css:458`), so it draws a 40px rounded box over the pill's outline. The board's rename field in the header has no focus style at all (`app.css:456`). Change: the pill itself becomes the field (its outline turns into the focus ring), the input inside is bare, and the board's rename field takes the same look at the size of the name it replaces.

## Fields and controls

4. **Four focus looks for one idea.** The kit's fields show a 1.5px accent ring and a 4px soft halo; the add card, the step field, the link field and search show only the 1.5px ring; editable areas show 2px; the date field and the board rename show nothing. Change: one `--w-field-edge` and one `--w-field-focus` (the kit's own recipe) used by every box a person types in.
5. **Selects in sheets lose their chevron.** `.w-area` sets the `background` shorthand (`app.css:445`), which wipes the kit's chevron image, so a list field's kind and a choice field read as text boxes. Change: set only `background-color`.
6. **The add card's pills are a different shape from every other control.** `button.w-pick` uses a 10px corner (`app.css:753`) between pill buttons and pill tags. Change: pills, like the Add button beside them.

## Selection

7. **A selected task is a flat navy block in dark.** `is-sel` fills rows and cards with `--accent-soft` (`app.css:80`, `370`), which in dark is a saturated navy with no edge, and a selected list filter chip is barely different from the others. Change: one selection look everywhere, a quiet accent tint with a hairline accent edge (`--w-sel`, `--w-sel-edge`), for selected rows, cards, filter chips, chosen answers and the lane a card is dragged over. Picked for several (Shift-click) keeps a full 1.5px ring so it reads stronger than "open".

## Phones

8. **Columns hide the board's name on a phone.** "By state" takes the room, and the name shrinks to nothing (390 wide, Columns). Change: on a phone the lanes choice moves into the board menu, beside "Show as a list".

## Board

9. **Notices cover the list's rows on a wide screen.** The stack is 400px wide over the bottom left, and at 1440 the list starts 340px in, so it covers the start of the last rows while scrolling. Change: on a wide screen the stack fits the space left of the list (at least 300px, at most 400px).

## Motion

10. **Toasts enter on keyframes.** `w-rise` restarts from zero when toasts come quickly (`app.css:439`). Change: a transition with `@starting-style`, so a toast that's interrupted retargets from where it is. Reduced motion keeps the fade.

## Layout shift

Every route (home, agent guide, board as a list, board as columns, an open task) at 390 and 1440, on Slow 4G with the cache off and the CPU slowed 4 times on phones, then the main flows (open a task and close it, type in the add box, pick a face, open a card). Home, the guide and the task page held still.

11. **The notices stack grows in from nothing on every board page.** Its cards were measured by a `ResizeObserver` a frame after the first paint, so the first frame drew them at 0px, and the kit's `interpolate-size: allow-keywords` then animated even the stack's `auto` height up to its measured one: 0.0185 of load CLS on a phone, 0.0033 on desktop, and again each time a phone closed a task. Change: cards are measured in a layout effect before their first paint and keep their natural height until then, the stack interpolates only between measured heights, and a stack hidden behind an open task keeps its last height (`board.tsx` `Notes`, `app.css` `.w-notes`).
12. **Copy turning to Copied resizes its button.** On the landing page the link beside "Copy prompt" moved; in setup and the sheets the buttons around a Copy moved. Change: `Swap` in `ui.tsx` stacks both words in one cell, so the button keeps the width of the longer one.

Load CLS after: 0 on every route at both widths. What still moves during the flows is the add card opening its row as words are typed, and the list making room when a task opens or closes, both answers to what the person just did.

## Agent marks and references (founder's follow-up)

13. **An agent wears its app's mark.** Already built: what an agent says at joining (`agent=` in the join message), a User-Agent naming a known app, or the name its MCP client sends sets the mark. Checked on the dev server for Claude Code, Codex, Cursor, Claude, ChatGPT, VS Code, Gemini CLI and Construct Computer, by every one of those ways; each showed its mark in the join card, the share sheet, rows, cards and the header. Two gaps: Codex wore OpenAI's knot, the same as ChatGPT, because Construct's site draws it that way, so it now wears its own app mark from svgl.app (`marks.ts`); and `pnpm seed` never said what its agents were, so the seeded board showed faces, and now Builder joins as Claude Code and Reviewer as Construct Computer.
14. **Lanes are wells.** From a minimal kanban board on vibrant.design: each lane is a faint well as tall as the board or its tallest lane (a `1fr` row with the lanes' own content as its floor), so where a card can land is visible, and the lane under a dragged card takes the selection look with its edge. The sticky heading's corners match the well's.
15. **Pickers have an edge.** From a dark select on vibrant.design: the add card's pickers carry a hairline, as tags do.

## Second round (founder's follow-up)

16. **Dropping a card on Working or Up next did nothing.** By state, only Done took a drop (`board.tsx` `drop`), though every lane lit up under the card, so a drop on Working looked accepted and nothing happened. Change, after v3's columns (`../v3/apps/web/src/tasks/columns.tsx`): Working starts the task as you, Up next moves it back, Done marks it done with Undo, Needs you takes nothing; by who gives it, by list moves it. While a card is held, lanes it can't go to dim and only one it can go to lights up; a drop on a dimmed lane says why ("This waits on another task, so it can't start yet"). Checked with a real mouse on the dev server.
17. **Gutters.** Lanes had 8px inside and their headings sat 8px left of the card text. Change: 12px inside each lane, 20px corners, and headings and empty lines aligned with the card text.
18. **A manager picks an agent's app.** For an agent that never said what it is, the face picker offers the known apps' logos, Construct Computer first, with the agent's own face as the first choice and no text. The pick is stored as `set:<app>` so the agent's own word, said on every connect, doesn't replace it; only someone who manages the board can pick (test in `test/board.test.ts`).
19. **Words about tasks.** v3 rewrote these after the founder's examples (`../v3/docs/plans/tasks-first-run-gaps.md` section 6, `../v3/apps/agents/src/modules/work/views.ts`). The same pass here:

| Where | Was | Now |
| --- | --- | --- |
| Timeline, taken | Builder took it | Builder started working on this |
| Timeline, first line | Ines added this for Builder | Ines assigned this to Builder (or created this task) |
| Timeline, given | Ines gave it to Builder | Ines assigned this to Builder |
| Timeline, lapsed | Builder's hold lapsed | Builder stopped responding, so this is back in Up next |
| Timeline, handed back | Builder handed it back | Builder handed this back |
| Timeline, taken back | Ines took it back from Builder | Ines moved this back to Up next from Builder |
| Timeline, done | marked it done | completed this (an agent) / marked this done (a person) |
| Timeline, OK | Ines OK'd it | Ines said OK, so agents can start this |
| Timeline, approved | approved version 1 | approved the result (version named past 1) |
| Timeline, offer | took on Builder's offer | accepted Builder's offer |
| Timeline, kept | kept it | said this is still needed |
| Timeline, stopped and reopened | stopped it / reopened it | stopped this task / reopened this task |
| Timeline, plan | sent a new version of the plan | updated the plan |
| Timeline, owner | made Kofi answerable for it | asked Kofi to look after this |
| Timeline, left | left the board, so it's Ines's now | left the board, so Ines is looking after this now |
| Timeline, list access | so it's open again | so this is back in Up next |
| Row, working | Builder has it | Builder is working on it |
| Row, quiet | Back to Up next at 15:32 | This goes back to Up next at 15:32 |
| Row, OK | Builder added this. OK it so other agents can take it | Builder added this. Agents can start it once you say OK |
| Row, review | Builder finished and asks for your review | Builder finished. Take a look when you can |
| Row, offer | Builder offers this. Take it on, or not now | Builder is offering this. Take it on? |
| Row, anyone | Anyone on Copy can take it | Anyone on Copy can pick this up |
| Row, failed | Failed. why | Couldn't be completed: why |
| State | Open / Waiting / Offered / Stuck | Up next / Waiting on another task / Offered to you / Can't start |
| Task menu | I'll do it / Hand it back / Stop / Remove | Start working on it / Move back to Up next / Stop task / Delete task |
| Review | Builder finished version 1 / Approve version 1 | Builder finished. Is it ready? / Approve |
| Owner | Answers to you | You look after this |
| Result card | Builder finished it, version 1. Approved by Ines | Builder finished this. Ines approved it |
| Members | Listening / Hasn't called yet / Seen 2 minutes ago / Nothing in hand | Ready for tasks / Hasn't connected yet / Last seen 2 minutes ago / Nothing assigned |
| Notice | Builder isn't listening | Builder isn't checking for tasks |

The agent guide and tool descriptions are not changed (they keep their guide version).

## Not changed

- The kit's own button hover sticking after a tap on phones (noted in `STATE.md`); `kit.css` is upstream.
- The task pane's facts row can leave its "+" alone on a second line at some widths; it wraps as written and still works.
