import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FILE_TYPES, LIMITS, isClosed, typeOfName, type AskField, type BoardView, type Data, type FileRef, type MemberRow, type Post, type TaskDetail, type TaskRow } from "../shared/contract.ts";
import { toast } from "./api.ts";
import { Rich } from "./rich.tsx";
import { Dot, Face, Icon, Menu, Ring, Skeleton, leaving, composing, useCopied, type Asking, type MenuItem } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { asks, due, lineOf, stateLine, when } from "./words.ts";

const paneLeaving = leaving(240, { unless: ".w-pane" });

const AT = /(?:^|\s)@([\p{L}\p{N} ._'-]{0,24})$/u;

export type Fetcher = (task: string, file: FileRef) => Promise<Blob | null>;

const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 100) / 10} KB` : `${Math.round(bytes / 100_000) / 10} MB`);

// WHY: a file opens from the board with the person's own link, so it is fetched with their key and handed to the browser as a local copy, never as a public address
function FileChip({ task, file, fetcher }: { task: string; file: FileRef; fetcher?: Fetcher }) {
  const [preview, setPreview] = useState<string | null>(null);
  const image = file.type.startsWith("image/");
  useEffect(() => {
    if (!image || !fetcher) return;
    let url: string | null = null;
    let live = true;
    void fetcher(task, file).then((blob) => {
      if (!blob || !live) return;
      url = URL.createObjectURL(blob);
      setPreview(url);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // WHY: a file never changes once posted, so its thumbnail is fetched once per file, not again each time the thread redraws
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, fetcher, task, file.id]);
  const openIt = async () => {
    const blob = fetcher ? await fetcher(task, file) : null;
    if (!blob) return toast("Couldn't open that file. Try again.");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    if (!image && file.type !== "application/pdf" && !file.type.startsWith("text/")) link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <button type="button" className={`w-file${preview ? " is-image" : ""}`} onClick={() => void openIt()} title={`Open ${file.name}`}>
      {preview ? <img src={preview} alt={file.name} /> : <span className="w-file-ext">{FILE_TYPES[file.type] ?? "file"}</span>}
      <span className="w-t">
        <strong>{file.name}</strong>
        <span>{size(file.size)}</span>
      </span>
    </button>
  );
}

export function Files({ task, files, fetcher }: { task: string; files?: FileRef[]; fetcher?: Fetcher }) {
  if (!files?.length) return null;
  return (
    <div className="w-files">
      {files.map((file) => (
        <FileChip key={file.id} task={task} file={file} fetcher={fetcher} />
      ))}
    </div>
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
    <textarea className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus rows={3} onBlur={(event) => done(event.target.value)} onKeyDown={(event) => composing(event) || (event.key === "Escape" ? setEditing(false) : event.key === "Enter" && !event.shiftKey ? done(event.currentTarget.value) : undefined)} />
  ) : (
    <input className="w-area" defaultValue={value} maxLength={most} placeholder={placeholder} autoFocus onBlur={(event) => done(event.target.value)} onKeyDown={(event) => composing(event) || (event.key === "Escape" ? setEditing(false) : event.key === "Enter" ? done(event.currentTarget.value) : undefined)} />
  );
}

// WHY: an agent's question or recommendation can run long, so it shows four lines and opens on a press, and the choices under it always stay in reach
function Clamp({ children, className = "" }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || open) return;
    const measure = () => setLong(element.scrollHeight > element.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [open]);
  return (
    <>
      <div ref={box} className={`${className}${open ? "" : " w-clamp"}`}>
        {children}
      </div>
      {long && (
        <button type="button" className="w-more" onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </>
  );
}

const STAGES = ["Up next", "Working", "Needs you", "Done"] as const;

// WHY: where a task stands reads as one bar of four steps, with the step it is on named, so nobody has to decode a ring
function Stages({ task, theirs }: { task: TaskRow; theirs: boolean }) {
  const at = task.state === "done" || task.state === "failed" || task.state === "stopped" ? 3 : task.need || task.state === "needs-person" ? 2 : task.state === "working" ? 1 : 0;
  const last = task.state === "failed" ? "Failed" : task.state === "stopped" ? "Stopped" : "Done";
  return (
    <ol className={`w-stages${task.state === "failed" ? " is-fail" : task.state === "stopped" ? " is-stop" : ""}`} aria-label={`Where it stands: ${at === 3 ? last : at === 2 && theirs ? "Needs a person" : STAGES[at]}`}>
      {STAGES.map((stage, index) => (
        <li key={stage} className={index < at ? "is-past" : index === at ? "is-now" : undefined} aria-current={index === at ? "step" : undefined}>
          {index === 3 ? last : index === 2 && theirs ? "Needs a person" : stage}
        </li>
      ))}
    </ol>
  );
}

const SAID: Partial<Record<Post["kind"], string>> = { ask: "asked", answer: "answered", changes: "asked for changes" };

// WHY: each version an agent posts stays in the thread, but only the latest is read in full; earlier ones fold to one line that opens on a press
function Thread({ task, posts, asking, fetcher }: { task: string; posts: Post[]; asking: boolean; fetcher?: Fetcher }) {
  const results = posts.filter((post) => post.kind === "result");
  const latest = results.at(-1)?.id;
  const pending = asking ? posts.findLast((post) => post.kind === "ask")?.id : undefined;
  return (
    <div className="w-thread">
      {posts
        .filter((post) => post.id !== latest && post.id !== pending)
        .map((post) => {
          if (post.kind === "line" || !post.by) {
            return (
              <p className="w-event" key={post.id}>
                {post.text}, {when(post.at)}
              </p>
            );
          }
          if (post.kind === "result") {
            const version = results.findIndex((one) => one.id === post.id) + 1;
            return (
              <details className="w-earlier" key={post.id}>
                <summary>
                  <Face who={post.by} size="sm" tip={false} />
                  <span className="w-grow">
                    {post.by.name}'s version {version}, {when(post.at)}
                  </span>
                </summary>
                <Rich text={post.text} />
                <Files task={task} files={post.files} fetcher={fetcher} />
              </details>
            );
          }
          return (
            <div className="w-post" key={post.id}>
              <Face who={post.by} tip={false} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="w-who">
                  <b>{post.by.name}</b>
                  {SAID[post.kind] ? `${SAID[post.kind]}, ` : ""}
                  {when(post.at)}
                </div>
                {post.text && <Rich text={post.text} mentions={post.mentions} />}
                {post.data !== undefined && <DataTable data={post.data} />}
                <Files task={task} files={post.files} fetcher={fetcher} />
              </div>
            </div>
          );
        })}
    </div>
  );
}

// WHY: a short form an agent asks for is filled in place: each field takes only what its kind allows, and the agent gets the values as they are
function Form({ fields, values, onChange }: { fields: AskField[]; values: Record<string, string | number | boolean>; onChange: (values: Record<string, string | number | boolean>) => void }) {
  const set = (name: string, value: string | number | boolean | undefined) => {
    const next = { ...values };
    if (value === undefined || value === "") delete next[name];
    else next[name] = value;
    onChange(next);
  };
  return (
    <div className="w-form">
      {fields.map((field) => (
        <label key={field.name} className="w-form-field">
          <span className="w-meta">{field.name}</span>
          {field.type === "yes" ? (
            <span className="w-choices">
              {[true, false].map((yes) => (
                <button type="button" key={String(yes)} className={`w-choice${values[field.name] === yes ? " is-on" : ""}`} aria-pressed={values[field.name] === yes} onClick={() => set(field.name, values[field.name] === yes ? undefined : yes)}>
                  {yes ? "Yes" : "No"}
                </button>
              ))}
            </span>
          ) : field.type === "choice" ? (
            <select className="w-area" value={String(values[field.name] ?? "")} onChange={(event) => set(field.name, event.target.value)}>
              <option value="">Pick one</option>
              {field.options?.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          ) : (
            field.type === "number" ? (
              <NumberField value={typeof values[field.name] === "number" ? (values[field.name] as number) : undefined} onChange={(value) => set(field.name, value)} />
            ) : (
              <input className="w-area" type={field.type === "date" ? "date" : "text"} value={String(values[field.name] ?? "")} onChange={(event) => set(field.name, event.target.value)} />
            )
          )}
        </label>
      ))}
    </div>
  );
}

// WHY: a number is typed through steps like "1." that aren't numbers yet, so the field shows what was typed while it means the number held, and shows the number held when that changes anywhere else: Cancel, an agent, or a field this person can't edit
function NumberField({ value, onChange }: { value: number | undefined; onChange: (value: number | undefined) => void }) {
  const [typed, setTyped] = useState("");
  const shown = typed !== "" && Number(typed) === value ? typed : value === undefined ? "" : String(value);
  return (
    <input
      className="w-area"
      type="number"
      inputMode="decimal"
      value={shown}
      onChange={(event) => {
        setTyped(event.target.value);
        onChange(event.target.value === "" ? undefined : Number(event.target.value));
      }}
    />
  );
}

const cell = (value: unknown): string => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : value === true ? "Yes" : value === false ? "No" : String(value));

// WHY: rows an agent posts read as a table, so a comparison or a list of numbers is scanned instead of decoded from JSON
function DataTable({ data }: { data: Data }) {
  const rows = Array.isArray(data) ? data : null;
  const keys = rows ? [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(0, 12) : [];
  return (
    <div className="w-data">
      <table>
        {rows ? (
          <>
            <thead>
              <tr>
                {keys.map((key) => (
                  <th key={key}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {keys.map((key) => (
                    <td key={key}>{cell(row[key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </>
        ) : (
          <tbody>
            {Object.entries(data).map(([key, value]) => (
              <tr key={key}>
                <th>{key}</th>
                <td>{cell(value)}</td>
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

export interface Picked {
  name: string;
  type: string;
  size: number;
  text?: string;
  base64?: string;
}

const ACCEPT = Object.keys(FILE_TYPES).join(",");

async function pick(file: File): Promise<Picked | string> {
  const type = FILE_TYPES[file.type] ? file.type : typeOfName(file.name);
  if (!type) return `${file.name} isn't a kind of file a board keeps.`;
  if (file.size > LIMITS.fileBytes) return `${file.name} is bigger than ${LIMITS.fileBytes / 1_000_000} MB.`;
  if (type.startsWith("text/") || type === "application/json") return { name: file.name, type, size: file.size, text: await file.text() };
  const data = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (data === null) return `Couldn't read ${file.name}. Try it again.`;
  return { name: file.name, type, size: file.size, base64: data };
}

// WHY: writing @ and a name is how a person points an agent at a task, so the box offers the board's names and sends them as mentions; files ride along with the post
function Composer({ value, onChange, onSend, placeholder, members, action, files, onFiles }: { value: string; onChange: (value: string) => void; onSend: () => void; placeholder: string; members: MemberRow[]; action?: ReactNode; files?: Picked[]; onFiles?: (files: Picked[]) => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const jump = useRef<number | null>(null);
  // WHY: the box's label also holds its buttons, so it names the text area outright; a click in its padding then lands in the text, not on Attach or @
  const field = useId();
  const [caret, setCaret] = useState(0);
  // WHY: the caret moves in the same frame the name lands, so typing straight on never splits around it
  useLayoutEffect(() => {
    if (jump.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(jump.current, jump.current);
    jump.current = null;
  });
  const [chosen, setChosen] = useState(0);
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
    if (composing(event)) return;
    if (offers.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      return setChosen((chosen + (event.key === "ArrowDown" ? 1 : offers.length - 1)) % offers.length);
    }
    if (offers.length && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      return choose(offers[chosen % offers.length]!);
    }
    if (event.key === "Enter" && !event.shiftKey && (value.trim() || files?.length)) {
      event.preventDefault();
      onSend();
    }
  };
  const add = async (list: FileList | null) => {
    if (!list || !onFiles) return;
    const got = await Promise.all([...list].map(pick));
    for (const one of got) if (typeof one === "string") toast(one);
    const next = [...(files ?? []), ...got.filter((one): one is Picked => typeof one !== "string")].slice(0, LIMITS.filesPerPost);
    onFiles(next);
    area.current?.focus();
  };
  return (
    <div
      className="w-compose-wrap"
      onDragOver={(event) => onFiles && event.preventDefault()}
      onDrop={(event) => {
        if (!onFiles) return;
        event.preventDefault();
        void add(event.dataTransfer.files);
      }}
    >
      {files && files.length > 0 && (
        <div className="w-picked">
          {files.map((file, index) => (
            <span className="w-tag" key={`${file.name}-${index}`}>
              {file.name}
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onFiles?.(files.filter((_, at) => at !== index))}>
                <Icon name="close" size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      <label className="w-field w-compose" htmlFor={field}>
        {offers.length > 0 && (
          <div className="w-pop is-anchored" role="listbox" aria-label="Mention">
            {offers.map((member, index) => (
              <button type="button" key={member.id} role="option" aria-selected={index === chosen % offers.length} className={index === chosen % offers.length ? "is-on" : ""} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(member)}>
                <Face who={member} size="sm" tip={false} />
                <span className="w-grow">{member.name}</span>
                <span className="w-dim">{member.kind === "agent" ? "Agent" : ""}</span>
              </button>
            ))}
          </div>
        )}
        {onFiles && (
          <>
            <button type="button" className="icon ghost w-attach" aria-label="Attach a file" onClick={() => chooser.current?.click()}>
              <Icon name="clip" size={18} />
            </button>
            <input ref={chooser} type="file" multiple accept={ACCEPT} hidden onChange={(event) => void add(event.target.files).then(() => (event.target.value = ""))} />
          </>
        )}
        {members.length > 0 && (
          <button
            type="button"
            className="icon ghost w-attach"
            aria-label="Mention someone"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const at = area.current?.selectionStart ?? value.length;
              const lead = at > 0 && !/\s/.test(value[at - 1] ?? "") ? " @" : "@";
              onChange(`${value.slice(0, at)}${lead}${value.slice(at)}`);
              jump.current = at + lead.length;
              setCaret(at + lead.length);
              setChosen(0);
            }}
          >
            <span className="w-at-key" aria-hidden="true">
              @
            </span>
          </button>
        )}
        <textarea
          ref={area}
          id={field}
          className="w-bare"
          aria-label="Reply"
          enterKeyHint="send"
          placeholder={placeholder}
          value={value}
          rows={Math.min(6, Math.max(1, value.split("\n").length))}
          maxLength={LIMITS.post}
          onChange={(event) => {
            onChange(event.target.value);
            setCaret(event.target.selectionStart);
            setChosen(0);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={keys}
        />
        {action}
      </label>
    </div>
  );
}

const mentioned = (text: string, members: MemberRow[]) => members.filter((member) => text.toLowerCase().includes(`@${member.name.toLowerCase()}`)).map((member) => member.name);

// WHY: a second Enter or press while the first is on its way would post or answer twice; this is seen at once, before React re-renders
const sending = new Set<string>();

export function TaskPane({ view, detail, missing = false, id, act, close, open, ask, fetcher }: { view: BoardView; detail: TaskDetail | null; missing?: boolean; id: string; act: Act; close: () => void; open: (id: string) => void; ask: (asking: Asking) => void; fetcher?: Fetcher }) {
  const [reply, setReply] = useState("");
  const [attached, setAttached] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [step, setStep] = useState("");
  const [copied, copy] = useCopied();
  const [dating, setDating] = useState(false);
  const [linking, setLinking] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string | number | boolean>>({});
  const [opened] = useState(() => Date.now());
  const [draft, setDraft] = useState<Record<string, string | number | boolean> | null>(null);
  const scroll = useRef<HTMLDivElement>(null);

  const row: TaskRow | undefined = detail?.task ?? view.tasks.find((task) => task.id === id);
  if (!row)
    return (
      <aside className="w-pane" aria-label="Task" ref={paneLeaving}>
        <header>
          <span className="w-grow" />
          <button type="button" className="icon ghost" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className="w-scroll">{missing ? <p className="w-dim">That task is gone.</p> : <Skeleton lines={4} />}</div>
      </aside>
    );

  const closed = isClosed(row.state);
  const canDo = view.me.role !== "view";
  // WHY: the bar asks only someone who can answer it, as the board decides; anyone else gets the plain reply box
  const need = row.need && asks(view, row) ? row.need : undefined;
  const canEdit = canDo && !closed;
  const list = view.lists.find((one) => one.id === row.list);
  const who = row.holder ?? row.for;
  const path = `/tasks/${row.id}`;
  const active = view.members.filter((member) => member.status === "active");
  const others = active.filter((member) => !member.you);
  const edit = (body: object) => void act("PATCH", path, body);
  // WHY: the field keeps what is typed; a date is saved once its year is a real one, so typing 2026 a digit at a time never saves the year 0002
  const keepDue = (value: string) => value !== (row.due ?? "") && (value === "" || /^(19|20|21)\d\d-/.test(value)) && edit({ due: value });
  const send = async (method: string, to: string, body: object) => {
    if (sending.has(path)) return null;
    sending.add(path);
    setBusy(true);
    const ok = await act(method, to, body).finally(() => sending.delete(path));
    setBusy(false);
    return ok;
  };
  const run = async (answer: string, text?: string, extra: object = {}) => {
    const ok = await send("POST", `${path}/decide`, { answer, ...(text ? { text } : {}), ...(answer === "approve" ? { version: row.version ?? 0 } : {}), ...extra });
    if (ok) setReply("");
    return ok;
  };
  // WHY: the note goes first, and the work is approved only once the note has landed, so the note is never lost or posted twice
  const approve = async () => {
    const note = reply.trim();
    if (note && !(await send("POST", `${path}/reply`, { text: note }))) return;
    await run("approve");
  };
  const post = async () => {
    const text = reply.trim();
    if (!text && !attached.length) return;
    const ok = await send("POST", `${path}/reply`, { ...(text ? { text, mention: mentioned(text, others) } : {}), ...(attached.length ? { files: attached.map(({ name, type, text: body, base64 }) => ({ name, type, ...(body !== undefined ? { text: body } : { base64 }) })) } : {}) });
    if (!ok) return;
    setReply("");
    setAttached([]);
    requestAnimationFrame(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight }));
  };
  const addStep = async () => {
    const title = step.trim();
    if (!title) return;
    setStep("");
    // WHY: a refused step comes back to the box, so what was typed is never lost
    if (!(await act("POST", "/tasks", { title: title.slice(0, LIMITS.title), step_of: row.id }))) setStep((now) => now || title);
  };

  const blockers = detail?.blockers ?? [];
  const waiting = blockers.filter((one) => one.state !== "done");
  const startsAfter = waiting.length ? `Starts after ${waiting[0]!.title}${waiting.length > 1 ? ` and ${waiting.length - 1} more` : ""}` : "";
  const candidates = view.tasks.filter((task) => task.id !== row.id && !task.parent && task.parent !== row.id && !isClosed(task.state));
  // WHY: the menu stays open, so each tick builds on the last one sent, not on what the board showed before it answered
  const waits = { on: blockers.map((one) => one.id) };
  // WHY: every open task is offered, in the board's order, so none is out of reach and nothing moves under the pointer while ticking; the menu scrolls
  const waitsMenu: MenuItem[] = candidates.map((task) => ({
    label: task.title,
    on: blockers.some((one) => one.id === task.id),
    keep: true,
    run: () => {
      waits.on = waits.on.includes(task.id) ? waits.on.filter((one) => one !== task.id) : [...waits.on, task.id];
      edit({ blocked_by: waits.on });
    }
  }));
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
    ...(!row.parent && !waiting.length && !linking && candidates.length ? [{ label: "Starts after another task", run: () => setLinking(true) }] : []),
    ...(!row.plan && !row.check && waiting.length ? [{ label: "Check the work before it", run: () => edit({ check: true }) }] : [])
  ];
  const taskMenu: (MenuItem | "line")[] = canDo
    ? [
        ...(row.state === "open" && !row.plan && (row.need !== "offer" || asks(view, row)) ? [{ label: "Start working on it", run: () => void act("POST", `${path}/take`) }] : []),
        ...(row.state === "working" && !row.plan ? [{ label: "Move back to Up next", run: () => void run("release") }] : []),
        ...(!closed && !row.plan && row.need !== "review" && (row.need !== "offer" || asks(view, row)) ? [{ label: "Mark done", run: () => void run("done", reply.trim() || undefined) }] : []),
        ...(row.owner?.id === view.me.id ? [{ label: row.private ? "Show it to the board" : "Make it private", run: () => edit({ private: !row.private }) }] : []),
        ...(closed ? [{ label: "Reopen", run: () => void run("reopen") }] : row.need !== "offer" || asks(view, row) ? [{ label: row.plan ? "Stop plan" : "Stop task", run: () => ask({ title: `Stop "${row.title}"?`, text: `${row.holder && row.holder.id !== view.me.id ? `${row.holder.name} will stop working on it. ` : ""}${row.plan ? "Its steps will stop too. " : ""}You can reopen it later.`, yes: "Stop", run: () => void run("stop") }) }] : []),
        ...(row.need !== "offer" || asks(view, row)
          ? (["line", { label: row.plan ? "Delete plan" : "Delete task", danger: true, run: () => ask({ title: row.plan ? "Delete this plan?" : "Delete this task?", text: `"${row.title}" goes for good, with its thread${row.plan ? " and its steps" : ""}.`, yes: "Delete", run: () => void act("DELETE", path).then((ok) => ok && close()) }) }] as (MenuItem | "line")[])
          : [])
      ]
    : [];

  const question = detail?.ask;
  // WHY: Enter in the reply box answers exactly as the Answer button does, with what's picked and filled in
  const answerReady = question?.multi ? picks.length > 0 || Boolean(reply.trim()) : question?.fields?.length ? !question.fields.some((field) => field.required && (values[field.name] === undefined || values[field.name] === "")) : Boolean(reply.trim());
  const answer = () => (question?.multi ? run("answer", [picks.join(", "), reply.trim()].filter(Boolean).join(". ")) : question?.fields?.length ? run("answer", reply.trim() || undefined, { values }) : run("answer", reply.trim()));
  // WHY: open work nobody has touched for a month is asked about once, closed or kept, instead of being erased behind anyone's back
  const stale = !row.need && !closed && !row.plan && (row.state === "open" || row.state === "blocked") && opened - row.updatedAt > 30 * 86_400_000;
  const result = detail?.result;
  const steps = detail?.children ?? [];

  return (
    <aside id="task" className="w-pane" aria-label="Task" tabIndex={-1} ref={paneLeaving}>
      <header>
        <button type="button" className="ghost w-only-phone w-back" aria-label={`Back to ${view.title}`} onClick={close}>
          <Icon name="left" />
          <span className="w-clip">{view.title}</span>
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
          <div className="w-pane-note" data-paper={list?.tint ?? "lemon"}>
            {canEdit ? (
              <Editable value={row.title} placeholder="Title" most={LIMITS.title} onSave={(title) => title && edit({ title })}>
                <h1>{row.title}</h1>
              </Editable>
            ) : (
              <h1>{row.title}</h1>
            )}
          </div>
          <div className="w-facts">
            <span className="w-state">
              <Ring state={row.state} need={row.need} />
              {stateLine(row, row.need && row.need !== "stuck" && !need ? (row.owner?.name ?? "a person") : undefined)}
            </span>
            {canEdit && !row.plan ? (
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
            {row.owner &&
              (canEdit && (row.owner.id === view.me.id || list?.level === "manage") ? (
                <Menu
                  label="Who looks after it"
                  className="w-fact"
                  items={active.filter((member) => member.kind === "person").map((member) => ({ label: member.name, lead: <Face who={member} size="sm" tip={false} />, on: row.owner?.id === member.id, run: () => edit({ owner: member.id }) }))}
                  button={<span className="w-dim">{row.owner.id === view.me.id ? "You look after this" : `${row.owner.name} looks after this`}</span>}
                />
              ) : (
                <span className="w-dim">{row.owner.id === view.me.id ? "You look after this" : `${row.owner.name} looks after this`}</span>
              ))}
            {row.private && <span className="w-dim">Private</span>}
            {canEdit && dating ? (
              <input type="date" className="w-date" aria-label="Due date" autoFocus defaultValue={row.due ?? ""} onChange={(event) => keepDue(event.target.value)} onBlur={(event) => (keepDue(event.currentTarget.value), setDating(false))} onKeyDown={(event) => (event.key === "Enter" || event.key === "Escape") && setDating(false)} />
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
            {row.check && (canEdit ? <Menu label="Checks the work before it" className="w-fact" items={[{ label: "Make it a normal task", run: () => edit({ check: false }) }]} button="Checks the work before it" /> : <span>Checks the work before it</span>)}
            {row.priority && (canEdit ? <Menu label="Priority" className="w-fact" items={priorityMenu} button={row.priority === "high" ? "High priority" : "Low priority"} /> : <span>{row.priority === "high" ? "High priority" : "Low priority"}</span>)}
            {canEdit && more.length > 0 && <Menu label="Add to this task" className="w-fact is-add" tip="Add" items={more} button={<Icon name="plus" size={16} />} />}
          </div>
        </div>

        <Stages task={row} theirs={Boolean(row.need) && !need} />

        {list?.fields && list.fields.length > 0 && (
          <div className="w-values">
            <Form fields={list.fields.map((field) => ({ ...field, required: undefined }))} values={draft ?? row.values ?? {}} onChange={canEdit ? setDraft : () => undefined} />
            {draft && (
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="small ghost" onClick={() => setDraft(null)}>
                  Cancel
                </button>
                <button type="button" className="small primary" onClick={() => void act("PATCH", path, { fields: Object.fromEntries(list.fields!.map((field) => [field.name, draft[field.name] ?? ""])) }).then((ok) => ok && setDraft(null))}>
                  Save
                </button>
              </div>
            )}
          </div>
        )}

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
                button={waiting.length ? <span className="w-clip">{startsAfter}</span> : <span className="w-dim">Starts after…</span>}
              />
            ) : (
              <span className="w-meta">{startsAfter}</span>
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
                <input className="w-bare" aria-label="Add a step" placeholder="Add a step" enterKeyHint="done" value={step} maxLength={LIMITS.title} autoFocus={stepping && !steps.length} onChange={(event) => setStep(event.target.value)} onKeyDown={(event) => event.key === "Enter" && !composing(event) && void addStep()} />
              </label>
            )}
          </div>
        )}

        {result && (
          <div className="w-result">
            <span className="w-meta">
              {result.by ? `${result.by.name} finished this` : "The result"}{result.version > 1 ? `, version ${result.version}` : ""}
              {detail.approval ? `. ${detail.approval.by.name} approved it, ${when(detail.approval.at)}` : ""}
            </span>
            <Clamp className="w-clamp-8">
              <Rich text={result.text} />
            </Clamp>
            {row.show && "url" in row.show && (
              <a className="w-shown-link" href={row.show.url} target="_blank" rel="noopener noreferrer">
                <Icon name="link" size={16} />
                <span className="w-clip">{row.show.url.replace(/^https:\/\//, "")}</span>
              </a>
            )}
            <Files task={row.id} files={result.files} fetcher={fetcher} />
            {result.checked && <span className="w-meta">Checked: {result.checked}</span>}
          </div>
        )}

        {row.state === "failed" && row.why && !result && <p className="w-meta">Failed: {row.why}</p>}

        {detail ? (
          <>
            <p className="w-event">
              {row.for && row.for.id !== row.addedBy.id ? `${row.addedBy.name} assigned this to ${row.for.name}` : `${row.addedBy.name} created this task`}
              {row.okBy && row.addedBy.kind === "agent" ? `. ${row.okBy.name} said OK` : ""}
            </p>
            <Thread task={row.id} posts={detail.posts} asking={row.need === "answer"} fetcher={fetcher} />
          </>
        ) : (
          <Skeleton lines={4} />
        )}
      </div>

      {canDo && (
        <div className={`w-decide${need ? "" : " is-plain"}`}>
          {need === "review" && (
            <strong>
              {row.holder?.name ?? "An agent"} finished. Is it ready?
            </strong>
          )}
          {need === "answer" && question && (
            <div className="w-asked">
              <div className="w-ask">
                <span className="w-meta">{question.by?.name ?? "An agent"} asks</span>
                <Clamp>
                  <strong>{question.question}</strong>
                </Clamp>
                {question.recommend && <Clamp className="w-meta">Recommends: {question.recommend}</Clamp>}
              </div>
              {question.choices.length > 0 && !question.multi && (
                <div className="w-choices">
                  {question.choices.map((choice) => (
                    <button type="button" className="w-choice" key={choice} disabled={busy} onClick={() => void run("answer", reply.trim() ? `${choice}. ${reply.trim()}` : choice)}>
                      {choice}
                    </button>
                  ))}
                </div>
              )}
              {question.multi && (
                <div className="w-choices" role="group" aria-label="Pick any">
                  {question.choices.map((choice) => (
                    <button type="button" className={`w-choice${picks.includes(choice) ? " is-on" : ""}`} aria-pressed={picks.includes(choice)} key={choice} disabled={busy} onClick={() => setPicks(picks.includes(choice) ? picks.filter((one) => one !== choice) : [...picks, choice])}>
                      {choice}
                    </button>
                  ))}
                </div>
              )}
              {question.fields && question.fields.length > 0 && <Form fields={question.fields} values={values} onChange={setValues} />}
            </div>
          )}
          {need === "ok" && (
            <div>
              <span className="w-meta">{row.addedBy.name} {row.plan ? "made this plan" : "added this task"}</span>
              <br />
              <strong>{row.plan ? "Start it, or say what to change?" : "Let other agents start it?"}</strong>
            </div>
          )}
          {need === "offer" && (
            <div>
              <span className="w-meta">{row.addedBy.name} is offering this</span>
              <br />
              <strong>Take it on?</strong>
            </div>
          )}
          {need === "stuck" && (
            <div>
              <strong>{row.plan ? "A step failed" : `${row.stuckOn ?? "A task it waits on"} didn't finish, so this can't start`}</strong>
              <br />
              <span className="w-meta">{row.plan ? "Reopen the step above, or stop the plan." : "Let it start without that task, give it to someone, or stop it."}</span>
            </div>
          )}
          {stale && (
            <div>
              <strong>Is this still needed?</strong>
              <br />
              <span className="w-meta">Nothing has happened on it since {when(row.updatedAt)}.</span>
            </div>
          )}
          {(need !== "ok" || Boolean(row.plan)) && (
            <Composer
              value={reply}
              onChange={setReply}
              onSend={() => void (need === "answer" ? answerReady && answer() : need === "ok" ? run("change", reply.trim()) : post())}
              placeholder={need === "ok" ? "Say what to change" : need === "review" ? "Reply, or say what to change" : need === "answer" ? "Or write your own answer" : who && who.id !== view.me.id && !closed ? `Message ${who.name}` : "Reply, or @ someone"}
              {...(!need ? { files: attached, onFiles: setAttached } : {})}
              members={others}
              action={
                !need && (
                  <button type="button" className="icon primary w-send" aria-label="Post" disabled={busy || (!reply.trim() && !attached.length)} onClick={() => void post()}>
                    <Icon name="send" size={16} />
                  </button>
                )
              }
            />
          )}
          {need === "review" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy || !reply.trim()} data-tip={reply.trim() ? undefined : "Say what to change first"} onClick={() => void run("changes", reply.trim())}>
                Ask for changes
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void approve()}>
                {(row.version ?? 1) > 1 ? `Approve version ${row.version}` : "Approve"}
              </button>
            </div>
          )}
          {need === "answer" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className={question?.choices.length && !question.multi && !question.fields?.length ? undefined : "primary"} disabled={busy || !answerReady} onClick={() => void answer()}>
                Answer
              </button>
            </div>
          )}
          {need === "ok" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              {row.plan ? (
                <button type="button" disabled={busy || !reply.trim()} data-tip={reply.trim() ? undefined : "Say what to change first"} onClick={() => void run("change", reply.trim())}>
                  Ask for changes
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => ask({ title: "Delete this task?", text: `"${row.title}" goes for good. If ${row.addedBy.name} is working on it, it stops.`, yes: "Delete", run: () => void act("DELETE", path).then((ok) => ok && close()) })}>
                  Delete
                </button>
              )}
              <button type="button" className="primary" disabled={busy} onClick={() => void run("ok")}>
                {row.plan ? "Start" : "OK"}
              </button>
            </div>
          )}
          {need === "offer" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy} onClick={() => void run("notnow").then((ok) => ok && close())}>
                Not now
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void run("take")}>
                Take it on
              </button>
            </div>
          )}
          {need === "stuck" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy} onClick={() => ask({ title: `Stop "${row.title}"?`, text: `${row.plan ? "Its steps will stop too. " : ""}You can reopen it later.`, yes: "Stop", run: () => void run("stop") })}>
                {row.plan ? "Stop the plan" : "Stop"}
              </button>
              {!row.plan && (
                <button type="button" className="primary" disabled={busy} onClick={() => edit({ blocked_by: blockers.filter((one) => one.state !== "failed").map((one) => one.id) })}>
                  Start without it
                </button>
              )}
            </div>
          )}
          {stale && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" disabled={busy} onClick={() => void run("stop")}>
                Close it
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void run("keep")}>
                Keep it
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
