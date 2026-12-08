import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { LIMITS, TINTS, personToken, type BoardView, type TaskDetail, type TaskRow } from "../shared/contract.ts";
import { known, myName, toast } from "./api.ts";
import { TaskPane } from "./task.tsx";
import { Dot, Face, Icon, Mark, Menu, Ring, Segmented, useCopied, type MenuItem } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { actionOf, clock, due, groupOf, lineOf, listName, type Group } from "./words.ts";

export interface BoardProps {
  view: BoardView;
  detail: TaskDetail | null;
  selected: string | null;
  mode: "list" | "columns";
  secret?: string;
  embed?: boolean;
  act: Act;
  go: (to: { task?: string | null; mode?: "list" | "columns"; home?: true; board?: string; sheet?: "share" | "connect"; fresh?: true }) => void;
}

const TITLES: Record<Group, string> = { needs: "Needs you", working: "Working", next: "Up next", closed: "Closed today" };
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
  return people.length === 1 ? <Face who={people[0]!} /> : <span className="w-faces">{people.map((who) => <Face key={who.id} who={who} />)}</span>;
}

export function BoardScreen({ view, detail, selected, mode, secret, embed, act, go }: BoardProps) {
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [title, setTitle] = useState("");
  const [naming, setNaming] = useState<"list" | "board" | null>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [copied, copy] = useCopied();
  const canDo = view.me.role !== "view";

  useEffect(() => {
    if (embed) return;
    const key = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        findInput.current?.focus();
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        addInput.current?.focus();
      } else if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        if (query) setQuery("");
        else go({ task: null });
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [embed, go, query]);

  const kids = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const task of view.tasks) if (task.parent) map.set(task.parent, [...(map.get(task.parent) ?? []), task]);
    return map;
  }, [view.tasks]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return view.tasks.filter((task) => (!task.parent || task.state === "needs-person") && (!tag || task.list === tag) && (!words || task.title.toLowerCase().includes(words)));
  }, [view.tasks, tag, query]);

  const groups = useMemo(() => {
    const out: Record<Group, TaskRow[]> = { needs: [], working: [], next: [], closed: [] };
    for (const task of shown) out[groupOf(task)].push(task);
    out.closed.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
    return out;
  }, [shown]);

  const total = view.lists.reduce((sum, list) => sum + list.open, 0);
  const fresh = view.tasks.length === 0 && !query;
  const link = secret ? `${location.origin}/b/${view.id}#${secret}` : "";

  async function add(event: FormEvent) {
    event.preventDefault();
    const text = title.trim();
    if (!text) return;
    setTitle("");
    await act("POST", "/tasks", { title: text.slice(0, LIMITS.title), ...(tag ? { list: tag } : {}) });
  }

  const others = known().filter((board) => board.id !== view.id);
  const boardMenu: (MenuItem | "line")[] = [
    ...(view.me.role === "manage" ? [{ label: "Rename board", run: () => setNaming("board") }] : []),
    ...(others.length ? (["line", ...others.slice(0, 6).map((board) => ({ label: board.title || "Untitled board", run: () => go({ board: board.id }) }))] as (MenuItem | "line")[]) : []),
    "line",
    { label: "New board", run: () => go({ fresh: true }) }
  ];
  const moreMenu: (MenuItem | "line")[] = [
    { label: copied ? "Copied" : "Copy your link", hint: "Your way back in", run: () => copy(link) },
    {
      label: "Copy board as Markdown",
      run: () =>
        void fetch(`/b/${view.id}.md`, { headers: { Authorization: `Bearer ${personToken(view.id, secret ?? "")}` } })
          .then((response) => (response.ok ? response.text() : Promise.reject(new Error("refused"))))
          .then((text) => navigator.clipboard.writeText(text))
          .then(() => toast("The board is on your clipboard as Markdown."))
          .catch(() => toast("Couldn't copy the board. Try again."))
    },
    ...(view.me.role === "manage"
      ? ([
          "line",
          { label: "Review agents' work", on: view.review, run: () => void act("PATCH", "/board", { review: !view.review }) },
          { label: view.paused ? "Let agents work again" : "Pause all agents", run: () => void act("PATCH", "/board", { paused: !view.paused }) },
          "line",
          {
            label: "Delete board",
            danger: true,
            run: () => {
              if (confirm(`Delete "${view.title}" and everything on it? This can't be undone.`)) void act("DELETE", "/board").then(() => go({ home: true }));
            }
          }
        ] as (MenuItem | "line")[])
      : [])
  ];

  const row = (task: TaskRow) => {
    const action = actionOf(task);
    const line = lineOf(task, view);
    const children = kids.get(task.id) ?? [];
    return (
      <a
        key={task.id}
        className={`w-task${task.id === selected ? " is-sel" : ""}`}
        href={`/b/${view.id}/t/${task.id}`}
        onClick={(event) => {
          event.preventDefault();
          go({ task: task.id });
        }}
      >
        <Ring state={task.state} need={task.need} label={task.plan ? `Plan, ${task.plan.done} of ${task.plan.total} done` : undefined} />
        <div className="w-t">
          <strong>{task.title}</strong>
          {task.plan ? <div style={{ maxWidth: 288, margin: "8px 0 4px" }}><Bar plan={task.plan} kids={children} /></div> : <span>{line}</span>}
        </div>
        {task.plan ? <span className="w-when">{task.plan.done} of {task.plan.total}</span> : task.closedAt ? <span className="w-when w-hide-phone">{clock(task.closedAt)}</span> : task.due ? <span className="w-when w-hide-phone">{due(task.due)}</span> : task.priority === "high" ? <span className="w-when w-hide-phone">High</span> : null}
        {action && canDo && <span className="button small">{action}</span>}
        {faces(task, children)}
      </a>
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
        {task.plan ? <div style={{ margin: "4px 0" }}><Bar plan={task.plan} kids={children} /></div> : <span className="w-ln">{lineOf(task, view)}</span>}
        <footer>
          {list && <Dot tint={list.tint} />}
          {list?.name}
          <span className="w-grow" />
          {task.plan ? `${task.plan.done} of ${task.plan.total}` : task.closedAt ? <span className="w-when">{clock(task.closedAt)}</span> : task.due ? due(task.due) : task.priority === "high" ? "High" : null}
          {action && canDo ? <span className="button small">{action}</span> : faces(task, children)}
        </footer>
      </article>
    );
  };

  return (
    <div className={`wb w-app${selected && !embed ? " on-task" : ""}${embed ? " is-embed" : ""}${mode === "columns" ? " is-columns" : ""}`} inert={embed}>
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
            <input name="title" defaultValue={view.title} maxLength={LIMITS.boardTitle} aria-label="Board name" autoFocus onBlur={(event) => event.currentTarget.form?.requestSubmit()} />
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
        <Segmented className="w-hide-phone" label="View" name={embed ? "view-demo" : "view"} value={mode} options={[["list", "List"], ["columns", "Columns"]]} onChange={(next) => go({ mode: next })} />
        <span className="w-grow" />
        {view.paused && <span className="w-tag w-hide-phone" style={{ background: "var(--warn-soft)", boxShadow: "none" }}>Agents are paused</span>}
        <label className="w-find w-hide-phone">
          <Icon name="search" size={16} />
          <input ref={findInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search or jump to" aria-label="Search tasks" onKeyDown={(event) => event.key === "Enter" && shown[0] && go({ task: shown[0].id })} />
          <kbd>⌘K</kbd>
        </label>
        <button type="button" className="button w-share" aria-label={`Share. ${view.members.filter((member) => member.kind === "person").length} people and ${view.members.filter((member) => member.kind === "agent").length} agents are on this board`} onClick={() => go({ sheet: "share" })}>
          <span className="w-faces">
            {[view.me, ...view.members.filter((member) => !member.you && member.status === "active").sort((a, b) => Number(b.live) - Number(a.live))].slice(0, 3).map((member) => (
              <Face key={member.id} who={member} live={member.kind === "agent" && member.live} />
            ))}
          </span>
          Share
        </button>
        <Menu label="Board menu" className="icon ghost" align="right" items={moreMenu} button={<Icon name="dots" />} />
      </header>

      <div className="w-body">
        {mode === "columns" && !fresh ? (
          <main className="w-cols">
            {(["needs", "working", "next", "closed"] as Group[]).map((group) => (
              <section className="w-col" key={group}>
                <header>
                  <b>{TITLES[group]}</b>
                  {groups[group].length}
                </header>
                <div className="w-stack">{groups[group].map(ticket)}</div>
              </section>
            ))}
          </main>
        ) : (
          <main className="w-list" style={fresh ? { paddingTop: 48 } : undefined}>
            {fresh && secret && (
              <section className="w-sheet" style={{ boxShadow: "var(--shadow-card)", borderRadius: 20, padding: 24, gap: 16 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <h1>Your board is ready</h1>
                  <p className="w-dim">This link is the only way back in. It's hidden here and already gone from the address bar.</p>
                </div>
                <div className="w-field">
                  <span className="w-mono">
                    {location.host}/b/{view.id}#{"•".repeat(22)}
                  </span>
                  <button type="button" className="small primary" onClick={() => copy(link)}>
                    {copied ? "Copied" : "Copy link"}
                  </button>
                </div>
                <label className="w-field" style={{ paddingRight: 16 }}>
                  <span className="w-dim">Your name</span>
                  <input
                    className="w-bare"
                    defaultValue={view.me.name === "Owner" ? myName.get() : view.me.name}
                    maxLength={LIMITS.name}
                    placeholder="So agents know who's asking"
                    onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                    onBlur={(event) => {
                      const name = event.target.value.trim();
                      if (!name || name === view.me.name) return;
                      myName.set(name);
                      void act("PATCH", "/members/me", { name });
                    }}
                  />
                </label>
              </section>
            )}

            {!fresh && (
              <div className="w-tags">
                <button type="button" className={`w-tag${tag ? "" : " is-on"}`} onClick={() => setTag(null)}>
                  All <i>{total}</i>
                </button>
                {view.lists.length > 1 &&
                  view.lists.map((list) => (
                    <button type="button" key={list.id} className={`w-tag${tag === list.id ? " is-on" : ""}`} onClick={() => setTag(tag === list.id ? null : list.id)}>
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
                    <button type="button" className="w-tag" aria-label="New list" style={{ padding: "0 8px" }} onClick={() => setNaming("list")}>
                      <Icon name="plus" size={16} />
                    </button>
                  ))}
              </div>
            )}

            {canDo && (
              <form onSubmit={add}>
                <label className={`w-add${fresh ? " is-first" : ""}`}>
                  <Icon name="plus" />
                  <input ref={addInput} className="w-bare" aria-label="Add a task" placeholder={fresh ? "What needs doing?" : tag ? `Add a task to ${listName(view, tag)}` : "Add a task"} value={title} maxLength={LIMITS.title} onChange={(event) => setTitle(event.target.value)} autoFocus={fresh && !embed} />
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
                          <Ring state="blocked" label="Not added yet" />
                          <div className="w-t">
                            <strong>{name}</strong>
                            <span>Done when {done[0]!.toLowerCase()}{done.slice(1)}</span>
                          </div>
                          <button type="button" className="small" onClick={() => void act("POST", "/tasks", { title: name, done_when: done })}>
                            Add
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                <div className="w-row" style={{ padding: "16px 12px", borderTop: "1px solid var(--line)" }}>
                  <span className="w-t">
                    <strong>Then connect an agent</strong>
                    <span>It joins from one pasted message, once you allow it</span>
                  </span>
                  <button type="button" className="small" onClick={() => go({ sheet: "connect" })}>
                    Connect an agent
                  </button>
                </div>
              </>
            ) : (
              <>
                {section("needs")}
                {section("working")}
                {section("next")}
                {!shown.length && <p className="w-dim" style={{ padding: "0 12px" }}>{query ? `Nothing matches "${query}".` : "Nothing on this list yet."}</p>}
                {groups.closed.length > 0 && (
                  <div>
                    <button type="button" className="ghost small" style={{ padding: "0 12px", color: "var(--muted)" }} aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                      <Icon name={showClosed ? "down" : "right"} size={16} />
                      {tag || query ? `${groups.closed.length} closed today` : `${closedCount} today`}
                    </button>
                    {showClosed && <div className="w-tasks" style={{ marginTop: 8 }}>{groups.closed.map(row)}</div>}
                  </div>
                )}
              </>
            )}
          </main>
        )}

        {selected && <TaskPane key={selected} view={view} detail={detail} id={selected} act={act} close={() => go({ task: null })} open={(task) => go({ task })} />}
      </div>
    </div>
  );
}
