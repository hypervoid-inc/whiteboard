import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LIMITS, personToken, type Who } from "../shared/contract.ts";
import { randomLook } from "../shared/look.ts";
import { Refused, api, known, myName, once, remember } from "./api.ts";
import { Face, Mark } from "./ui.tsx";

export function Stage({ children }: { children: ReactNode }) {
  return (
    <div className="wb w-stage">
      <section className="w-sheet" style={{ maxWidth: 440 }}>
        <a className="w-brand" href="/" aria-label="Whiteboard home">
          <Mark />
          Whiteboard
        </a>
        {children}
      </section>
    </div>
  );
}

export function Notice({ title, text }: { title: string; text: string }) {
  return (
    <Stage>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h1>{title}</h1>
        <p className="w-dim">{text}</p>
      </div>
      <a className="button block" href="/">
        Go to Whiteboard
      </a>
    </Stage>
  );
}

// WHY: a link that makes someone a member only does so on a press, so a chat app or mail scanner that opens it to draw a preview can't use it up
interface Preview {
  title: string;
  by?: Who;
  members: Who[];
  everyone?: number;
  tasks: number;
  questions: number;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function Door({ kind, code, onIn }: { kind: "claim" | "invite"; code: string; onIn: (id: string) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // WHY: the code is already out of the address bar, so a network that doesn't answer must not lose it: the page stays, with Try again
  const [quiet, setQuiet] = useState(false);
  const [name, setName] = useState(myName.get());
  const [look, setLook] = useState(() => randomLook());
  const [busy, setBusy] = useState(false);

  const peek = useCallback(
    () =>
      void api<Preview>("POST", `/${kind}`, { code, peek: true })
        .then(setPreview)
        .catch((caught: unknown) => (caught instanceof Refused && caught.code !== "unavailable" ? setError(`${caught.message} ${caught.next}`) : setQuiet(true))),
    [kind, code]
  );
  useEffect(peek, [peek]);

  if (error) return <Notice title="This link can't be used" text={error} />;
  if (preview === null && quiet)
    return (
      <Stage>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1>Whiteboard didn't answer</h1>
          <p className="w-dim">Your link is still good.</p>
        </div>
        <button type="button" className="primary block" onClick={() => (setQuiet(false), peek())}>
          Try again
        </button>
      </Stage>
    );
  if (preview === null) return <div className="wb w-stage" />;

  const by = preview.by;
  const faces = (kind === "claim" && by ? [by] : preview.members).slice(0, 6);
  const beyond = kind === "claim" ? 0 : (preview.everyone ?? preview.members.length) - faces.length;
  const waiting = [preview.tasks ? plural(preview.tasks, "task", "tasks") : "", preview.questions ? plural(preview.questions, "question for you", "questions for you") : ""].filter(Boolean).join(" and ");
  const lede = kind === "claim" ? `${by?.name ?? "An agent"} made this board for you${waiting ? `. It has ${waiting}` : ""}. Open it to make it yours. After that, this link won't work for anyone else.` : `${by?.name ?? "Someone"} invited you. When you join, you get your own link to this board.`;

  return (
    <Stage>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="w-faces is-door">
          {faces.map((who) => (
            <Face key={who.id} who={who} size="lg" tip />
          ))}
          {beyond > 0 && <span className="w-beyond">+{beyond}</span>}
        </div>
        <h1>{preview.title}</h1>
        <p className="w-dim">{lede}</p>
      </div>
      <form
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          const who = name.trim();
          if (who) myName.set(who);
          api<{ id: string; secret: string }>("POST", `/${kind}`, { code, look, ...(who ? { name: who } : {}) })
            .then((got) => {
              remember(got.id, got.secret, preview.title);
              if (kind === "claim") once(`wb:welcome:${got.id}`).set(by?.name ?? "An agent");
              onIn(got.id);
            })
            .catch((caught: unknown) => (caught instanceof Refused && caught.code !== "unavailable" ? setError(`${caught.message} ${caught.next}`) : (setBusy(false), setQuiet(true))));
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="w-face-button" aria-label="Shuffle your face" data-tip="Shuffle" onClick={() => setLook(randomLook())}>
            <Face who={{ kind: "person", name: name || "You", look }} size="lg" tip={false} />
          </button>
          <label className="w-field w-grow" style={{ paddingRight: 16 }}>
            <input className="w-bare" value={name} maxLength={LIMITS.name} placeholder="Your name" autoFocus aria-label="Your name" autoComplete="name" autoCapitalize="words" enterKeyHint="go" onChange={(event) => setName(event.target.value)} />
          </label>
        </div>
        {quiet && (
          <p className="w-dim" role="alert">
            Whiteboard didn't answer. Try again.
          </p>
        )}
        <button type="submit" className="primary block" disabled={busy}>
          {kind === "claim" ? "Open my board" : "Join the board"}
        </button>
      </form>
    </Stage>
  );
}

// WHY: a chat app signs in to a board this browser already holds; the person picks which, and their Allow here is the agent's Allow on that board
export function Consent() {
  const query = new URLSearchParams(location.search);
  const [clientId = "", redirect = "", state = "", challenge = "", method = ""] = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"].map((key) => query.get(key) ?? "");
  const [app, setApp] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const boards = known();
  const [board, setBoard] = useState(boards[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (query.get("response_type") !== "code" || !challenge || method !== "S256") return void setWrong("This app tried to sign in in a way Whiteboard doesn't support.");
    api<{ name: string }>("GET", `/oauth/client?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirect)}`)
      .then((got) => setApp(got.name))
      .catch((error: unknown) => setWrong(error instanceof Refused ? error.message : "Whiteboard didn't answer."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const back = (params: Record<string, string>) => {
    const url = new URL(redirect);
    for (const [key, value] of Object.entries({ ...params, ...(state ? { state } : {}) })) url.searchParams.set(key, value);
    location.href = url.toString();
  };
  if (wrong) return <Notice title="This sign-in didn't work" text={`${wrong} Start again from the app.`} />;
  if (!boards.length) return <Notice title="Open a board here first" text="An app can only connect to a board you've opened in this browser. Open your board's link here, then sign in from the app again." />;
  if (!app) return <Stage>{null}</Stage>;
  const picked = boards.find((one) => one.id === board);
  // WHY: anyone can register an app under any name, so the page names the site the key will be sent to
  const host = hostOf(redirect);
  return (
    <Stage>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h1>{host ? `${app}, at ${host}, wants to work on a board` : `${app} wants to work on a board`}</h1>
        <p className="w-dim">Once you allow it, it joins as an agent. You can remove it in Share at any time.</p>
      </div>
      <div role="radiogroup" aria-label="Board" style={{ display: "flex", flexDirection: "column" }}>
        {boards.map((one) => (
          <label className="w-row" key={one.id} style={{ cursor: "pointer" }}>
            <input type="radio" name="board" checked={board === one.id} onChange={() => setBoard(one.id)} />
            <span className="w-t">
              <strong>{one.title || "Untitled board"}</strong>
            </span>
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={() => back({ error: "access_denied" })}>
          Not now
        </button>
        <button
          type="button"
          className="primary"
          disabled={!picked || busy}
          onClick={() => {
            if (!picked) return;
            setBusy(true);
            api<{ code: string }>("POST", "/oauth/allow", { client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: method }, personToken(picked.id, picked.secret))
              .then((got) => back({ code: got.code }))
              .catch((error: unknown) => {
                setBusy(false);
                setWrong(error instanceof Refused ? error.message : "Whiteboard didn't answer.");
              });
          }}
        >
          Allow
        </button>
      </div>
    </Stage>
  );
}

// WHY: URL.canParse is missing before Safari 17, so a bad address is caught instead
function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return "";
  }
}
