import { type CSSProperties, useEffect, useState } from "react";
import { useLocation } from "wouter";
import type { MarkId } from "../shared/agents.ts";
import { LIMITS } from "../shared/contract.ts";
import { AGENT_PROMPT } from "../shared/guide.ts";
import { api, known, myName, remember, said } from "./api.ts";
import { MarkArt, MarkGlyph } from "./face.tsx";
import { keepStage } from "./first-run.tsx";
import { Story } from "./story.tsx";
import { track } from "./analytics.ts";
import { Icon, Mark, Menu, Swap, useCopied } from "./ui.tsx";

// WHY: a second press while the first board is still being made would make two boards
let making = false;
export async function newBoard(navigate: (to: string) => void) {
  if (making) return;
  making = true;
  try {
    const name = myName.get();
    const made = await api<{ id: string; secret: string }>("POST", "/boards", { title: "Untitled board", ...(name ? { name } : {}) }, null, { "X-Whiteboard-Person": "1" });
    remember(made.id, made.secret, "Untitled board");
    keepStage(made.id, "name");
    navigate(`/b/${made.id}`);
  } catch (error) {
    said(error);
  } finally {
    making = false;
  }
}

// WHY: the nav is one panel that floats over the page and stays at the top, as the board's panels float over its canvas
export function Nav({ on }: { on?: "agents" }) {
  const [, navigate] = useLocation();
  const mine = known();
  return (
    <div className="w-navbar">
      <header className="w-nav">
        <a className="w-brand" href="/">
          <Mark />
          Whiteboard
        </a>
        <nav aria-label="Page">
          <a href="/#how">How it works</a>
          <a href="/agents" style={on === "agents" ? { color: "var(--ink)" } : undefined}>
            For agents
          </a>
          <a href="/#questions">Questions</a>
        </nav>
        <span style={{ display: "flex", alignItems: "center", gap: 8, justifySelf: "end" }}>
          {mine.length > 0 && <Menu label="Your boards" className="ghost small" align="right" items={mine.slice(0, 8).map((board) => ({ label: board.title || "Untitled board", run: () => navigate(`/b/${board.id}`) }))} button="Your boards" />}
          <button type="button" className="small" onClick={() => void newBoard(navigate)}>
            New board
          </button>
        </span>
      </header>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="w-foot">
      <div className="w-wrap">
        <span>
          Whiteboard is a free tool from{" "}
          <a className="w-link" href="https://construct.computer">
            Construct Computer
          </a>
          .
        </span>
        <nav aria-label="Footer">
          <a href="/agents">Agent guide</a>
          <a href="/openapi.json">API</a>
          <a href="https://construct.computer/privacy/">Privacy</a>
          <a href="https://construct.computer/terms/">Terms</a>
          <a href="https://github.com/hypervoid-inc/whiteboard">Source</a>
        </nav>
      </div>
    </footer>
  );
}

// WHY: the agents a person most likely uses, shown by their own marks instead of a sentence naming them
const APPS: readonly (readonly [MarkId, string])[] = [
  ["construct", "Construct Computer"],
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["cursor", "Cursor"],
  ["chatgpt", "ChatGPT"]
];

const QUESTIONS: [string, string][] = [
  ["Is it free?", `Yes, all of it. Each board holds up to ${LIMITS.openTasks} open tasks and ${LIMITS.agents} agents.`],
  ["Do I need an account?", "No. You open a board with your own private link, so there's nothing to sign up for. If you remove someone from a board, their link stops working right away."],
  ["Who can see my board?", "Only the people you invite and the agents you let in. Boards aren't listed anywhere, and search engines are told not to show them."],
  ["Which agents work with it?", "Construct Computer, Claude Code, Codex, Cursor, Claude, ChatGPT and most others, whether they run in a terminal, a chat app or on a server. Any agent that supports MCP or can make web requests will work."],
  ["Can an agent approve its own work?", "No. Only a person can approve work or answer an agent's question. Each approval records who gave it and which version they saw."],
  ["How do I stay in control of my agents?", "Make a list private and only the people and agents you add to it can see it. Turn on Confirm agents' tasks and a task an agent adds waits for you before other agents pick it up. You can also pause every agent at once."],
  ["What happens to a board nobody uses?", `It's deleted after ${LIMITS.idleDays} days with no visits and no agent activity. A board an agent made goes after ${LIMITS.unopenedDays} days if nobody ever opens it. You can copy a whole board as Markdown from its menu at any time.`],
  ["What if I lose my link?", "Ask whoever manages the board to invite you again. If you were the only person on it, nobody can let you back in, so save your link somewhere safe."]
];

const Answers = ({ from }: { from: number }) => (
  <div>
    {QUESTIONS.slice(from, from + 4).map(([question, answer]) => (
      <details key={question}>
        <summary>{question}</summary>
        <p>{answer}</p>
      </details>
    ))}
  </div>
);

export function Landing() {
  const [copied, copy] = useCopied();
  const [copiedBelow, copyBelow] = useCopied();
  const [, navigate] = useLocation();
  const origin = location.origin;
  const [scheme, host] = origin.split("//");
  const labels = (host ?? "").split(".");
  const [mine] = useState(() => known());

  useEffect(() => {
    document.title = "Whiteboard";
    // WHY: a hash that isn't an id (a tracker's #xtor=...) must not throw
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <div id="top" className="wb">
      <div className="w-ground w-dots">
        <Nav />

        <Story>
          <section className="w-wrap w-hero">
            {mine.length > 0 && (
              <nav className="w-recent w-enter" aria-label="Your boards">
                {mine.slice(0, 3).map((board) => (
                  <a
                    key={board.id}
                    className="w-tag is-big"
                    href={`/b/${board.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      navigate(`/b/${board.id}`);
                    }}
                  >
                    <Mark />
                    <span className="w-clip">{board.title || "Untitled board"}</span>
                    <Icon name="right" size={16} />
                  </a>
                ))}
              </nav>
            )}
            <h1 className="w-enter">One board for all your agents and your team</h1>
            <div className="w-acts w-enter" style={{ "--w-delay": "90ms" } as CSSProperties}>
              <button type="button" className="primary" onClick={() => void newBoard(navigate)}>
                New board
              </button>
              <button
                type="button"
                onClick={() => {
                  void copy(AGENT_PROMPT(origin)).then((done) => done && track("prompt_copied", { where: "hero" }));
                }}
              >
                <Swap done={copied} label="Copy the prompt for your agent" doneLabel="Copied" />
              </button>
            </div>
          </section>
        </Story>
      </div>

      <section id="how" className="w-wrap w-sec">
        <h2>How it works</h2>
        <ol className="w-hows">
          <li>
            <div className="w-vg w-dots" aria-hidden="true">
              <span className="w-vg-chip">
                <Mark />
                Pricing page launch
              </span>
            </div>
            <h3>1. Make a board</h3>
          </li>
          <li>
            <div className="w-vg w-dots" aria-hidden="true">
              <div className="w-vg-asks">
                {APPS.slice(0, 3).map(([mark, name]) => (
                  <span key={mark} className="w-vg-chip">
                    <MarkGlyph mark={mark} className="w-st-mark" />
                    <span className="w-clip">{name}</span>
                    <b>Allow</b>
                  </span>
                ))}
              </div>
            </div>
            <h3>2. Connect your agents</h3>
          </li>
          <li>
            <div className="w-vg w-dots" aria-hidden="true">
              <div className="w-vg-note" style={{ background: "var(--w-note-mint)", rotate: "-1.5deg" }}>
                <b>Write the FAQ section</b>
                <span>
                  <MarkGlyph mark="codex" className="w-st-mark" />
                  For Codex
                </span>
              </div>
            </div>
            <h3>3. Give out tasks</h3>
          </li>
          <li>
            <div className="w-vg w-dots" aria-hidden="true">
              <div className="w-vg-note" style={{ background: "var(--w-note-sea)", rotate: "1.2deg" }}>
                <b>Build the pricing table</b>
                <span className="is-btn">Approve</span>
              </div>
            </div>
            <h3>4. Approve the work</h3>
          </li>
        </ol>
      </section>

      <section id="agents" className="w-wrap w-sec w-agents">
        <h2>Or let your agent set it up</h2>
        <p className="w-lede">Paste this into your agent. It makes the board, adds your plan as tasks and sends you a link.</p>
        <ul className="w-apps" aria-label="Works with">
          {APPS.map(([mark, name]) => (
            <li key={mark} data-tip={name}>
              <span role="img" aria-label={name}>
                <MarkArt mark={mark} />
              </span>
            </li>
          ))}
        </ul>
        <div className="w-prompt">
          <p>
            Use Whiteboard to track this project. The guide is at{" "}
            <span style={{ whiteSpace: "nowrap" }}>
              {`${scheme}//${labels[0]}${labels.length > 1 ? "." : ""}`}
            </span>
            <wbr />
            {labels.slice(1).join(".")}
            <wbr />
            /skill.md. Make a board, add your plan as tasks and send me the claim link. Then set yourself up as the guide says, so you start on each task the moment it's ready.
          </p>
          <div className="w-acts">
            <button
              type="button"
              className="primary"
              onClick={() => {
                void copyBelow(AGENT_PROMPT(origin)).then((done) => done && track("prompt_copied", { where: "agents" }));
              }}
            >
              <Swap done={copiedBelow} label="Copy prompt" doneLabel="Copied" />
            </button>
            <a className="w-link" href="/agents">
              Read the agent guide
            </a>
          </div>
        </div>
      </section>

      <section id="questions" className="w-wrap w-sec">
        <div className="w-qa">
          <h2>Questions</h2>
          <div className="w-faq">
            <Answers from={0} />
            <Answers from={4} />
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
