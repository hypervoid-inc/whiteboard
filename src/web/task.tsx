import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { LIMITS, isClosed, type BoardView, type MemberRow, type Post, type TaskDetail, type TaskRow, type Who } from "../shared/contract.ts";
import { Dot, Face, Icon, Menu, Ring, Skeleton, useCopied, type Asking, type MenuItem } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { due, lineOf, stateLine, when } from "./words.ts";

const LINK = /(https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/g;
const AT = /(?:^|\s)@([\p{L}\p{N} ._'-]{0,24})$/u;

function marked(part: string, names: string[], key: number): ReactNode {
  if (!names.length) return part;
  const found = names.map((name) => `@${name}`).filter((tag) => part.toLowerCase().includes(tag.toLowerCase()));
  if (!found.length) return part;
  const splitter = new RegExp(`(${found.map((tag) => tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return part.split(splitter).map((piece, index) =>
    index % 2 ? (
      <b className="w-at" key={`${key}-${index}`}>
        {piece}
      </b>
    ) : (
      piece
    )
  );
}

export function Text({ text, mentions = [] }: { text: string; mentions?: Who[] }) {
  const names = mentions.map((who) => who.name);
  return (
    <>
      {text.split(/\n{2,}/).map((block, index) => (
        <p key={index} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {block.split(LINK).map((part, at) =>
            at % 2 ? (
              <a key={at} className="w-link" href={part} target="_blank" rel="noreferrer noopener">
                {part}
              </a>
            ) : (
              marked(part, names, at)
            )
          )}
        </p>
      ))}
    </>
  );
}

function Editable({ value, placeholder, most, onSave, children, multiline = false }: { value: string; placeholder: string; most: number; onSave: (value: string) => void; children: ReactNode; multiline?: boolean }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button type="button" className="w-edit" onClick={() => setEditing(true)} aria-label={`Edit: ${placeholder}`}>
        {children}
      </button>
    );
  const done = (next: string) => {
    setEditing(false);
    if (next.trim() !== value) onSave(next.trim());
  };
  return multiline ? (
    <textarea className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus rows={3} onBlur={(event) => done(event.target.value)} onKeyDown={(event) => (event.key === "Escape" ? setEditing(false) : event.key === "Enter" && !event.shiftKey ? done(event.currentTarget.value) : undefined)} />
  ) : (
    <input className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus onBlur={(event) => done(event.target.value)} onKeyDown={(event) => (event.key === "Escape" ? setEditing(false) : event.key === "Enter" ? done(event.currentTarget.value) : undefined)} />
  );
}

const SAID: Partial<Record<Post["kind"], string>> = { ask: "asked", answer: "answered", changes: "asked for changes", result: "posted an earlier result" };

function Thread({ posts, asking }: { posts: Post[]; asking: boolean }) {
  const latest = posts.findLast((post) => post.kind === "result")?.id;
  const pending = asking ? posts.findLast((post) => post.kind === "ask")?.id : undefined;
  return (
    <div className="w-thread">
      {posts
        .filter((post) => post.id !== latest && post.id !== pending)
        .map((post) =>
          post.kind === "line" || !post.by ? (
            <p className="w-event" key={post.id}>
              {post.text}, {when(post.at)}
            </p>
          ) : (
            <div className="w-post" key={post.id}>
              <Face who={post.by} tip={false} />
              <div style={{ minWidth: 0 }}>
                <div className="w-who">
                  <b>{post.by.name}</b>
                  {SAID[post.kind] ? `${SAID[post.kind]}, ` : ""}
                  {when(post.at)}
                </div>
                <Text text={post.text} mentions={post.mentions} />
              </div>
            </div>
          )
        )}
    </div>
  );
}

// WHY: writing @ and a name is how a person points an agent at a task, so the box offers the board's names and sends them as mentions
function Composer({ value, onChange, onSend, placeholder, members, action }: { value: string; onChange: (value: string) => void; onSend: () => void; placeholder: string; members: MemberRow[]; action?: ReactNode }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const jump = useRef<number | null>(null);
  const [caret, setCaret] = useState(0);
  // WHY: the caret moves in the same frame the name lands, so typing straight on never splits around it
  useLayoutEffect(() => {
    if (jump.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(jump.current, jump.current);
    jump.current = null;
  });
  const [pick, setPick] = useState(0);
  const query = AT.exec(value.slice(0, caret))?.[1];
  const offers = query === undefined ? [] : members.filter((member) => member.name.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);
  const choose = (member: MemberRow) => {
    const start = caret - (query?.length ?? 0) - 1;
    const next = `${value.slice(0, start)}@${member.name} ${value.slice(caret)}`;
    onChange(next);
    const at = start + member.name.length + 2;
    jump.current = at;
    setCaret(at);
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (offers.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      return setPick((pick + (event.key === "ArrowDown" ? 1 : offers.length - 1)) % offers.length);
    }
    if (offers.length && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      return choose(offers[pick % offers.length]!);
    }
    if (event.key === "Enter" && !event.shiftKey && value.trim()) {
      event.preventDefault();
      onSend();
    }
  };
  return (
    <label className="w-field w-compose">
      {offers.length > 0 && (
        <div className="w-pop is-anchored" role="listbox" aria-label="Mention">
          {offers.map((member, index) => (
            <button type="button" key={member.id} role="option" aria-selected={index === pick % offers.length} className={index === pick % offers.length ? "is-on" : ""} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(member)}>
              <Face who={member} size="sm" tip={false} />
              <span className="w-grow">{member.name}</span>
              <span className="w-dim">{member.kind === "agent" ? "Agent" : ""}</span>
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        className="w-bare"
        aria-label="Reply"
        placeholder={placeholder}
        value={value}
        rows={Math.min(6, Math.max(1, value.split("\n").length))}
        maxLength={LIMITS.post}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setPick(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={keys}
      />
      {action}
    </label>
  );
}

const mentioned = (text: string, members: MemberRow[]) => members.filter((member) => text.toLowerCase().includes(`@${member.name.toLowerCase()}`)).map((member) => member.name);

export function TaskPane({ view, detail, id, act, close, open, ask }: { view: BoardView; detail: TaskDetail | null; id: string; act: Act; close: () => void; open: (id: string) => void; ask: (asking: Asking) => void }) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [step, setStep] = useState("");
  const [copied, copy] = useCopied();
  const [dating, setDating] = useState(false);
  const [linking, setLinking] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);

  const row: TaskRow | undefined = detail?.task ?? view.tasks.find((task) => task.id === id);
  if (!row)
    return (
      <aside className="w-pane" aria-label="Task">
        <header>
          <span className="w-grow" />
          <button type="button" className="icon ghost" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className="w-scroll">
          <p className="w-dim">That task is gone.</p>
        </div>
      </aside>
    );

  const closed = isClosed(row.state);
  const canDo = view.me.role !== "view";
  const canEdit = canDo && !closed;
  const list = view.lists.find((one) => one.id === row.list);
  const who = row.holder ?? row.for;
  const path = `/tasks/${row.id}`;
  const active = view.members.filter((member) => member.status === "active");
  const others = active.filter((member) => !member.you);
  const edit = (body: object) => void act("PATCH", path, body);
  const run = async (answer: string, text?: string) => {
    setBusy(true);
    const ok = await act("POST", `${path}/decide`, { answer, ...(text ? { text } : {}), ...(answer === "approve" ? { version: row.version ?? 0 } : {}) });
    setBusy(false);
    if (ok) setReply("");
  };
  const post = async () => {
    const text = reply.trim();
    if (!text) return;
    setBusy(true);
    const ok = await act("POST", `${path}/reply`, { text, mention: mentioned(text, others) });
    setBusy(false);
    if (!ok) return;
    setReply("");
    requestAnimationFrame(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" }));
  };
  const addStep = async () => {
    const title = step.trim();
    if (!title) return;
    setStep("");
    await act("POST", "/tasks", { title: title.slice(0, LIMITS.title), step_of: row.id });
  };

  const blockers = detail?.blockers ?? [];
  const waiting = blockers.filter((one) => one.state !== "done");
  const candidates = view.tasks.filter((task) => task.id !== row.id && !task.parent && task.parent !== row.id && !isClosed(task.state));
  const waitsMenu: MenuItem[] = candidates.slice(0, 30).map((task) => {
    const on = blockers.some((one) => one.id === task.id);
    return { label: task.title, on, keep: true, run: () => edit({ blocked_by: on ? blockers.filter((one) => one.id !== task.id).map((one) => one.id) : [...blockers.map((one) => one.id), task.id] }) };
  });
  const whoMenu: MenuItem[] = [{ label: "Anyone", on: !row.for, run: () => edit({ for: "" }) }, ...active.map((member) => ({ label: member.name, lead: <Face who={member} size="sm" tip={false} />, hint: member.you ? "You" : member.kind === "agent" ? "Agent" : "", on: row.for?.id === member.id, run: () => edit({ for: member.id }) }))];
  const priorityMenu: MenuItem[] = [
    { label: "High priority", on: row.priority === "high", run: () => edit({ priority: "high" }) },
    { label: "Normal", on: !row.priority, run: () => edit({ priority: "" }) },
    { label: "Low priority", on: row.priority === "low", run: () => edit({ priority: "low" }) }
  ];
  const canSplit = canEdit && !row.parent && (Boolean(row.plan) || row.state === "open");
  const more: MenuItem[] = [
    ...(!row.due && !dating ? [{ label: "Due date", run: () => setDating(true) }] : []),
    ...(!row.priority ? [{ label: "High priority", run: () => edit({ priority: "high" }) }] : []),
    ...(canSplit && !row.plan && !stepping ? [{ label: "Steps", run: () => setStepping(true) }] : []),
    ...(!row.parent && !waiting.length && !linking && candidates.length ? [{ label: "Starts after another task", run: () => setLinking(true) }] : [])
  ];
  const taskMenu: (MenuItem | "line")[] = canDo
    ? [
        ...(row.state === "open" && !row.plan ? [{ label: "I'll do it", run: () => void act("POST", `${path}/take`) }] : []),
        ...(row.state === "working" && !row.plan ? [{ label: row.holder?.id === view.me.id ? "Hand it back" : `Take it back from ${row.holder?.name ?? "them"}`, run: () => void run("release") }] : []),
        ...(!closed && !row.plan ? [{ label: "Mark done", run: () => void run("done", reply.trim() || undefined) }] : []),
        ...(!closed ? [{ label: "Stop", run: () => void run("stop") }] : [{ label: "Reopen", run: () => void run("reopen") }]),
        "line",
        { label: "Remove", danger: true, run: () => ask({ title: "Remove this task?", text: `"${row.title}" goes for good, with its thread${row.plan ? " and its steps" : ""}.`, yes: "Remove", run: () => void act("DELETE", path).then(close) }) }
      ]
    : [];

  const question = detail?.ask;
  const result = detail?.result;
  const steps = detail?.children ?? [];

  return (
    <aside id="task" className="w-pane" aria-label="Task">
      <header>
        <button type="button" className="icon ghost w-only-phone" aria-label="Back to the list" style={{ marginLeft: -12 }} onClick={close}>
          <Icon name="left" />
        </button>
        <span className="w-grow" />
        <button type="button" className="icon ghost" aria-label="Copy a link to this task" data-tip={copied ? "Copied" : "Copy link"} onClick={() => copy(`${location.origin}/b/${view.id}/t/${row.id}`)}>
          <Icon name={copied ? "check" : "link"} />
        </button>
        {taskMenu.length > 0 && <Menu label="Task menu" className="icon ghost" align="right" items={taskMenu} button={<Icon name="dots" />} />}
        <button type="button" className="icon ghost w-hide-phone" aria-label="Close" data-tip="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </header>

      <div className="w-scroll" ref={scroll}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {canEdit ? (
            <Editable value={row.title} placeholder="Title" most={LIMITS.title} onSave={(title) => title && edit({ title })}>
              <h1>{row.title}</h1>
            </Editable>
          ) : (
            <h1>{row.title}</h1>
          )}
          <div className="w-facts">
            <span className="w-state">
              <Ring state={row.state} need={row.need} />
              {stateLine(row)}
            </span>
            {canEdit && !row.plan && !row.holder ? (
              <Menu
                label="Who it's for"
                className="w-fact"
                items={whoMenu}
                button={
                  <>
                    {who ? <Face who={who} size="sm" tip={false} /> : null}
                    {who?.name ?? "Anyone"}
                  </>
                }
              />
            ) : (
              who && (
                <span>
                  <Face who={who} size="sm" tip={false} />
                  {who.name}
                </span>
              )
            )}
            {view.lists.length > 1 &&
              (canEdit ? (
                <Menu
                  label="List"
                  className="w-fact"
                  items={view.lists.map((one) => ({ label: one.name, lead: <Dot tint={one.tint} />, on: one.id === row.list, run: () => edit({ list: one.id }) }))}
                  button={
                    <>
                      {list && <Dot tint={list.tint} />}
                      {list?.name}
                    </>
                  }
                />
              ) : (
                <span>
                  {list && <Dot tint={list.tint} />}
                  {list?.name}
                </span>
              ))}
            {canEdit && dating ? (
              <input type="date" className="w-date" aria-label="Due date" autoFocus value={row.due ?? ""} onChange={(event) => edit({ due: event.target.value })} onBlur={() => setDating(false)} onKeyDown={(event) => (event.key === "Enter" || event.key === "Escape") && setDating(false)} />
            ) : (
              row.due &&
              (canEdit ? (
                <button type="button" className="w-fact" onClick={() => setDating(true)}>
                  {due(row.due, true)}
                </button>
              ) : (
                <span>{due(row.due, true)}</span>
              ))
            )}
            {row.priority && (canEdit ? <Menu label="Priority" className="w-fact" items={priorityMenu} button={row.priority === "high" ? "High priority" : "Low priority"} /> : <span>{row.priority === "high" ? "High priority" : "Low priority"}</span>)}
            {canEdit && more.length > 0 && <Menu label="Add to this task" className="w-fact is-add" tip="Add" items={more} button={<Icon name="plus" size={16} />} />}
          </div>
        </div>

        {canEdit ? (
          (detail?.doneWhen || row.state === "open" || row.state === "blocked") && (
            <Editable value={detail?.doneWhen ?? ""} placeholder="Say what done looks like" most={LIMITS.doneWhen} onSave={(done_when) => edit({ done_when })} multiline>
              <p style={{ fontSize: 16 }}>
                <span className="w-dim">Done when </span>
                {detail?.doneWhen ?? <span className="w-dim">… say what done looks like</span>}
              </p>
            </Editable>
          )
        ) : (
          detail?.doneWhen && (
            <p style={{ fontSize: 16 }}>
              <span className="w-dim">Done when </span>
              {detail.doneWhen}
            </p>
          )
        )}

        {(waiting.length > 0 || (canEdit && linking)) && (
          <div className="w-facts">
            {canEdit && !row.parent ? (
              <Menu
                label="What this waits on"
                className="w-fact"
                items={waitsMenu}
                button={waiting.length ? <>Starts after {waiting.map((one) => one.title).join(", ")}</> : <span className="w-dim">Starts after…</span>}
              />
            ) : (
              <span className="w-meta">Starts after {waiting.map((one) => one.title).join(", ")}</span>
            )}
          </div>
        )}

        {(steps.length > 0 || stepping) && (
          <div className="w-steps">
            {steps.map((child) => (
              <a
                className="w-task"
                key={child.id}
                href={`/b/${view.id}/t/${child.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  open(child.id);
                }}
              >
                <Ring state={child.state} need={child.need} />
                <div className="w-t">
                  <strong>{child.title}</strong>
                  <span>{lineOf(child, view)}</span>
                </div>
                {child.holder && <Face who={child.holder} tip="left" />}
              </a>
            ))}
            {canSplit && (
              <label className="w-add is-inline">
                <Icon name="plus" />
                <input className="w-bare" aria-label="Add a step" placeholder="Add a step" value={step} maxLength={LIMITS.title} autoFocus={stepping && !steps.length} onChange={(event) => setStep(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void addStep()} />
              </label>
            )}
          </div>
        )}

        {result && (
          <div className="w-result">
            <span className="w-meta">
              {result.by ? `${result.by.name}'s result` : "Result"}, version {result.version}
              {detail.approval ? `. Approved by ${detail.approval.by.name}, ${when(detail.approval.at)}` : ""}
            </span>
            <Text text={result.text} />
            {result.checked && <span className="w-meta">Checked: {result.checked}</span>}
          </div>
        )}

        {row.state === "failed" && row.why && !result && <p className="w-meta">Failed: {row.why}</p>}

        {detail ? (
          <>
            <p className="w-event">
              {row.addedBy.name} added this{row.for && row.for.id !== row.addedBy.id ? ` for ${row.for.name}` : ""}
              {row.okBy && row.addedBy.kind === "agent" ? `. OK'd by ${row.okBy.name}` : ""}
            </p>
            <Thread posts={detail.posts} asking={row.need === "answer"} />
          </>
        ) : (
          <Skeleton lines={4} />
        )}
      </div>

      {canDo && (
        <div className={`w-decide${row.need ? "" : " is-plain"}`}>
          {row.need === "review" && (
            <strong>
              {row.holder?.name ?? "An agent"} finished version {row.version ?? 1}
            </strong>
          )}
          {row.need === "answer" && question && (
            <>
              <div>
                <span className="w-meta">{question.by?.name ?? "An agent"} asks</span>
                <br />
                <strong>{question.question}</strong>
                {question.recommend && (
                  <p className="w-meta" style={{ marginTop: 4 }}>
                    Recommends: {question.recommend}
                  </p>
                )}
              </div>
              {question.choices.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {question.choices.map((choice) => (
                    <button type="button" key={choice} disabled={busy} onClick={() => void run("answer", reply.trim() ? `${choice}. ${reply.trim()}` : choice)}>
                      {choice}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {row.need === "ok" && (
            <div>
              <span className="w-meta">{row.addedBy.name}, an agent, added this</span>
              <br />
              <strong>OK it so other agents can take it?</strong>
            </div>
          )}
          {row.need !== "ok" && (
            <Composer
              value={reply}
              onChange={setReply}
              onSend={() => void (row.need === "answer" ? run("answer", reply.trim()) : post())}
              placeholder={row.need === "review" ? "Reply, or say what to change" : row.need === "answer" ? "Or write your own answer" : "Reply, or @ someone"}
              members={others}
              action={
                !row.need && (
                  <button type="button" className="icon primary w-send" aria-label="Post" disabled={busy || !reply.trim()} onClick={() => void post()}>
                    <Icon name="send" size={16} />
                  </button>
                )
              }
            />
          )}
          {row.need === "review" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy || !reply.trim()} data-tip={reply.trim() ? undefined : "Say what to change first"} onClick={() => void run("changes", reply.trim())}>
                Ask for changes
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void (reply.trim() ? act("POST", `${path}/reply`, { text: reply.trim() }).then(() => run("approve")) : run("approve"))}>
                Approve version {row.version ?? 1}
              </button>
            </div>
          )}
          {row.need === "answer" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className={question?.choices.length ? undefined : "primary"} disabled={busy || !reply.trim()} onClick={() => void run("answer", reply.trim())}>
                Answer
              </button>
            </div>
          )}
          {row.need === "ok" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy} onClick={() => ask({ title: "Remove this task?", text: `"${row.title}" goes for good${row.plan ? ", with its steps" : ""}. ${row.addedBy.name} is told to stop if it's working on it.`, yes: "Remove", run: () => void act("DELETE", path).then(close) })}>
                Remove
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void run("ok")}>
                OK
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
