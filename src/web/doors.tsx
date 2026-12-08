import { useEffect, useState, type ReactNode } from "react";
import { LIMITS } from "../shared/contract.ts";
import { randomLook } from "../shared/look.ts";
import { Refused, api, myName, remember } from "./api.ts";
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
export function Door({ kind, code, onIn }: { kind: "claim" | "invite"; code: string; onIn: (id: string) => void }) {
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(myName.get());
  const [look, setLook] = useState(() => randomLook());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ title: string }>("POST", `/${kind}`, { code, peek: true })
      .then((got) => setTitle(got.title))
      .catch((caught: unknown) => setError(caught instanceof Refused ? `${caught.message} ${caught.next}` : "That link isn't good."));
  }, [kind, code]);

  if (error) return <Notice title="This link can't be used" text={error} />;
  if (title === null) return <div className="wb w-stage" />;

  return (
    <Stage>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h1>{title}</h1>
        <p className="w-dim">{kind === "claim" ? "An agent made this board for you. Opening it makes it yours, and this link then stops working for anyone else." : "You've been invited to this board. Joining gives you a link of your own."}</p>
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
              remember(got.id, got.secret, title);
              onIn(got.id);
            })
            .catch((caught: unknown) => setError(caught instanceof Refused ? `${caught.message} ${caught.next}` : "That didn't work. Try again."));
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="w-face-button" aria-label="Shuffle your face" data-tip="Shuffle" onClick={() => setLook(randomLook())}>
            <Face who={{ kind: "person", name: name || "You", look }} size="lg" tip={false} />
          </button>
          <label className="w-field w-grow" style={{ paddingRight: 16 }}>
            <input className="w-bare" value={name} maxLength={LIMITS.name} placeholder="Your name" autoFocus aria-label="Your name" onChange={(event) => setName(event.target.value)} />
          </label>
        </div>
        <button type="submit" className="primary block" disabled={busy}>
          {kind === "claim" ? "Open my board" : "Join the board"}
        </button>
      </form>
    </Stage>
  );
}
