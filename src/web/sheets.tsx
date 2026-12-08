import { useEffect, useState } from "react";
import { LIMITS, type BoardView, type MemberRow, type Role, type Where } from "../shared/contract.ts";
import { joinMessage } from "../shared/guide.ts";
import { Face, Icon, Menu, Segmented, Sheet, SheetHead, useCopied } from "./ui.tsx";
import type { Act } from "./use-board.ts";
import { listName, memberLine, slug, when } from "./words.ts";

const PLACE: Record<Where, string> = { terminal: "An agent in a terminal", chat: "An agent in a chat app", server: "An agent on a server" };

export function Joins({ view, act }: { view: BoardView; act: Act }) {
  const pending = view.members.filter((member) => member.status === "pending");
  if (!pending.length || view.me.role === "view") return null;
  return (
    <>
      {pending.map((member) => (
        <div className="w-task" key={member.id} style={{ padding: "12px 16px", background: "var(--warn-soft)" }}>
          <span className="w-ring is-need" role="img" aria-label="Needs you" />
          <div className="w-t is-wrap">
            <strong>{PLACE[member.where ?? "terminal"]} wants to join</strong>
            <span>
              {member.name === "Agent" ? "Asked" : `Calls itself ${member.name}. Asked`}
              {member.askedAt ? ` at ${when(member.askedAt)}` : ""}
              {member.host ? ` from ${member.host}` : ""}. It will work on {member.lists ? member.lists.map((id) => listName(view, id)).join(", ") : "all lists"}
            </span>
          </div>
          <button type="button" className="small" onClick={() => void act("POST", `/joins/${member.id}`, { allow: false })}>
            Refuse
          </button>
          <button type="button" className="small primary" onClick={() => void act("POST", `/joins/${member.id}`, { allow: true })}>
            Allow
          </button>
        </div>
      ))}
    </>
  );
}

function ListsMenu({ view, lists, onChange, short = false }: { view: BoardView; lists: string[] | null; onChange: (lists: string[] | null) => void; short?: boolean }) {
  if (view.lists.length < 2) return null;
  const label = short ? "Lists" : !lists ? "Works on all lists" : lists.length ? `Works on ${lists.map((id) => listName(view, id)).join(", ")}` : "Works on no list";
  const toggle = (id: string) => {
    const next = lists?.includes(id) ? lists.filter((one) => one !== id) : [...(lists ?? []), id];
    onChange(next.length && next.length < view.lists.length ? next : null);
  };
  return (
    <Menu
      label="Lists this agent works on"
      className={short ? "small ghost" : "w-tag"}
      align="right"
      items={[{ label: "All lists", on: !lists, run: () => onChange(null) }, "line", ...view.lists.map((list) => ({ label: list.name, on: Boolean(lists?.includes(list.id)), run: () => toggle(list.id) }))]}
      button={
        <>
          {label}
          <Icon name="down" size={16} />
        </>
      }
    />
  );
}

export function ConnectSheet({ view, act, onClose, guide }: { view: BoardView; act: Act; onClose: () => void; guide: () => void }) {
  const [where, setWhere] = useState<"terminal" | "chat">("terminal");
  const [lists, setLists] = useState<string[] | null>(null);
  const [made, setMade] = useState<{ scope: string; code: string } | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  const scope = lists?.join(",") ?? "";
  const code = made?.scope === scope ? made.code : null;

  useEffect(() => {
    if (where !== "terminal") return;
    let live = true;
    void act<{ code: string }>("POST", "/agents", { where: "terminal", ...(scope ? { lists: scope.split(",") } : {}) }).then((got) => live && got && setMade({ scope, code: got.code }));
    return () => {
      live = false;
    };
  }, [where, scope, act]);

  const message = code ? joinMessage(location.origin, view.title, code, slug(view.title)) : "";

  return (
    <Sheet label="Connect an agent" onClose={onClose}>
      <SheetHead title="Connect an agent" onClose={onClose} />
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <Segmented label="Where your agent runs" name="where" value={where} options={[["terminal", "In a terminal"], ["chat", "In Claude or ChatGPT"]]} onChange={setWhere} />
        <span className="w-grow" />
        <ListsMenu view={view} lists={lists} onChange={setLists} />
      </div>

      {where === "terminal" ? (
        <div className="w-code is-sunk">
          <header>
            <span>Paste this into any agent that can run commands</span>
            <button type="button" className="small" disabled={!code} onClick={() => copy(message)}>
              {copied ? "Copied" : "Copy"}
            </button>
          </header>
          <pre className="is-prose">{code ? message : "Making a code…"}</pre>
        </div>
      ) : address ? (
        <>
          <div className="w-code is-sunk">
            <header>
              <span>Add this as a connector or MCP server address, with no sign-in</span>
              <button type="button" className="small" onClick={() => copy(address)}>
                {copied ? "Copied" : "Copy"}
              </button>
            </header>
            <pre className="is-prose">{address}</pre>
          </div>
          <p className="w-meta">This address is the agent's key and is shown once. Anyone who has it can work as this agent. Take it back any time by removing the agent in Share.</p>
        </>
      ) : (
        <form
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
          onSubmit={(event) => {
            event.preventDefault();
            void act<{ key: string }>("POST", "/agents", { where: "chat", name: name.trim() || "Agent", ...(lists ? { lists } : {}) }).then((got) => got && setAddress(`${location.origin}/mcp?key=${got.key}`));
          }}
        >
          <p className="w-dim">Chat apps take a connector address and nothing else, so the address carries the key. You're adding the agent yourself, so it's allowed straight away.</p>
          <label className="w-field">
            <input className="w-bare" value={name} maxLength={LIMITS.name} placeholder="What to call it, like Reviewer" aria-label="Agent name" onChange={(event) => setName(event.target.value)} />
            <button type="submit" className="small primary">
              Make an address
            </button>
          </label>
        </form>
      )}

      <Joins view={view} act={act} />

      <a
        className="w-row"
        href="/agents"
        style={{ padding: "16px 0 0", borderTop: "1px solid var(--line)" }}
        onClick={(event) => {
          event.preventDefault();
          guide();
        }}
      >
        <span className="w-t">
          <strong>Other ways to connect</strong>
          <span>A key for your own code, plain HTTP, or the board as Markdown</span>
        </span>
        <span className="w-dim" style={{ display: "flex" }}>
          <Icon name="right" />
        </span>
      </a>
    </Sheet>
  );
}

const ROLE: Record<Role, string> = { manage: "Can manage", do: "Can do tasks", view: "Can view" };
const LASTS: [number, string][] = [
  [1, "Link lasts 1 day"],
  [7, "Link lasts 7 days"],
  [30, "Link lasts 30 days"]
];

function Member({ member, view, act }: { member: MemberRow; view: BoardView; act: Act }) {
  const [naming, setNaming] = useState(false);
  const manage = view.me.role === "manage";
  const mine = Boolean(member.you) || manage;
  return (
    <div className="w-row">
      <Face who={member} size="lg" live={member.kind === "agent" && member.live} />
      <span className="w-t">
        {naming ? (
          <input
            className="w-area"
            defaultValue={member.name}
            maxLength={LIMITS.name}
            aria-label="Name"
            autoFocus
            onKeyDown={(event) => (event.key === "Enter" ? event.currentTarget.blur() : event.key === "Escape" ? setNaming(false) : undefined)}
            onBlur={(event) => {
              const name = event.target.value.trim();
              setNaming(false);
              if (name && name !== member.name) void act("PATCH", `/members/${member.id}`, { name });
            }}
          />
        ) : mine ? (
          <button type="button" className="w-edit" title="Rename" onClick={() => setNaming(true)}>
            <strong>{member.name}</strong>
          </button>
        ) : (
          <strong>{member.name}</strong>
        )}
        <span>{memberLine(member, view)}</span>
      </span>
      {manage && member.kind === "agent" && <ListsMenu view={view} lists={member.lists} onChange={(lists) => void act("PATCH", `/members/${member.id}`, { lists: lists ?? [] })} short />}
      {manage && !member.you && (
        <button type="button" className="small ghost" onClick={() => confirm(`Remove ${member.name}? ${member.kind === "agent" ? "Its key stops working and what it holds goes back to Up next." : "Their link stops working."}`) && void act("DELETE", `/members/${member.id}`)}>
          Remove
        </button>
      )}
    </div>
  );
}

export function ShareSheet({ view, act, onClose, connect }: { view: BoardView; act: Act; onClose: () => void; connect: () => void }) {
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
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Menu
              label="What the link lets someone do"
              className="w-tag is-big"
              items={(["manage", "do", "view"] as Role[]).map((one) => ({ label: ROLE[one], on: role === one, run: () => setRole(one) }))}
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
            <button type="button" className="primary" onClick={() => void act<{ code: string }>("POST", "/invites", { role, days }).then((made) => made && copy(`${location.origin}/b/${view.id}#i.${made.code}`))}>
              {copied ? "Copied" : "Copy a new link"}
            </button>
          </div>
          <p className="w-meta">
            Each link works for one person, who then gets a link of their own.
            {view.invites > 0 && (
              <>
                {" "}
                {view.invites === 1 ? "1 link hasn't" : `${view.invites} links haven't`} been used yet.{" "}
                <button type="button" className="w-inline" onClick={() => void act("POST", "/invites/clear")}>
                  Take {view.invites === 1 ? "it" : "them"} back
                </button>
              </>
            )}
          </p>
        </div>
      )}

      <div>
        <h3 className="w-group" style={{ padding: "0 0 4px" }}>
          <b>On this board</b>
          {active.length}
        </h3>
        {active.map((member) => (
          <Member key={member.id} member={member} view={view} act={act} />
        ))}
      </div>

      <Joins view={view} act={act} />

      {view.me.role !== "view" && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, paddingTop: 24, borderTop: "1px solid var(--line)" }}>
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
