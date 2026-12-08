import { useRef, useState, type ReactNode } from "react";
import { LIMITS, isClosed, type BoardView, type Post, type TaskDetail, type TaskRow } from "../shared/contract.ts";
import { Dot, Face, Icon, Menu, Ring, useCopied, type MenuItem } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { due, lineOf, when } from "./words.ts";

const LINK = /(https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/g;

export function Text({ text }: { text: string }) {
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
              part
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
    <textarea className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus rows={3} onBlur={(event) => done(event.target.value)} onKeyDown={(event) => (event.key === "Escape" ? setEditing(false) : event.key === "Enter" && (event.metaKey || event.ctrlKey) ? done(event.currentTarget.value) : undefined)} />
  ) : (
    <input className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus onBlur={(event) => done(event.target.value)} onKeyDown={(event) => (event.key === "Escape" ? setEditing(false) : event.key === "Enter" ? done(event.currentTarget.value) : undefined)} />
  );
}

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
              <Face who={post.by} />
              <div style={{ minWidth: 0 }}>
                <div className="w-who">
                  <b>{post.by.name}</b>
                  {post.kind === "ask" ? "asked, " : post.kind === "answer" ? "answered, " : post.kind === "changes" ? "asked for changes, " : post.kind === "result" ? "posted an earlier result, " : ""}
                  {when(post.at)}
                </div>
                <Text text={post.text} />
              </div>
            </div>
          )
        )}
    </div>
  );
}

export function TaskPane({ view, detail, id, act, close, open }: { view: BoardView; detail: TaskDetail | null; id: string; act: Act; close: () => void; open: (id: string) => void }) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, copy] = useCopied();
  const scroll = useRef<HTMLDivElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);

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
    const ok = await act("POST", `${path}/reply`, { text });
    setBusy(false);
    if (!ok) return;
    setReply("");
    requestAnimationFrame(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" }));
  };

  const active = view.members.filter((member) => member.status === "active");
  const whoMenu: MenuItem[] = [{ label: "Anyone", on: !row.for, run: () => edit({ for: "" }) }, ...active.map((member) => ({ label: member.name, hint: member.kind === "agent" ? "Agent" : member.you ? "You" : "", on: row.for?.id === member.id, run: () => edit({ for: member.id }) }))];
  const taskMenu: (MenuItem | "line")[] = canDo
    ? [
        ...(row.state === "open" && !row.plan ? [{ label: "I'll do it", run: () => void act("POST", `${path}/take`) }] : []),
        ...(row.state === "working" ? [{ label: row.holder?.id === view.me.id ? "Hand it back" : `Take it back from ${row.holder?.name ?? "them"}`, run: () => void run("release") }] : []),
        ...(!closed && !row.plan ? [{ label: "Mark done", run: () => void run("done", reply.trim() || undefined) }] : []),
        ...(!closed ? [{ label: "Stop", run: () => void run("stop") }] : [{ label: "Reopen", run: () => void run("reopen") }]),
        "line",
        {
          label: "Remove",
          danger: true,
          run: () => {
            if (confirm(`Remove "${row.title}"? Its thread goes with it.`)) void act("DELETE", path).then(close);
          }
        }
      ]
    : [];

  const ask = detail?.ask;
  const result = detail?.result;

  return (
    <aside id="task" className="w-pane" aria-label="Task">
      <header>
        <button type="button" className="icon ghost w-only-phone" aria-label="Back to the list" style={{ marginLeft: -12 }} onClick={close}>
          <Icon name="left" />
        </button>
        <span className="w-grow" />
        <button type="button" className="icon ghost" aria-label={copied ? "Copied" : "Copy a link to this task"} title={copied ? "Copied" : "Copy a link to this task"} onClick={() => copy(`${location.origin}/b/${view.id}/t/${row.id}`)}>
          <Icon name={copied ? "check" : "link"} />
        </button>
        {taskMenu.length > 0 && <Menu label="Task menu" className="icon ghost" align="right" items={taskMenu} button={<Icon name="dots" />} />}
        <button type="button" className="icon ghost w-hide-phone" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </header>

      <div className="w-scroll" ref={scroll}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {canDo ? (
            <Editable value={row.title} placeholder="Title" most={LIMITS.title} onSave={(title) => title && edit({ title })}>
              <h1>{row.title}</h1>
            </Editable>
          ) : (
            <h1>{row.title}</h1>
          )}
          <div className="w-facts">
            <span className="w-fact">
              <Ring state={row.state} need={row.need} />
            </span>
            {canDo && !row.plan ? (
              <Menu
                label="Who it's for"
                className="w-fact"
                items={whoMenu}
                button={
                  <>
                    {who ? <Face who={who} size="sm" /> : null}
                    {who?.name ?? "Anyone"}
                  </>
                }
              />
            ) : (
              who && (
                <span>
                  <Face who={who} size="sm" />
                  {who.name}
                </span>
              )
            )}
            {canDo && view.lists.length > 1 ? (
              <Menu
                label="List"
                className="w-fact"
                items={view.lists.map((one) => ({ label: one.name, on: one.id === row.list, run: () => edit({ list: one.id }) }))}
                button={
                  <>
                    {list && <Dot tint={list.tint} />}
                    {list?.name}
                  </>
                }
              />
            ) : (
              view.lists.length > 1 && (
                <span>
                  {list && <Dot tint={list.tint} />}
                  {list?.name}
                </span>
              )
            )}
            {canEdit ? (
              <button type="button" className="w-fact" onClick={() => dateInput.current?.showPicker()}>
                {row.due ? due(row.due, true) : <span className="w-dim">Due date</span>}
                <input ref={dateInput} type="date" className="w-hidden" tabIndex={-1} aria-label="Due date" value={row.due ?? ""} onChange={(event) => edit({ due: event.target.value })} />
              </button>
            ) : (
              row.due && <span>{due(row.due, true)}</span>
            )}
            {canEdit ? (
              <Menu
                label="Priority"
                className="w-fact"
                items={[
                  { label: "High priority", on: row.priority === "high", run: () => edit({ priority: "high" }) },
                  { label: "Normal", on: !row.priority, run: () => edit({ priority: "" }) },
                  { label: "Low priority", on: row.priority === "low", run: () => edit({ priority: "low" }) }
                ]}
                button={row.priority === "high" ? "High priority" : row.priority === "low" ? "Low priority" : <span className="w-dim">Priority</span>}
              />
            ) : (
              row.priority && <span>{row.priority === "high" ? "High priority" : "Low priority"}</span>
            )}
          </div>
        </div>

        {canEdit ? (
          <Editable value={detail?.doneWhen ?? ""} placeholder="Say what done looks like" most={LIMITS.doneWhen} onSave={(done_when) => edit({ done_when })} multiline>
            <p style={{ fontSize: 16 }}>
              <span className="w-dim">Done when </span>
              {detail?.doneWhen ?? <span className="w-dim">… say what done looks like</span>}
            </p>
          </Editable>
        ) : (
          detail?.doneWhen && (
            <p style={{ fontSize: 16 }}>
              <span className="w-dim">Done when </span>
              {detail.doneWhen}
            </p>
          )
        )}

        {detail && detail.blockers.some((one) => one.state !== "done") && (
          <p className="w-meta">
            Starts after{" "}
            {detail.blockers
              .filter((one) => one.state !== "done")
              .map((one) => one.title)
              .join(", ")}
          </p>
        )}

        {detail && detail.children.length > 0 && (
          <div className="w-tasks" style={{ marginInline: -12 }}>
            {detail.children.map((child) => (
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
                {child.holder && <Face who={child.holder} />}
              </a>
            ))}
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
            <p className="w-event" style={{ paddingLeft: 0 }}>
              {row.addedBy.name} added this{row.for ? ` for ${row.for.name}` : ""}
              {row.okBy && row.addedBy.kind === "agent" ? `. OK'd by ${row.okBy.name}` : ""}
            </p>
            <Thread posts={detail.posts} asking={row.need === "answer"} />
          </>
        ) : (
          <p className="w-dim">Loading…</p>
        )}
      </div>

      {canDo && (
        <div className={`w-decide${row.need ? "" : " is-plain"}`}>
          {row.need === "review" && (
            <div>
              <span className="w-meta">{row.holder?.name ?? "An agent"} finished</span>
              <br />
              <strong>Approve version {row.version ?? 1}?</strong>
            </div>
          )}
          {row.need === "answer" && ask && (
            <>
              <div>
                <span className="w-meta">{ask.by?.name ?? "An agent"} asks</span>
                <br />
                <strong>{ask.question}</strong>
                {ask.recommend && <p className="w-meta" style={{ marginTop: 4 }}>Recommends: {ask.recommend}</p>}
              </div>
              {ask.choices.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {ask.choices.map((choice) => (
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
          <label className="w-field" hidden={row.need === "ok"}>
            <input
              className="w-bare"
              aria-label="Reply"
              placeholder={row.need === "review" ? "Reply, or say what to change" : row.need === "answer" ? "Or write your own answer" : "Reply"}
              value={reply}
              maxLength={LIMITS.post}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !reply.trim()) return;
                if (row.need === "answer") void run("answer", reply.trim());
                else void post();
              }}
            />
            {!row.need && (
              <button type="button" className="small" disabled={busy || !reply.trim()} onClick={() => void post()}>
                Post
              </button>
            )}
          </label>
          {row.need === "review" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy || !reply.trim()} title={reply.trim() ? undefined : "Say what to change first"} onClick={() => void run("changes", reply.trim())}>
                Ask for changes
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void (reply.trim() ? act("POST", `${path}/reply`, { text: reply.trim() }).then(() => run("approve")) : run("approve"))}>
                Approve version {row.version ?? 1}
              </button>
            </div>
          )}
          {row.need === "answer" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className={ask?.choices.length ? undefined : "primary"} disabled={busy || !reply.trim()} onClick={() => void run("answer", reply.trim())}>
                Answer
              </button>
            </div>
          )}
          {row.need === "ok" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy} onClick={() => void act("DELETE", path).then(close)}>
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
