import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { LIMITS, TINTS, personToken, type BoardView, type TaskDetail, type TaskRow } from "../shared/contract.ts";
import { isSaved, known, markSaved, myName, once, toast } from "./api.ts";
import { askToNotify, needing, notNow, notifyAsked } from "./notify.ts";
import { qr } from "./qr.ts";
import { Joins } from "./sheets.tsx";
import { TaskPane, type Fetcher } from "./task.tsx";
import { Dot, Face, Icon, LookPicker, Mark, Menu, Popover, Ring, Segmented, Sheet, SheetHead, useCopied, type Asking, type MenuItem } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { actionOf, clock, due, groupOf, lineOf, listName, onList, when, type Group } from "./words.ts";

export interface BoardProps {
  view: BoardView;
  detail: TaskDetail | null;
  selected: string | null;
  mode: "list" | "columns";
  secret?: string;
  demo?: boolean;
  act: Act;
  ask: (asking: Asking) => void;
  fetcher?: Fetcher;
  go: (to: { task?: string | null; mode?: "list" | "columns"; home?: true; board?: string; sheet?: "share" | "connect"; fresh?: true }) => void;
}

const TITLES: Record<Group, string> = { needs: "Needs you", working: "Working", next: "Up next", closed: "Closed today" };
const EMPTY: Record<Group, string> = { needs: "Nothing needs you", working: "Nobody is working", next: "Nothing waiting", closed: "Nothing closed today" };
const STARTERS: [string, string][] = [
  ["Review my open pull requests", "Each one has a comment or an approval"],
  ["Find what broke in last night's build", "The failing step and its cause are written here"],
  ["Turn this week's customer notes into a summary", "There's one page with the five things asked for most"]
];

function Bar({ plan, kids }: { plan: { done: number; total: number }; kids: TaskRow[] }) {
  const working = kids.filter((kid) => kid.state === "working").length;
  const needs = kids.filter((kid) => kid.state === "needs-person").length;
  return (
    <div className="w-bar">
      {Array.from({ length: plan.total }, (_, index) => (
        <i key={index} className={index < plan.done ? "d" : index < plan.done + working ? "w" : index < plan.done + working + needs ? "n" : undefined} />
      ))}
    </div>
  );
}

function faces(task: TaskRow, kids: TaskRow[]) {
  const people = task.plan ? [...new Map(kids.filter((kid) => kid.holder).map((kid) => [kid.holder!.id, kid.holder!])).values()].slice(0, 3) : task.holder ? [task.holder] : task.for ? [task.for] : [];
  if (!people.length) return null;
  return (
    <span className="w-faces">
      {people.map((who) => (
        <Face key={who.id} who={who} tip="left" />
      ))}
    </span>
  );
}

function QrCode({ text }: { text: string }) {
  const grid = qr(text);
  const size = grid.length + 8;
  return (
    <svg className="w-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="QR code of your link">
      <rect width={size} height={size} fill="#fff" />
      <path d={grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("")} fill="#1c1917" />
    </svg>
  );
}

const SHORTCUTS: [string, string][] = [
  ["N", "Add a task"],
  ["↑ ↓ or J K", "Move between tasks"],
  ["Enter", "Move into the open task"],
  ["Esc", "Close the task, or leave a box"],
  ["⌘K", "Search"],
  ["?", "These shortcuts"]
];

const QUIET_MS = 5 * 60_000;

export function BoardScreen({ view, detail, selected, mode, secret, demo, act, ask, fetcher, go }: BoardProps) {
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [earlier, setEarlier] = useState<TaskRow[] | null>(null);
  const [title, setTitle] = useState("");
  const [naming, setNaming] = useState<"list" | "board" | null>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [copied, copy] = useCopied();
  const canDo = view.me.role !== "view";
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<"phone" | "keys" | null>(null);
  const [saved, setSaved] = useState(() => demo || isSaved(view.id));
  const [asked, setAsked] = useState(() => demo || notifyAsked());
  const [welcome, setWelcome] = useState(() => (demo ? null : once(`wb:welcome:${view.id}`).value));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(beat);
  }, []);
  const keepLink = () => {
    markSaved(view.id);
    setSaved(true);
  };

  const kids = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const task of view.tasks) if (task.parent) map.set(task.parent, [...(map.get(task.parent) ?? []), task]);
    return map;
  }, [view.tasks]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return view.tasks.filter((task) => onList(task) && (!tag || task.list === tag) && (!words || task.title.toLowerCase().includes(words)));
  }, [view.tasks, tag, query]);

  const groups = useMemo(() => {
    const out: Record<Group, TaskRow[]> = { needs: [], working: [], next: [], closed: [] };
    for (const task of shown) out[groupOf(task)].push(task);
    out.closed.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
    return out;
  }, [shown]);

  const order = useMemo(() => [...groups.needs, ...groups.working, ...groups.next, ...(showClosed || mode === "columns" ? groups.closed : [])].map((task) => task.id), [groups, showClosed, mode]);

  useEffect(() => {
    if (demo) return;
    const key = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));
      const plain = !typing && !event.metaKey && !event.ctrlKey && !event.altKey && !document.querySelector("dialog[open], .w-pop");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        findInput.current?.focus();
      } else if (plain && event.key.toLowerCase() === "n" && canDo) {
        event.preventDefault();
        addInput.current?.focus();
      } else if (plain && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "j" || event.key === "k") && order.length) {
        event.preventDefault();
        const at = selected ? order.indexOf(selected) : -1;
        const down = event.key === "ArrowDown" || event.key === "j";
        const next = order[at < 0 ? 0 : (at + (down ? 1 : order.length - 1)) % order.length]!;
        go({ task: next });
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-task="${next}"]`)?.focus({ preventScroll: false }));
      } else if (event.key === "Enter" && selected && event.target instanceof HTMLElement && event.target.dataset.task === selected) {
        event.preventDefault();
        document.getElementById("task")?.focus();
      } else if (plain && event.key === "?") {
        event.preventDefault();
        setSheet("keys");
      } else if (event.key === "Escape" && !document.querySelector("dialog[open], .w-pop")) {
        if (typing && event.target instanceof HTMLElement) event.target.blur();
        else if (query) setQuery("");
        else go({ task: null });
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [demo, go, query, order, selected, canDo]);

  const total = view.lists.reduce((sum, list) => sum + list.open, 0);
  const fresh = view.tasks.length === 0 && !query;
  const link = secret ? `${location.origin}/b/${view.id}#${secret}` : "";
  const manage = view.me.role === "manage";

  async function add(event: FormEvent) {
    event.preventDefault();
    const text = title.trim();
    if (!text) return;
    setTitle("");
    const made = await act("POST", "/tasks", { title: text.slice(0, LIMITS.title), ...(tag ? { list: tag } : {}) });
    if (!made) setTitle((current) => current || text);
  }

  async function loadEarlier() {
    const all: TaskRow[] = [];
    let page: string | undefined;
    for (let turn = 0; turn < 10; turn++) {
      const got = await act<{ tasks: TaskRow[]; next_page?: string }>("GET", `/tasks?state=done,failed,stopped${page ? `&page=${page}` : ""}`);
      if (!got) break;
      all.push(...got.tasks);
      if (!got.next_page) break;
      page = got.next_page;
    }
    const today = new Set(view.tasks.map((task) => task.id));
    setEarlier(all.filter((task) => !today.has(task.id) && !task.parent).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)));
  }

  const others = known().filter((board) => board.id !== view.id);
  const boardMenu: (MenuItem | "line")[] = [
    ...(manage ? [{ label: "Rename board", run: () => setNaming("board") }] : []),
    ...(others.length ? ([...(manage ? ["line" as const] : []), ...others.slice(0, 6).map((board) => ({ label: board.title || "Untitled board", run: () => go({ board: board.id }) }))] as (MenuItem | "line")[]) : []),
    ...(manage || others.length ? ["line" as const] : []),
    { label: "New board", run: () => go({ fresh: true }) }
  ];
  const moreMenu: (MenuItem | "line")[] = [
    ...(demo ? [] : [{ label: "Copy your link", hint: "Your way back in", run: () => (copy(link), keepLink(), toast("Your link is on your clipboard. Keep it somewhere safe.")) }, { label: "Open on your phone", phone: false, run: () => setSheet("phone") }]),
    ...(canDo && view.lists.length < 2 ? [{ label: "New list", run: () => setNaming("list") }] : []),
    { label: mode === "columns" ? "Show as a list" : "Show as columns", phone: true, run: () => go({ mode: mode === "columns" ? "list" : "columns" }) },
    ...(demo ? [] : [{
      label: "Copy board as Markdown",
      run: () =>
        void fetch(`/b/${view.id}.md`, { headers: { Authorization: `Bearer ${personToken(view.id, secret ?? "")}` } })
          .then((response) => (response.ok ? response.text() : Promise.reject(new Error("refused"))))
          .then((text) => navigator.clipboard.writeText(text))
          .then(() => toast("The board is on your clipboard as Markdown."))
          .catch(() => toast("Couldn't copy the board. Try again."))
    }]),
    ...(manage
      ? ([
          ...(demo ? [] : ["line"]),
          { label: "Review agents' work", on: view.review, run: () => void act("PATCH", "/board", { review: !view.review }) },
          { label: view.paused ? "Let agents work again" : "Pause all agents", run: () => void act("PATCH", "/board", { paused: !view.paused }) },
          ...(demo ? [] : ["line" as const]),
          ...(demo ? [] : [{ label: "Keyboard shortcuts", hint: "?", run: () => setSheet("keys") }, "line" as const]),
          ...(demo ? [] : [{ label: "Delete board", danger: true, run: () => ask({ title: "Delete this board?", text: `"${view.title}" and everything on it goes for good, for everyone. This can't be undone.`, yes: "Delete board", run: () => void act("DELETE", "/board").then(() => go({ home: true })) }) }])
        ] as (MenuItem | "line")[])
      : [])
  ];

  async function tick(task: TaskRow) {
    const ok = await act("POST", `/tasks/${task.id}/decide`, { answer: "done" });
    if (ok) toast(`"${task.title}" is done.`, { label: "Undo", run: () => void act("POST", `/tasks/${task.id}/decide`, { answer: "reopen" }) });
  }

  const row = (task: TaskRow) => {
    const action = actionOf(task);
    const children = kids.get(task.id) ?? [];
    const tickable = canDo && !task.plan && !task.need && (task.state === "open" || (task.state === "working" && (!task.holder || task.holder.id === view.me.id)));
    return (
      <div className="w-row-wrap" key={task.id}>
      <a
        data-task={task.id}
        className={`w-task${task.id === selected ? " is-sel" : ""}`}
        href={`/b/${view.id}/t/${task.id}`}
        aria-current={task.id === selected ? "true" : undefined}
        onClick={(event) => {
          event.preventDefault();
          go({ task: task.id });
        }}
      >
        <Ring state={task.state} need={task.need} label={task.plan ? `Plan, ${task.plan.done} of ${task.plan.total} done` : undefined} />
        <div className="w-t">
          <strong>{task.title}</strong>
          {task.plan ? (
            <div style={{ maxWidth: 288, margin: "8px 0 4px" }}>
              <Bar plan={task.plan} kids={children} />
            </div>
          ) : (
            <span>{lineOf(task, view)}</span>
          )}
        </div>
        {task.plan ? (
          <span className="w-when">
            {task.plan.done} of {task.plan.total}
          </span>
        ) : task.closedAt ? (
          <span className="w-when w-hide-phone">{when(task.closedAt)}</span>
        ) : task.due ? (
          <span className="w-when w-hide-phone">{due(task.due)}</span>
        ) : task.priority === "high" ? (
          <span className="w-when w-hide-phone">High</span>
        ) : null}
        {action && canDo && <span className="button small">{action}</span>}
        {faces(task, children) ?? (action && canDo ? <span className="w-face is-empty" aria-hidden="true" /> : null)}
      </a>
      {tickable && <button type="button" className="w-check" aria-label={`Mark "${task.title}" done`} data-tip="Done" onClick={() => void tick(task)} />}
      </div>
    );
  };

  const section = (group: Group) =>
    groups[group].length > 0 && (
      <section key={group}>
        <h2 className="w-group">
          <b>{TITLES[group]}</b>
          {groups[group].length}
        </h2>
        <div className="w-tasks">{groups[group].map(row)}</div>
      </section>
    );

  const closedCount = [view.closed.done && `${view.closed.done} done`, view.closed.failed && `${view.closed.failed} failed`, view.closed.stopped && `${view.closed.stopped} stopped`].filter(Boolean).join(", ");

  const ticket = (task: TaskRow) => {
    const list = view.lists.find((one) => one.id === task.list);
    const action = actionOf(task);
    const children = kids.get(task.id) ?? [];
    return (
      <article key={task.id} className={`w-ticket${task.id === selected ? " is-sel" : ""}`} onClick={() => go({ task: task.id })}>
        <div className="w-hd">
          <Ring state={task.state} need={task.need} />
          <strong>{task.title}</strong>
        </div>
        {task.plan ? (
          <div style={{ margin: "4px 0" }}>
            <Bar plan={task.plan} kids={children} />
          </div>
        ) : (
          <span className="w-ln">{lineOf(task, view)}</span>
        )}
        <footer>
          {view.lists.length > 1 && list && <Dot tint={list.tint} />}
          {view.lists.length > 1 && list?.name}
          <span className="w-grow" />
          {task.plan ? `${task.plan.done} of ${task.plan.total}` : task.closedAt ? <span className="w-when">{clock(task.closedAt)}</span> : task.due ? due(task.due) : task.priority === "high" ? "High" : null}
          {action && canDo ? <span className="button small">{action}</span> : faces(task, children)}
        </footer>
      </article>
    );
  };

  const quiet = view.members
    .filter((member) => member.kind === "agent" && member.status === "active" && !member.live && now - (member.seenAt ?? 0) > QUIET_MS)
    .map((member) => ({ member, waiting: view.tasks.filter((task) => (task.holder?.id === member.id && task.state === "working") || (task.for?.id === member.id && task.state === "open")) }))
    .filter((one) => one.waiting.length > 0);
  const nudge = () => `Carry on with my Whiteboard tasks on "${view.title}". Find what's for you with wb_tasks_find, do it, and wait with wb_task_wait until it says idle. The guide: ${location.origin}/skill.md`;
  const needs = needing(view).length;
  const agents = view.members.filter((member) => member.kind === "agent" && member.status === "active");
  const notices = [
    ...(canDo && view.members.some((member) => member.status === "pending") ? [<Joins key="joins" view={view} act={act} />] : []),
    ...(!demo && welcome && welcome !== "done"
      ? [
          <div className="w-task w-strip" key="welcome">
            <span className="w-t is-wrap">
              <strong>{welcome} made this board for you</strong>
              <span>Tasks an agent adds wait for your OK before other agents can take them, and its questions wait for your answer.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small" onClick={() => (once(`wb:welcome:${view.id}`).done(), setWelcome("done"))}>
                Got it
              </button>
            </span>
          </div>
        ]
      : []),
    ...quiet.map(({ member, waiting }) => (
      <div className="w-task w-strip" key={`quiet-${member.id}`}>
        <Face who={member} tip={false} />
        <span className="w-t is-wrap">
          <strong>{member.name} isn't listening</strong>
          <span>
            {waiting.length === 1 ? `"${waiting[0]!.title}" waits for it.` : `${waiting.length} tasks wait for it.`} Paste it a prompt to carry on.
          </span>
        </span>
        <span className="w-pair">
          <button type="button" className="small" onClick={() => void navigator.clipboard.writeText(nudge()).then(() => toast(`Copied. Paste it to ${member.name}.`))}>
            Copy a prompt
          </button>
        </span>
      </div>
    )),
    ...(!asked && needs > 0 && "Notification" in window
      ? [
          <div className="w-task w-strip" key="notify">
            <span className="w-t is-wrap">
              <strong>Get a notification when something needs you</strong>
              <span>Agents work while you're elsewhere. This browser can tell you when one asks for you.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small ghost" onClick={() => (notNow(), setAsked(true))}>
                Not now
              </button>
              <button type="button" className="small" onClick={() => void askToNotify().then(() => setAsked(true))}>
                Turn on
              </button>
            </span>
          </div>
        ]
      : []),
    ...(!demo && secret && !fresh && !saved
      ? [
          <div className="w-task w-strip" key="save">
            <span className="w-t is-wrap">
              <strong>Save your link</strong>
              <span>It's the only way back into this board, from this device or any other.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small ghost w-hide-phone" onClick={() => setSheet("phone")}>
                Open on your phone
              </button>
              <button type="button" className="small" onClick={() => (copy(link), keepLink(), toast("Your link is on your clipboard. Keep it somewhere safe."))}>
                Copy link
              </button>
            </span>
          </div>
        ]
      : [])
  ];

  return (
    <div className={`wb w-app${selected ? " on-task" : ""}${demo ? " is-embed" : ""}${mode === "columns" ? " is-columns" : ""}`}>
      <header className="w-top">
        <a
          className="w-brand"
          href="/"
          aria-label="Whiteboard home"
          onClick={(event) => {
            event.preventDefault();
            go({ home: true });
          }}
        >
          <Mark />
        </a>
        {naming === "board" ? (
          <form
            className="w-rename"
            onSubmit={(event) => {
              event.preventDefault();
              const next = new FormData(event.currentTarget).get("title");
              setNaming(null);
              if (typeof next === "string" && next.trim() && next.trim() !== view.title) void act("PATCH", "/board", { title: next.trim() });
            }}
          >
            <input name="title" defaultValue={view.title} maxLength={LIMITS.boardTitle} aria-label="Board name" autoFocus onFocus={(event) => event.currentTarget.select()} onBlur={(event) => event.currentTarget.form?.requestSubmit()} />
          </form>
        ) : (
          <Menu
            label="Board"
            className="ghost small w-name"
            items={boardMenu}
            button={
              <>
                <span className="w-clip">{view.title}</span>
                <Icon name="down" size={16} />
              </>
            }
          />
        )}
        <Segmented className="w-hide-phone" label="View" name={demo ? "view-demo" : "view"} value={mode} options={[["list", "List"], ["columns", "Columns"]]} onChange={(next) => go({ mode: next })} />
        <span className="w-grow" />
        {view.paused &&
          (manage ? (
            <button type="button" className="w-tag is-warn w-hide-phone" data-tip="Let agents work again" onClick={() => void act("PATCH", "/board", { paused: false })}>
              <Icon name="pause" size={16} />
              Agents are paused
            </button>
          ) : (
            <span className="w-tag is-warn w-hide-phone">
              <Icon name="pause" size={16} />
              Agents are paused
            </span>
          ))}
        <button type="button" className="icon ghost w-only-phone" aria-label="Search tasks" onClick={() => setSearching(!searching)}>
          <Icon name="search" />
        </button>
        <label className="w-find w-hide-phone">
          <Icon name="search" size={16} />
          <input ref={findInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search or jump to" aria-label="Search tasks" onKeyDown={(event) => event.key === "Enter" && shown[0] && go({ task: shown[0].id })} />
          <kbd>⌘K</kbd>
        </label>
        <button type="button" className="button w-share" aria-label={`Share. ${view.members.filter((member) => member.kind === "person").length} people and ${view.members.filter((member) => member.kind === "agent").length} agents are on this board`} onClick={() => go({ sheet: "share" })}>
          <span className="w-faces is-stack">
            {[view.me, ...view.members.filter((member) => !member.you && member.status === "active").sort((a, b) => Number(b.live) - Number(a.live))].slice(0, 3).map((member) => (
              <Face key={member.id} who={member} live={member.kind === "agent" && member.live} tip={false} />
            ))}
          </span>
          <span className="w-hide-phone">Share</span>
        </button>
        <Menu label="Board menu" className="icon ghost" align="right" items={moreMenu} button={<Icon name="dots" />} />
      </header>

      {notices.length > 0 && <div className="w-notice">{notices}</div>}

      <div className="w-body">
        {mode === "columns" && !fresh ? (
          <main className="w-cols">
            {(["needs", "working", "next", "closed"] as Group[]).map((group) => (
              <section className="w-col" key={group}>
                <header>
                  <b>{TITLES[group]}</b>
                  {groups[group].length}
                </header>
                <div className="w-stack">{groups[group].length ? groups[group].map(ticket) : <p className="w-none">{EMPTY[group]}</p>}</div>
              </section>
            ))}
          </main>
        ) : (
          <main className="w-list" style={fresh ? { paddingTop: 48 } : undefined}>
            {fresh && secret && (
              <section className="w-sheet w-ready">
                <h1>Your board is ready</h1>
                <label className="w-field w-big">
                  <input
                    className="w-bare"
                    defaultValue={view.title === "Untitled board" ? "" : view.title}
                    maxLength={LIMITS.boardTitle}
                    placeholder="Name this board"
                    aria-label="Board name"
                    autoFocus={!demo}
                    onKeyDown={(event) => event.key === "Enter" && (event.currentTarget.closest("section")?.querySelector<HTMLInputElement>("input[aria-label='Your name']")?.focus(), event.preventDefault())}
                    onBlur={(event) => {
                      const next = event.target.value.trim();
                      if (next && next !== view.title) void act("PATCH", "/board", { title: next });
                    }}
                  />
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Popover label="Change your face" className="w-face-button" tip="Change your face" button={<Face who={view.me} size="lg" tip={false} />}>
                    {() => <LookPicker look={view.me.look} kind="person" onChange={(look) => void act("PATCH", "/members/me", { look })} />}
                  </Popover>
                  <label className="w-field w-grow" style={{ paddingRight: 16 }}>
                    <input
                      className="w-bare"
                      defaultValue={view.me.name === "Owner" ? myName.get() : view.me.name}
                      maxLength={LIMITS.name}
                      placeholder="Your name, so agents know who's asking"
                      aria-label="Your name"
                      onKeyDown={(event) => event.key === "Enter" && (addInput.current?.focus(), event.preventDefault())}
                      onBlur={(event) => {
                        const name = event.target.value.trim();
                        if (!name || name === view.me.name) return;
                        myName.set(name);
                        void act("PATCH", "/members/me", { name });
                      }}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="w-field">
                    <span className="w-mono">
                      {location.host}/b/{view.id}#{"•".repeat(22)}
                    </span>
                    <button type="button" className="icon ghost" aria-label="Open on your phone" data-tip="Open on your phone" onClick={() => setSheet("phone")}>
                      <Icon name="phone" />
                    </button>
                    <button type="button" className="small primary" onClick={() => (copy(link), keepLink())}>
                      {copied ? "Copied" : "Copy link"}
                    </button>
                  </div>
                  <p className="w-meta">This link is the only way back in. It's already gone from the address bar, so copy it or open it on your phone.</p>
                </div>
              </section>
            )}

            {searching && (
              <label className="w-find is-open w-only-phone">
                <Icon name="search" size={16} />
                <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks" aria-label="Search tasks" />
                <button type="button" className="icon ghost" aria-label="Close search" onClick={() => (setQuery(""), setSearching(false))}>
                  <Icon name="close" size={16} />
                </button>
              </label>
            )}

            {!fresh && (view.lists.length > 1 || naming === "list") && (
              <div className="w-tags">
                <button type="button" className={`w-tag${tag ? "" : " is-on"}`} aria-pressed={!tag} onClick={() => setTag(null)}>
                  All <i>{total}</i>
                </button>
                {view.lists.length > 1 &&
                  view.lists.map((list) => (
                    <button type="button" key={list.id} className={`w-tag${tag === list.id ? " is-on" : ""}`} aria-pressed={tag === list.id} onClick={() => setTag(tag === list.id ? null : list.id)}>
                      <Dot tint={list.tint} />
                      {list.name} <i>{list.open}</i>
                    </button>
                  ))}
                {canDo &&
                  (naming === "list" ? (
                    <form
                      className="w-tag w-rename"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const name = new FormData(event.currentTarget).get("name");
                        setNaming(null);
                        if (typeof name === "string" && name.trim()) void act("POST", "/lists", { name: name.trim(), tint: TINTS[view.lists.length % TINTS.length] });
                      }}
                    >
                      <input name="name" maxLength={LIMITS.listName} placeholder="List name" aria-label="List name" autoFocus onBlur={(event) => event.currentTarget.form?.requestSubmit()} />
                    </form>
                  ) : (
                    <button type="button" className="w-tag is-icon" aria-label="New list" data-tip="New list" onClick={() => setNaming("list")}>
                      <Icon name="plus" size={16} />
                    </button>
                  ))}
                {tag && tag !== "general" && manage && (
                  <Menu
                    label="List menu"
                    className="w-tag is-icon"
                    items={[
                      { label: "Remove this list", hint: "Tasks move to General", danger: true, run: () => ask({ title: `Remove ${listName(view, tag)}?`, text: "Its tasks move to General. Agents limited to this list stop seeing them.", yes: "Remove list", run: () => void act("DELETE", `/lists/${tag}`).then(() => setTag(null)) }) }
                    ]}
                    button={<Icon name="dots" size={16} />}
                  />
                )}
              </div>
            )}

            {canDo && (
              <form onSubmit={add}>
                <label className={`w-add${fresh ? " is-first" : ""}`}>
                  <Icon name="plus" />
                  <input ref={addInput} className="w-bare" aria-label="Add a task" placeholder={fresh ? "What needs doing?" : tag ? `Add a task to ${listName(view, tag)}` : "Add a task"} value={title} maxLength={LIMITS.title} onChange={(event) => setTitle(event.target.value)} autoFocus={false} />
                  <kbd className="w-hide-phone">{fresh || title ? "Enter" : "N"}</kbd>
                </label>
              </form>
            )}

            {fresh ? (
              <>
                {canDo && (
                  <section>
                    <h2 className="w-group">
                      <b>Or start from one of these</b>
                    </h2>
                    <div className="w-tasks">
                      {STARTERS.map(([name, done]) => (
                        <div className="w-task" key={name}>
                          <Ring state="open" label="Not added yet" />
                          <div className="w-t">
                            <strong>{name}</strong>
                            <span>
                              Done when {done[0]!.toLowerCase()}
                              {done.slice(1)}
                            </span>
                          </div>
                          <button type="button" className="small" onClick={() => void act("POST", "/tasks", { title: name, done_when: done })}>
                            Add
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {agents.length > 0 ? (
                  <div className="w-row w-next">
                    <span className="w-faces">
                      {agents.slice(0, 3).map((member) => (
                        <Face key={member.id} who={member} live={member.live} tip={false} />
                      ))}
                    </span>
                    <span className="w-t">
                      <strong>{agents.length === 1 ? `${agents[0]!.name} is here` : `${agents.length} agents are here`}</strong>
                      <span>Add a task above and {agents.length === 1 ? "it" : "they"} can start on it</span>
                    </span>
                  </div>
                ) : (
                  <div className="w-row w-next">
                    <span className="w-t">
                      <strong>Then connect an agent</strong>
                      <span>It joins from one pasted message, once you allow it</span>
                    </span>
                    <button type="button" className="small" onClick={() => go({ sheet: "connect" })}>
                      Connect an agent
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                {section("needs")}
                {section("working")}
                {section("next")}
                {!groups.needs.length && !groups.working.length && !groups.next.length && <p className="w-none">{query ? `Nothing matches "${query}".` : tag ? `Nothing open on ${listName(view, tag)}.` : "Nothing open. Add a task above."}</p>}
                {(groups.closed.length > 0 || earlier) && (
                  <div>
                    <button type="button" className="ghost small w-fold" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                      <Icon name={showClosed ? "down" : "right"} size={16} />
                      {tag || query ? `${groups.closed.length} closed today` : closedCount ? `${closedCount} today` : "Closed"}
                    </button>
                    {showClosed && (
                      <>
                        <div className="w-tasks" style={{ marginTop: 8 }}>
                          {groups.closed.map(row)}
                          {earlier?.filter((task) => (!tag || task.list === tag) && (!query || task.title.toLowerCase().includes(query.toLowerCase()))).map(row)}
                        </div>
                        {!earlier && (
                          <button type="button" className="ghost small w-fold" style={{ marginTop: 4 }} onClick={() => void loadEarlier()}>
                            Show earlier ones
                          </button>
                        )}
                        {earlier && !earlier.length && <p className="w-none">Nothing closed before today.</p>}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </main>
        )}

        {selected && <TaskPane key={selected} view={view} detail={detail} id={selected} act={act} close={() => go({ task: null })} open={(task) => go({ task })} ask={ask} fetcher={fetcher} />}
      </div>

      {sheet === "phone" && (
        <Sheet label="Open on your phone" onClose={() => (keepLink(), setSheet(null))} narrow>
          <SheetHead title="Open on your phone" onClose={() => (keepLink(), setSheet(null))} />
          <QrCode text={link} />
          <p className="w-dim">Point your phone's camera at this. It opens the board as you, so keep it to yourself.</p>
          <button type="button" onClick={() => (copy(link), keepLink())}>
            {copied ? "Copied" : "Copy link instead"}
          </button>
        </Sheet>
      )}
      {sheet === "keys" && (
        <Sheet label="Keyboard shortcuts" onClose={() => setSheet(null)} narrow>
          <SheetHead title="Keyboard shortcuts" onClose={() => setSheet(null)} />
          <div>
            {SHORTCUTS.map(([keys, does]) => (
              <div className="w-row" key={keys}>
                <span className="w-grow">{does}</span>
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
