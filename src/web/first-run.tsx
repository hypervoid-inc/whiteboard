import { useState, type ReactNode } from "react";
import { LIMITS, type BoardView, type MemberRow } from "../shared/contract.ts";
import { myName } from "./api.ts";
import { JoinBox, Joins, useJoinCode } from "./sheets.tsx";
import { Face, Icon, LookPicker, Popover, Swap, composing, useCopied } from "./ui.tsx";
import type { Act } from "./use-board.ts";

export type Stage = "name" | "agent" | "task";
const STAGES: Stage[] = ["name", "agent", "task"];
const key = (board: string) => `wb:setup:${board}`;

// WHY: setup belongs to the device that made the board, so it is kept here and survives a reload; a board an agent made never shows it
export const setupStage = (board: string): Stage | null => {
  try {
    const value = localStorage.getItem(key(board));
    return STAGES.includes(value as Stage) ? (value as Stage) : null;
  } catch {
    return null;
  }
};

export const keepStage = (board: string, stage: Stage | null) => {
  try {
    if (stage) localStorage.setItem(key(board), stage);
    else localStorage.removeItem(key(board));
  } catch {
    return;
  }
};

const IDEAS = ["Review my open pull requests", "Find what broke in last night's build", "Summarise this week's customer notes"];

interface Props {
  view: BoardView;
  act: Act;
  stage: Stage;
  onStage: (stage: Stage | null) => void;
  link: string;
  onCopied: () => void;
  onPhone: () => void;
  onMore: () => void;
}

function Step({ number, title, state, summary, onChange, children }: { number: number; title: string; state: "open" | "done" | "later"; summary?: string; onChange?: () => void; children?: ReactNode }) {
  return (
    <section className={`w-step is-${state}`} aria-current={state === "open" ? "step" : undefined}>
      <header>
        <span className="w-num" aria-hidden="true">
          {state === "done" ? <Icon name="check" size={14} /> : number}
        </span>
        <span className="w-t">
          <strong>{title}</strong>
          {state === "done" && summary && <span>{summary}</span>}
        </span>
        {state === "done" && onChange && (
          <button type="button" className="ghost small" onClick={onChange}>
            Change
          </button>
        )}
      </header>
      {state === "open" && <div className="w-step-body">{children}</div>}
    </section>
  );
}

// WHY: a board made by hand is set up in the order work happens: name it and keep its link, bring in the agent that will do the work, then give that agent its first task; each step folds once done, and only the open one has a filled button
export function Setup({ view, act, stage, onStage, link, onCopied, onPhone, onMore }: Props) {
  const at = STAGES.indexOf(stage);
  const stateOf = (step: Stage) => (step === stage ? "open" : STAGES.indexOf(step) < at ? "done" : "later");
  const agents = view.members.filter((member) => member.kind === "agent" && member.status === "active");
  const title = view.title === "Untitled board" ? "" : view.title;
  return (
    <div className="w-setup">
      <Step number={1} title="Name your board" state={stateOf("name")} summary={[title || "Untitled board", view.me.name === "Owner" ? "" : `you're ${view.me.name}`].filter(Boolean).join(", ")} onChange={() => onStage("name")}>
        <NameStep view={view} act={act} link={link} onCopied={onCopied} onPhone={onPhone} onNext={() => onStage("agent")} />
      </Step>
      <Step number={2} title="Connect an agent" state={stateOf("agent")} summary={agents.length ? `${names(agents)} ${agents.length === 1 ? "is" : "are"} in` : "None yet"} onChange={() => onStage("agent")}>
        <AgentStep view={view} act={act} agents={agents} onMore={onMore} onNext={() => onStage("task")} />
      </Step>
      <Step number={3} title={agents.length === 1 ? `Give ${agents[0]!.name} a first task` : "Add a first task"} state={stateOf("task")}>
        <TaskStep act={act} agent={agents.at(-1)} onDone={() => onStage(null)} />
      </Step>
      {stage !== "task" && (
        <button type="button" className="ghost small w-setup-skip" onClick={() => onStage(null)}>
          Skip setup
        </button>
      )}
    </div>
  );
}

const names = (members: MemberRow[]) => (members.length > 2 ? `${members[0]!.name} and ${members.length - 1} more` : members.map((member) => member.name).join(" and "));

function NameStep({ view, act, link, onCopied, onPhone, onNext }: { view: BoardView; act: Act; link: string; onCopied: () => void; onPhone: () => void; onNext: () => void }) {
  // WHY: the fields show the board's own name and yours until they're edited, so a rename from the header shows here too
  const [board, setBoard] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  const boardValue = board ?? (view.title === "Untitled board" ? "" : view.title);
  const meValue = me ?? (view.me.name === "Owner" ? myName.get() : view.me.name);
  const save = () => {
    const title = boardValue.trim();
    const name = meValue.trim();
    if (title && title !== view.title) void act("PATCH", "/board", { title });
    if (name && name !== view.me.name) {
      myName.set(name);
      void act("PATCH", "/members/me", { name });
    }
    setBoard(null);
    setMe(null);
    onNext();
  };
  return (
    <form
      className="w-step-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <label className="w-field w-big">
        <input className="w-bare" value={boardValue} maxLength={LIMITS.boardTitle} placeholder="Board name" aria-label="Board name" enterKeyHint="next" autoFocus onChange={(event) => setBoard(event.target.value)} onKeyDown={(event) => event.key === "Enter" && !composing(event) && (event.preventDefault(), event.currentTarget.form?.querySelector<HTMLInputElement>("input[aria-label='Your name']")?.focus())} />
      </label>
      <div className="w-step-row">
        <Popover label="Change your face" role="dialog" className="w-face-button" tip="Change your face" button={<Face who={view.me} size="lg" tip={false} />}>
          {() => <LookPicker look={view.me.look} kind="person" onChange={(look) => void act("PATCH", "/members/me", { look })} />}
        </Popover>
        <label className="w-field w-grow">
          <input className="w-bare" value={meValue} maxLength={LIMITS.name} placeholder="Your name" aria-label="Your name" autoComplete="name" autoCapitalize="words" enterKeyHint="done" onChange={(event) => setMe(event.target.value)} />
        </label>
      </div>
      <div className="w-field w-link">
        <Icon name="lock" size={16} />
        <span className="w-mono w-clip">
          {location.host}/b/{view.id}#{"•".repeat(12)}
        </span>
        <button type="button" className="icon ghost" aria-label="Open on your phone" data-tip="Open on your phone" onClick={onPhone}>
          <Icon name="phone" />
        </button>
        <button type="button" className="small" onClick={() => void copy(link, "Your browser didn't copy your link, so it isn't saved yet. Try again.").then((done) => done && onCopied())}>
          <Swap done={copied} label="Copy your link" doneLabel="Copied" />
        </button>
      </div>
      <div className="w-step-do">
        <button type="submit" className="primary">
          Continue
        </button>
      </div>
    </form>
  );
}

function AgentStep({ view, act, agents, onMore, onNext }: { view: BoardView; act: Act; agents: MemberRow[]; onMore: () => void; onNext: () => void }) {
  const [another, setAnother] = useState(false);
  const pending = view.members.some((member) => member.status === "pending");
  const ready = agents.length > 0;
  // WHY: once an agent is asking or in, the message steps aside so Allow and Continue are what's left
  const inviting = (!pending && !ready) || another;
  const { code, failed, retry } = useJoinCode(act, inviting);
  return (
    <div className="w-step-form">
      {inviting && <JoinBox view={view} code={code} failed={failed} retry={retry} primary={!ready && !pending} />}
      <Joins view={view} act={act} />
      {ready ? (
        agents.map((agent) => (
          <div className="w-task w-join" key={agent.id}>
            <Face who={agent} live={agent.live} tip={false} />
            <span className="w-t">
              <strong>{agent.name} is in</strong>
            </span>
          </div>
        ))
      ) : (
        !pending && <p className="w-meta w-waiting">Waiting for your agent to join</p>
      )}
      <div className="w-step-do">
        {inviting ? (
          <button type="button" className="ghost small" onClick={onMore}>
            Other ways to connect
          </button>
        ) : (
          <button type="button" className="ghost small" onClick={() => setAnother(true)}>
            Connect another agent
          </button>
        )}
        <span className="w-grow" />
        {ready ? (
          <button type="button" className="primary" onClick={onNext}>
            Continue
          </button>
        ) : (
          <button type="button" className="ghost" onClick={onNext}>
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}

function TaskStep({ act, agent, onDone }: { act: Act; agent: MemberRow | undefined; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [forAgent, setForAgent] = useState(true);
  const [busy, setBusy] = useState(false);
  const who = forAgent ? agent : undefined;
  const add = async () => {
    const text = title.trim();
    if (!text || busy) return;
    setBusy(true);
    const made = await act("POST", "/tasks", { title: text.slice(0, LIMITS.title), ...(who ? { for: who.id } : {}) });
    setBusy(false);
    if (made) onDone();
  };
  return (
    <form
      className="w-step-form"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <div className="w-field w-big">
        <input className="w-bare" value={title} maxLength={LIMITS.title} placeholder={who ? `What should ${who.name} do first?` : "What needs doing?"} aria-label="First task" enterKeyHint="done" autoFocus onChange={(event) => setTitle(event.target.value)} />
        {agent && (
          <button type="button" className="small ghost w-for" aria-label={forAgent ? `For ${agent.name}. Press to make it for anyone` : `For anyone. Press to give it to ${agent.name}`} onClick={() => setForAgent(!forAgent)}>
            {forAgent ? <Face who={agent} size="sm" tip={false} /> : null}
            {forAgent ? agent.name : "Anyone"}
          </button>
        )}
      </div>
      <div className="w-step-row is-wrap">
        {IDEAS.filter((idea) => idea !== title).map((idea) => (
          <button type="button" className="w-tag" key={idea} onClick={() => setTitle(idea)}>
            {idea}
          </button>
        ))}
      </div>
      <div className="w-step-do">
        <button type="button" className="ghost small" onClick={onDone}>
          I'll add tasks later
        </button>
        <span className="w-grow" />
        <button type="submit" className="primary" disabled={!title.trim() || busy}>
          Add task
        </button>
      </div>
    </form>
  );
}
