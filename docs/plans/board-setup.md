# Making a board by hand

What a person sees after pressing New board, and how to make it one clear path: the board, then an agent, then the first task.

## What happens today

`newBoard()` in `src/web/landing.tsx` makes "Untitled board" and opens it. While the board has no tasks, `BoardScreen` shows one stack (`fresh` in `src/web/board.tsx`):

1. "Your board is ready", with Name this board, your name and face, the link with Copy link and the phone button, and a sentence about the link.
2. The add box, "What needs doing?".
3. "Or start from one of these", three starter tasks.
4. "Then connect an agent", which opens the Connect sheet.

## What's wrong

- **The name looks unset.** The name field is uncontrolled, so a rename from the header menu ("test" in the header) leaves it empty.
- **The order is backwards.** The agent is what does the work, but tasks come first and connecting is a footnote that leaves the page for a sheet. A task added first is a task nobody takes.
- **Nothing says what's required or what's next.** Six things at once, with no sense of progress and no point at which setup is finished.
- **Setup ends for the wrong reason.** It disappears as soon as any task exists, even if the link was never kept or no agent joined. It also stays forever on a board nobody adds tasks to.
- **The starters are noise.** They're generic and they compete with the add box.
- **It explains instead of guiding.** The sentence about the link is helper text; the design rules say to fix the layout instead.

## The design

One column of three numbered steps. Only the step in front of the person is open. A finished step folds to one line with what was chosen and Change. A step still to come shows only its title. One filled button, on the open step.

1. **Name your board.** The board's name (autofocus, Enter moves on), your name with your face, and the link row: the link, the phone button and Copy link. Continue saves both names. Copying the link marks it kept, so the Save your link strip doesn't come back later.
2. **Connect an agent.** The Connect sheet's content, in place: In a terminal (the message, with Copy) or In Claude or ChatGPT (the sign-in address, with Copy and Open Claude's connectors). Under it, live: the agent asking to join, with Allow; then "Claude Code is in", with Continue. Other ways (cloud agents, a key for your own code) open the full Connect sheet. "Skip, I'll work without one" moves on.
3. **Give it a first task.** The add box, already given to the agent that just joined ("What should Claude Code do first?"), with the agent shown and removable. Adding a task finishes setup and shows the board with it.

Setup belongs to the device that made the board: `newBoard()` marks it, and finishing step 3 or "Skip setup" clears it. A board an agent made and a person claimed keeps its own welcome and never shows setup. A board with no tasks after setup shows the ordinary empty board.

## Done when

- A new board opens on step 1 with the name field focused, and the header shows the same name as the field at all times.
- Continue on step 1 opens step 2 with a join message ready to copy; an agent that joins shows up there with Allow, without opening a sheet.
- After Allow, step 3's add box gives the task to that agent; adding it shows the board with the task.
- Skip works on step 2 and on setup as a whole, and a reload resumes the step the person was on.
- Desktop, phone (390 pixels wide) and dark all checked in a browser, and `pnpm check` passes.
