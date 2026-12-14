import { useCallback, useEffect, useState } from "react";
import type { MarkId } from "../shared/agents.ts";
import { FIELD_TYPES, LEVELS, LIMITS, atLevel, ROUTINE_URL, type BoardView, type FieldType, type Level, type ListField, type ListRow, type MemberRow, type Role, type Where } from "../shared/contract.ts";
import { constructLink, joinMessage } from "../shared/guide.ts";
import { Face, Icon, LookPicker, Menu, Popover, Segmented, Sheet, SheetHead, Swap, composing, useCopied, type Asking, type MenuItem } from "./ui.tsx";
import { toast } from "./api.ts";
import type { Act } from "./use-board.ts";
import { listName, memberLine, slug, when } from "./words.ts";

// WHY: a join code works for 15 minutes, so while it's on screen a fresh one replaces it a minute before it runs out, and a pasted message is never stale
export function useJoinCode(act: Act, on: boolean, lists: string[] | null = null) {
  const [made, setMade] = useState<{ scope: string; code: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const scope = lists?.join(",") ?? "";
  const make = useCallback(
    (live: () => boolean = () => true) =>
      act<{ code: string }>("POST", "/agents", { where: "terminal", ...(scope ? { lists: scope.split(",") } : {}) }).then((got) => {
        if (!live()) return;
        if (got) setMade({ scope, code: got.code });
        else setFailed(scope);
      }),
    [act, scope]
  );
  useEffect(() => {
    if (!on) return;
    let live = true;
    void make(() => live);
    const fresh = setInterval(() => void make(() => live), (LIMITS.joinMinutes - 1) * 60_000);
    return () => {
      live = false;
      clearInterval(fresh);
    };
  }, [on, make]);
  const code = made?.scope === scope ? made.code : null;
  return {
    code,
    failed: failed === scope && !code,
    retry: () => {
      setFailed(null);
      void make();
    }
  };
}

const PLACE: Record<Where, string> = { terminal: "An agent in a terminal", chat: "An agent in a chat app", server: "An agent on a server", cloud: "A cloud agent" };

// WHY: over the board only the first few asks show, so a crowd of agents asking at once never makes the notice taller than the screen; Share lists them all
export function Joins({ view, act, first = false, most, onMore }: { view: BoardView; act: Act; first?: boolean; most?: number; onMore?: () => void }) {
  const [allowed, setAllowed] = useState<string | null>(null);
  const [task, setTask] = useState("");
  const pending = view.members.filter((member) => member.status === "pending");
  const fresh = allowed ? view.members.find((member) => member.id === allowed && member.status === "active") : undefined;
  if ((!pending.length && !fresh) || view.me.role === "view") return null;
  return (
    <>
      {first && fresh && (
        <form
          className="w-task w-join"
          onSubmit={(event) => {
            event.preventDefault();
            if (!task.trim()) return;
            void act("POST", "/tasks", { title: task.trim().slice(0, LIMITS.title), for: fresh.id }).then((made) => made && (setTask(""), setAllowed(null)));
          }}
        >
          <Face who={fresh} tip={false} />
          <div className="w-t is-wrap">
            <strong>{fresh.name} is in. What should it do first?</strong>
            <input className="w-area" value={task} maxLength={LIMITS.title} placeholder="Its first task" aria-label={`First task for ${fresh.name}`} autoFocus onChange={(event) => setTask(event.target.value)} />
          </div>
          <span className="w-pair">
            <button type="button" className="small ghost" onClick={() => setAllowed(null)}>
              Later
            </button>
            <button type="submit" className="small primary" disabled={!task.trim()}>
              Give it
            </button>
          </span>
        </form>
      )}
      {pending.slice(0, most).map((member) => (
        <div className="w-task w-join" key={member.id}>
          <Face who={member} tip={false} />
          <div className="w-t is-wrap">
            <strong>{member.client ? `${member.client} wants to join` : `${PLACE[member.where ?? "terminal"]} wants to join`}</strong>
            {member.about && <span className="w-about">{member.about}</span>}
            <span>
              {member.name === "Agent" || member.name === member.client ? "Asked" : `Calls itself ${member.name}. Asked`}
              {member.askedAt ? ` at ${when(member.askedAt)}` : ""}
              {member.host ? ` from ${member.host}` : ""}. It will work on {member.lists ? member.lists.map((id) => listName(view, id)).join(", ") : "all lists"}
            </span>
          </div>
          <span className="w-pair">
            <button type="button" className="small" onClick={() => void act("POST", `/joins/${member.id}`, { allow: false })}>
              Refuse
            </button>
            <button type="button" className="small primary" onClick={() => void act("POST", `/joins/${member.id}`, { allow: true }).then((ok) => ok && setAllowed(member.id))}>
              Allow
            </button>
          </span>
        </div>
      ))}
      {most !== undefined && pending.length > most && onMore && (
        <div className="w-task w-join is-more">
          <span className="w-t is-wrap">
            <strong>{pending.length - most} more {pending.length - most === 1 ? "agent wants" : "agents want"} to join</strong>
          </span>
          <span className="w-pair">
            <button type="button" className="small" onClick={onMore}>
              See all
            </button>
          </span>
        </div>
      )}
    </>
  );
}

const listItems = (view: BoardView, lists: string[] | null, onChange: (lists: string[] | null) => void): (MenuItem | "line")[] => {
  // WHY: the menu stays open, so a second tick can land before the board answers the first; each tick builds on the last one sent, not on what the board showed
  let current = lists;
  const set = (next: string[] | null) => {
    current = next;
    onChange(next);
  };
  const toggle = (id: string) => {
    const next = current?.includes(id) ? current.filter((one) => one !== id) : [...(current ?? []), id];
    set(next.length && next.length < view.lists.length ? next : null);
  };
  return [{ label: "All lists", on: !lists, keep: true, run: () => set(null) }, "line", ...view.lists.map((list) => ({ label: list.name, on: Boolean(lists?.includes(list.id)), keep: true, run: () => toggle(list.id) }))];
};

// WHY: one message connects any agent, so there is nothing to choose first: the message itself says what to do with a terminal and what to ask for without one
export function ConnectSheet({ view, act, onClose, guide }: { view: BoardView; act: Act; onClose: () => void; guide: () => void }) {
  const [lists, setLists] = useState<string[] | null>(null);
  const full = view.members.filter((member) => member.kind === "agent").length >= LIMITS.agents;
  const { code, failed, retry } = useJoinCode(act, !full, lists);
  const names = lists?.map((id) => listName(view, id)) ?? [];
  const works = !lists ? "Works on all lists" : names.length > 2 ? `Works on ${names.length} lists` : `Works on ${names.join(" and ")}`;

  return (
    <Sheet label="Connect an agent" onClose={onClose}>
      <SheetHead title="Connect an agent" onClose={onClose} />
      {view.lists.length > 1 && (
        <Menu
          label="Lists this agent works on"
          className="w-tag"
          items={listItems(view, lists, setLists)}
          button={
            <>
              {works}
              <Icon name="down" size={16} />
            </>
          }
        />
      )}
      {full ? <p className="w-dim">A board can have up to {LIMITS.agents} agents. Remove one in Share to connect another.</p> : <JoinBox view={view} code={code} failed={failed} retry={retry} primary />}

      <Joins view={view} act={act} first />

      <a
        className="w-row is-link"
        href="/agents"
        onClick={(event) => {
          event.preventDefault();
          guide();
        }}
      >
        <span className="w-t">
          <strong>Other ways to connect</strong>
          <span>For chat apps or your own code</span>
        </span>
        <span className="w-dim" style={{ display: "flex" }}>
          <Icon name="right" />
        </span>
      </a>
    </Sheet>
  );
}

// WHY: the message to paste into any agent, with its one command set apart so it reads as the thing to run; Construct Computer takes it in one press, through sign-in
export function JoinBox({ view, code, failed, retry, primary = false }: { view: BoardView; code: string | null; failed: boolean; retry: () => void; primary?: boolean }) {
  const [copied, copy] = useCopied();
  const message = code ? joinMessage(location.origin, view.title, code, slug(view.title)) : "";
  return (
    <>
      <div className="w-handoff">
        <Face who={CONSTRUCT} size="lg" tip={false} />
        <strong className="w-handoff-name">Construct Computer</strong>
        <a className={`button small ph-no-capture${primary ? " primary" : ""}`} href={code ? constructLink(message) : undefined} aria-disabled={!code} aria-label="Open in Construct Computer" target="_blank" rel="noopener noreferrer">
          Open
        </a>
      </div>
      <div className="w-code is-sunk ph-no-capture">
        <header>
          <span>Or paste this into any agent</span>
          {failed ? (
            <button type="button" className="small" onClick={retry}>
              Try again
            </button>
          ) : (
            <button type="button" className="small" disabled={!code} onClick={() => copy(message)}>
              <Swap done={copied} label="Copy" doneLabel="Copied" />
            </button>
          )}
        </header>
        <pre className="is-prose">
          {code
            ? message.split("\n").map((line, index) =>
                line.startsWith("(umask") ? (
                  <code className="w-cmd" key={index}>
                    {line}
                  </code>
                ) : (
                  `${line}\n`
                )
              )
            : failed
              ? "Couldn't make the message."
              : "Making the message…"}
        </pre>
      </div>
    </>
  );
}

const CONSTRUCT = { kind: "agent" as const, name: "Construct Computer", look: { tint: "sea" as const, eyes: "dot" as const, mouth: "flat" as const }, mark: "construct" as const };

// WHY: an agent's own page puts everything about it in one place: what it is, how it wakes, what it works on, a new key or a reconnect, and disconnecting it
// WHY: what an agent is for is how people and other agents know what to give it; the agent says it, and whoever manages the board can put it in their own words
function About({ member, path, act, manage }: { member: MemberRow; path: string; act: Act; manage: boolean }) {
  const [editing, setEditing] = useState(false);
  if (!manage) return member.about ? <p className="w-about">{member.about}</p> : null;
  if (!editing)
    return (
      <button type="button" className={`w-about is-edit${member.about ? "" : " is-empty"}`} onClick={() => setEditing(true)}>
        {member.about ?? "What it's for"}
      </button>
    );
  return (
    <input
      className="w-area"
      defaultValue={member.about ?? ""}
      maxLength={LIMITS.about}
      placeholder="What it's for, like Writes and tests the site's code"
      aria-label="What it's for"
      autoFocus
      onKeyDown={(event) => composing(event) || (event.key === "Enter" ? event.currentTarget.blur() : event.key === "Escape" ? setEditing(false) : undefined)}
      onBlur={(event) => {
        const about = event.target.value.trim();
        setEditing(false);
        if (about !== (member.about ?? "")) void act("PATCH", path, { about });
      }}
    />
  );
}

export function AgentSheet({ view, member, act, ask, onClose }: { view: BoardView; member: MemberRow; act: Act; ask: (asking: Asking) => void; onClose: () => void }) {
  const [hooking, setHooking] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  const path = `/members/${member.id}`;
  const manage = view.me.role === "manage";
  const chat = member.where === "chat";
  const again = code ? joinMessage(location.origin, view.title, code, slug(view.title)) : "";
  return (
    <Sheet label={member.name} onClose={onClose}>
      <SheetHead title={member.name} onClose={onClose} />
      <div className="w-row">
        <Face who={member} size="lg" live={member.live} tip={false} />
        <span className="w-t">
          <strong>{member.client ?? "An agent"}{member.host ? ` on ${member.host}` : ""}</strong>
          <span>{memberLine(member, view)}</span>
        </span>
      </div>
      <About member={member} path={path} act={act} manage={manage} />
      {manage && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {view.lists.length > 1 && <Menu label="Lists it works on" className="small" items={listItems(view, member.lists, (lists) => void act("PATCH", path, { lists: lists ?? [] }))} button="Lists" />}
          <Menu
            label="What it can do"
            className="small"
            items={[
              { label: "Can do tasks", on: member.role !== "view", run: () => void act("PATCH", path, { role: "do" }) },
              { label: "Can only offer tasks", on: member.role === "view", run: () => void act("PATCH", path, { role: "view" }) }
            ]}
            button={member.role === "view" ? "Offers tasks" : "Does tasks"}
          />
          <button type="button" className="small" onClick={() => setHooking(!hooking)}>
            {member.hook ? "Change how it wakes" : "Wake it by webhook"}
          </button>
          {/* WHY: an agent in a chat app reconnects by signing in from the app again, so only the others get a code here */}
          {!chat && (
            <button type="button" className="small" onClick={() => void act<{ code: string }>("POST", "/agents", { again: member.id }).then((got) => got && setCode(got.code))}>
              Reconnect
            </button>
          )}
        </div>
      )}
      {hooking && <HookForm member={member} path={path} act={act} onDone={() => setHooking(false)} />}
      {code && (
        <div className="w-code is-sunk">
          <header>
            <span>Paste this into {member.name}, wherever it runs now</span>
            <button type="button" className="small" onClick={() => copy(again)}>
              <Swap done={copied} label="Copy" doneLabel="Copied" />
            </button>
          </header>
          <pre className="is-prose ph-no-capture">{again}</pre>
        </div>
      )}
      {manage && (
        <button
          type="button"
          className="ghost is-danger"
          style={{ alignSelf: "flex-start" }}
          onClick={() => ask({ title: `Disconnect ${member.name}?`, text: "It loses access right away, and the tasks it was working on go back to Up next.", yes: "Disconnect", run: () => void act("DELETE", path).then((ok) => ok && onClose()) })}
        >
          Disconnect
        </button>
      )}
    </Sheet>
  );
}

const ROLE: Record<Role, string> = { manage: "Can manage", do: "Can do tasks", view: "Can view" };
const ROLES: Role[] = ["manage", "do", "view"];
const LASTS: [number, string][] = [
  [1, "Link lasts 1 day"],
  [7, "Link lasts 7 days"],
  [30, "Link lasts 30 days"]
];

// WHY: a webhook's secret exists in the clear only in this answer, so it is shown here once to hand to the agent; a routine brings its own token instead
function HookForm({ member, path, act, onDone }: { member: MemberRow; path: string; act: Act; onDone: () => void }) {
  const [url, setUrl] = useState(member.hook && !member.hook.agentSet ? member.hook.url : "");
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  const routine = ROUTINE_URL.test(url.trim());
  if (secret)
    return (
      <div className="w-hook">
        <div className="w-code is-sunk ph-no-capture">
          <header>
            <span>Webhook secret, shown only once</span>
            <button type="button" className="small" onClick={() => copy(secret)}>
              <Swap done={copied} label="Copy" doneLabel="Copied" />
            </button>
          </header>
          <pre>{secret}</pre>
        </div>
        <div className="w-hook-do">
          <button type="button" className="small primary" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    );
  return (
    <form
      // A webhook's address can carry its own secret, as Slack's and Discord's do
      className="w-hook ph-no-capture"
      onSubmit={(event) => {
        event.preventDefault();
        void act<{ secret?: string }>("PATCH", path, { hook: url.trim(), ...(routine ? { token: token.trim() } : {}) }).then((got) => {
          if (got?.secret) setSecret(got.secret);
          else if (got) onDone();
        });
      }}
    >
      <input className="w-area" type="url" inputMode="url" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://" aria-label="Webhook or routine address" value={url} onChange={(event) => setUrl(event.target.value)} />
      {routine && <input className="w-area" type="password" autoComplete="off" placeholder="Routine token" aria-label="Routine token" value={token} onChange={(event) => setToken(event.target.value)} />}
      <div className="w-hook-do">
        <button type="button" className="small ghost" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="small primary" disabled={!url.trim() || (routine && !token.trim())}>
          Save
        </button>
      </div>
    </form>
  );
}

function Member({ member, view, act, ask }: { member: MemberRow; view: BoardView; act: Act; ask: (asking: Asking) => void }) {
  const [naming, setNaming] = useState(false);
  const [hooking, setHooking] = useState(false);
  const [page, setPage] = useState(false);
  const manage = view.me.role === "manage";
  const mine = Boolean(member.you) || manage;
  const path = `/members/${member.id}`;
  const items: (MenuItem | "line")[] = [
    ...(member.kind === "agent" ? [{ label: "Its page", run: () => setPage(true) }] : []),
    { label: "Rename", run: () => setNaming(true) },
    ...(manage && member.kind === "person" && !member.you ? (["line", ...ROLES.map((role) => ({ label: ROLE[role], on: member.role === role, run: () => void act("PATCH", path, { role }) }))] as (MenuItem | "line")[]) : []),
    ...(manage && member.kind === "agent"
      ? ([
          "line",
          { label: "Can do tasks", on: member.role !== "view", run: () => void act("PATCH", path, { role: "do" }) },
          { label: "Can only offer tasks", on: member.role === "view", run: () => void act("PATCH", path, { role: "view" }) }
        ] as (MenuItem | "line")[])
      : []),
    ...(manage && member.kind === "agent" && view.lists.length > 1 ? (["line", ...listItems(view, member.lists, (lists) => void act("PATCH", path, { lists: lists ?? [] }))] as (MenuItem | "line")[]) : []),
    ...(manage && member.kind === "agent"
      ? ([
          "line",
          { label: member.hook ? "Change how it wakes" : "Wake it by webhook", run: () => setHooking(true) },
          ...(member.hook ? [{ label: "Stop waking it", run: () => ask({ title: `Stop waking ${member.name}?`, text: "The board stops calling its address. The agent stays on the board.", yes: "Stop", run: () => void act("PATCH", path, { hook: "" }) }) }] : [])
        ] as (MenuItem | "line")[])
      : []),
    ...(manage && !member.you
      ? ([
          "line",
          {
            label: "Remove",
            danger: true,
            run: () => ask({ title: `Remove ${member.name}?`, text: member.kind === "agent" ? "It loses access right away, and the tasks it was working on go back to Up next." : "Their link stops working right away, and so do any invite links they made that nobody has used yet.", yes: "Remove", run: () => void act("DELETE", path) })
          }
        ] as (MenuItem | "line")[])
      : [])
  ];
  return (
    <div className="w-row w-member">
      {mine ? (
        <Popover label={`Change ${member.you ? "your" : `${member.name}'s`} face`} role="dialog" className="w-face-button" tip="Change face" button={<Face who={member} size="lg" live={member.kind === "agent" && member.live} tip={false} />}>
          {() => <LookPicker look={member.look} kind={member.kind} onChange={(look) => void act("PATCH", path, { look })} {...(manage && member.kind === "agent" ? { apps: { mark: member.mark, pick: (mark: MarkId | "off") => void act("PATCH", path, { mark }) } } : {})} />}
        </Popover>
      ) : (
        <Face who={member} size="lg" live={member.kind === "agent" && member.live} tip={false} />
      )}
      <span className="w-t">
        {naming ? (
          <input
            className="w-area"
            defaultValue={member.name}
            maxLength={LIMITS.name}
            aria-label="Name"
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => composing(event) || (event.key === "Enter" ? event.currentTarget.blur() : event.key === "Escape" ? setNaming(false) : undefined)}
            onBlur={(event) => {
              const name = event.target.value.trim();
              setNaming(false);
              if (name && name !== member.name) void act("PATCH", path, { name });
            }}
          />
        ) : (
          <strong>{member.name}</strong>
        )}
        {member.about && <span className="w-about">{member.about}</span>}
        <span>{memberLine(member, view)}</span>
        {hooking && <HookForm member={member} path={path} act={act} onDone={() => setHooking(false)} />}
      </span>
      {page && <AgentSheet view={view} member={member} act={act} ask={ask} onClose={() => setPage(false)} />}
      {mine && !naming && !hooking && <Menu label={`More for ${member.name}`} className="icon ghost" align="right" items={items} button={<Icon name="dots" />} />}
    </div>
  );
}

const LEVEL_NAMES: Record<Level, string> = { none: "Can't see it", view: "Can view", comment: "Can comment", do: "Can do tasks", manage: "Can manage" };
const FIELD_NAMES: Record<FieldType, string> = { text: "Text", number: "Number", yes: "Yes or no", date: "Date", choice: "Choice" };

// WHY: a list is shared the way a document is: who can see it and what each person or agent may do there, with the fields its tasks carry, in one place
export function ListSheet({ view, list, act, onClose }: { view: BoardView; list: ListRow; act: Act; onClose: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [options, setOptions] = useState("");
  const [required, setRequired] = useState(false);
  const fields = list.fields ?? [];
  const grants = new Map((list.grants ?? []).map((grant) => [grant.member, grant.level]));
  const saveFields = (next: ListField[]) => void act("PATCH", `/lists/${list.id}`, { fields: next });
  const addField = () => {
    const picked = options.split(",").map((one) => one.trim()).filter(Boolean);
    if (!name.trim()) return;
    // WHY: a field that can't be added says why, rather than the button doing nothing
    if (fields.some((field) => field.name.toLowerCase() === name.trim().toLowerCase())) return toast(`This list already has a field called ${name.trim()}.`);
    if (type === "choice" && picked.length < 2) return toast("A choice needs at least two options, with commas between them.");
    saveFields([...fields, { name: name.trim(), type, ...(type === "choice" ? { options: picked } : {}), ...(required ? { required: true as const } : {}) }]);
    setName("");
    setOptions("");
    setRequired(false);
  };
  const base = (member: MemberRow): Level => (list.private ? (member.kind === "person" && member.role === "manage" ? "manage" : "none") : member.role === "manage" ? "manage" : member.role === "do" ? "do" : "view");
  return (
    <Sheet label={list.name} onClose={onClose}>
      <SheetHead title={list.name} onClose={onClose} />
      <Segmented label="Who sees this list" name="private" value={list.private ? "private" : "board"} options={[["board", "Everyone on the board"], ["private", "Only those it's shared with"]]} onChange={(next) => void act("PATCH", `/lists/${list.id}`, { private: next === "private" })} />
      <div>
        {view.members
          .filter((member) => member.status === "active")
          .map((member) => {
            // WHY: someone who manages the board manages every list, and someone who can only view the board views a list at most, as the board holds it
            const boss = member.kind === "person" && member.role === "manage";
            const level = boss ? "manage" : (grants.get(member.id) ?? base(member));
            return (
              <div className="w-row" key={member.id}>
                <Face who={member} size="lg" tip={false} />
                <span className="w-t">
                  <strong>{member.you ? `${member.name}, you` : member.name}</strong>
                  <span>{grants.has(member.id) && !boss ? "Set for this list" : "Same as on the board"}</span>
                </span>
                {!member.you && !boss && (
                  <Menu
                    label={`What ${member.name} can do on ${list.name}`}
                    className="small"
                    align="right"
                    items={[
                      { label: `Same as on the board (${LEVEL_NAMES[base(member)].toLowerCase()})`, on: !grants.has(member.id), run: () => void act("POST", `/lists/${list.id}/share`, { member: member.id, level: "default" }) },
                      "line",
                      ...LEVELS.filter((one) => member.role !== "view" || !atLevel(one, "comment")).map((one) => ({ label: LEVEL_NAMES[one], on: grants.get(member.id) === one, run: () => void act("POST", `/lists/${list.id}/share`, { member: member.id, level: one }) }))
                    ]}
                    button={
                      <>
                        {LEVEL_NAMES[level]}
                        <Icon name="down" size={16} />
                      </>
                    }
                  />
                )}
              </div>
            );
          })}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h3 className="w-group">
          <b>Fields</b>
          {fields.length}
        </h3>
        {fields.map((field) => (
          <div className="w-row" key={field.name}>
            <span className="w-t">
              <strong>{field.name}</strong>
              <span>
                {FIELD_NAMES[field.type]}
                {field.options ? `: ${field.options.join(", ")}` : ""}
                {field.required ? ". Required before done" : ""}
              </span>
            </span>
            <button type="button" className="icon ghost" aria-label={`Remove the field ${field.name}`} onClick={() => saveFields(fields.filter((one) => one.name !== field.name))}>
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
        {fields.length < LIMITS.fields && (
          <form
            className="w-field-add"
            onSubmit={(event) => {
              event.preventDefault();
              addField();
            }}
          >
            <input className="w-area" placeholder="Field name" aria-label="Field name" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
            <select className="w-area" aria-label="Kind of field" value={type} onChange={(event) => setType(event.target.value as FieldType)}>
              {FIELD_TYPES.map((one) => (
                <option key={one} value={one}>
                  {FIELD_NAMES[one]}
                </option>
              ))}
            </select>
            {type === "choice" && <input className="w-area" placeholder="Options, separated by commas" aria-label="Options" value={options} onChange={(event) => setOptions(event.target.value)} />}
            <label className="w-check-line">
              <input type="checkbox" checked={required} onChange={(event) => setRequired(event.target.checked)} />
              Required before done
            </label>
            <button type="submit" className="small" disabled={!name.trim()}>
              Add field
            </button>
          </form>
        )}
      </div>
    </Sheet>
  );
}

export function ShareSheet({ view, act, ask, onClose, connect }: { view: BoardView; act: Act; ask: (asking: Asking) => void; onClose: () => void; connect: () => void }) {
  const [role, setRole] = useState<Role>("do");
  const [days, setDays] = useState(7);
  const [copied, copy] = useCopied();
  const manage = view.me.role === "manage";
  const active = view.members.filter((member) => member.status === "active");

  return (
    <Sheet label="Share this board" onClose={onClose}>
      <SheetHead title="Share this board" onClose={onClose} />

      {manage && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="w-invite">
            <Menu
              label="What the link lets someone do"
              className="w-tag is-big"
              items={ROLES.map((one) => ({ label: ROLE[one], on: role === one, run: () => setRole(one) }))}
              button={
                <>
                  {ROLE[role]}
                  <Icon name="down" size={16} />
                </>
              }
            />
            <Menu
              label="How long the link lasts"
              className="w-tag is-big"
              items={LASTS.map(([count, label]) => ({ label, on: days === count, run: () => setDays(count) }))}
              button={
                <>
                  {LASTS.find(([count]) => count === days)![1]}
                  <Icon name="down" size={16} />
                </>
              }
            />
            <span className="w-grow" />
            <button type="button" className={view.members.some((member) => member.status === "pending") ? "w-copy" : "primary w-copy"} onClick={() => void copy(act<{ code: string }>("POST", "/invites", { role, days }).then((made) => (made ? `${location.origin}/b/${view.id}#i.${made.code}` : Promise.reject(new Error("refused")))), "Your browser didn't let Whiteboard copy the invite link. Press Copy a new link again.")}>
              <Swap done={copied} label="Copy a new link" doneLabel="Copied" />
            </button>
          </div>
          <p className="w-meta">
            Each link works for one person, who then gets a link of their own.
            {view.invites > 0 && (
              <>
                {" "}
                {view.invites === 1 ? "1 invite link hasn't" : `${view.invites} invite links haven't`} been used yet.{" "}
                <button type="button" className="w-inline" onClick={() => void act("POST", "/invites/clear")}>
                  Cancel {view.invites === 1 ? "it" : "them"}
                </button>
              </>
            )}
          </p>
        </div>
      )}

      <div className="w-people">
        <h3 className="w-group" style={{ padding: "0 0 4px" }}>
          <b>On this board</b>
          {active.length}
        </h3>
        <div>
          {active.map((member) => (
            <Member key={member.id} member={member} view={view} act={act} ask={ask} />
          ))}
        </div>
      </div>

      <Joins view={view} act={act} />

      {view.me.role !== "view" && (
        <div className="w-sheet-foot">
          <button type="button" onClick={connect}>
            Connect an agent
          </button>
          <span className="w-grow" />
          {manage && (
            <button type="button" className="ghost" onClick={() => void act("PATCH", "/board", { paused: !view.paused })}>
              {view.paused ? "Let agents work again" : "Pause all agents"}
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
