import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { initials, type Need, type State, type Tint, type Who } from "../shared/contract.ts";
import { onToasts } from "./api.ts";

export function Mark({ className = "", small = false }: { className?: string; small?: boolean }) {
  return (
    <svg className={`w-mark ${small ? "is-small " : ""}${className}`} viewBox="0 0 48 48" aria-hidden="true">
      {small ? (
        <>
          <rect className="t" width="48" height="48" rx="14" />
          <circle className="f" cx="15.3" cy="16.5" r="7.2" />
          <rect className="f" x="25.5" y="9.75" width="13.5" height="13.5" rx="1" />
          <path className="m" d="M12.6 30L18.6 38.4L24 31.8L29.4 38.4L35.4 30" />
        </>
      ) : (
        <>
          <rect className="t" width="48" height="48" rx="15" />
          <circle className="f" cx="16.2" cy="16.6" r="6.3" />
          <rect className="f" x="26.3" y="10.7" width="11.8" height="11.8" rx="1.5" />
          <path className="m" d="M13.8 29.8L19.1 37.6L24 31.2L28.9 37.6L34.2 29.8" />
        </>
      )}
    </svg>
  );
}

const PATHS = {
  plus: "M12 5v14M5 12h14",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5"
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | "dots" | "search" | "link"; size?: number }) {
  const style = size === 18 ? undefined : { width: size, height: size };
  if (name === "dots")
    return (
      <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true" style={style}>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </svg>
    );
  if (name === "search")
    return (
      <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true" style={style}>
        <circle cx="11" cy="11" r="6.5" />
        <path d="M20 20l-4.2-4.2" />
      </svg>
    );
  if (name === "link")
    return (
      <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true" style={style}>
        <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
      </svg>
    );
  return (
    <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true" style={style}>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Face({ who, size, live }: { who: Who; size?: "sm" | "lg"; live?: boolean }) {
  return (
    <span className={`w-face${who.kind === "agent" ? " is-agent" : ""}${size ? ` is-${size}` : ""}${live ? " is-live" : ""}`} title={who.name}>
      {initials(who.name)}
    </span>
  );
}

const RINGS: Record<State, [string, string]> = {
  open: ["", "Open"],
  blocked: [" is-after", "Waiting on another task"],
  working: [" is-work", "Working"],
  "needs-person": [" is-need", "Needs you"],
  done: [" is-done", "Done"],
  failed: [" is-fail", "Failed"],
  stopped: [" is-stop", "Stopped"]
};

export function Ring({ state, need, label }: { state: State; need?: Need; label?: string }) {
  const [cls, name] = need ? RINGS["needs-person"] : RINGS[state];
  return <span className={`w-ring${cls}`} role="img" aria-label={label ?? name} />;
}

export const Dot = ({ tint }: { tint: Tint }) => <span className="w-dot" data-tint={tint} />;

export function Segmented<T extends string>({ label, name, value, options, onChange, className = "" }: { label: string; name: string; value: T; options: [T, string][]; onChange: (value: T) => void; className?: string }) {
  return (
    <div className={`segmented ${className}`} role="radiogroup" aria-label={label}>
      {options.map(([key, text]) => (
        <label key={key}>
          <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} />
          {text}
        </label>
      ))}
    </div>
  );
}

export interface MenuItem {
  label: string;
  hint?: string;
  on?: boolean;
  danger?: boolean;
  run: () => void;
}

export function Menu({ button, items, align = "left", label, className = "" }: { button: ReactNode; items: (MenuItem | "line")[]; align?: "left" | "right"; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <span className="w-menu" ref={root}>
      <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open && (
        <div className={`w-pop is-${align}`} role="menu">
          {items.map((item, index) =>
            item === "line" ? (
              <hr key={index} />
            ) : (
              <button
                type="button"
                key={item.label}
                role="menuitem"
                className={item.danger ? "is-danger" : ""}
                onClick={() => {
                  setOpen(false);
                  item.run();
                }}
              >
                <span className="w-grow">{item.label}</span>
                {item.hint && <span className="w-dim">{item.hint}</span>}
                {item.on && <Icon name="check" size={16} />}
              </button>
            )
          )}
        </div>
      )}
    </span>
  );
}

export function Sheet({ label, onClose, children, narrow = false }: { label: string; onClose: () => void; children: ReactNode; narrow?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="w-dialog"
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <section className="w-sheet" style={narrow ? { maxWidth: 440 } : undefined}>
        {children}
      </section>
    </dialog>
  );
}

export function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <h2 className="w-grow">{title}</h2>
      <button type="button" className="icon ghost" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  );
}

export function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = useCallback((text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }, []);
  return [copied, copy];
}

export function Toasts() {
  const [list, setList] = useState<{ id: number; text: string }[]>([]);
  useEffect(() => onToasts(setList), []);
  if (!list.length) return null;
  return (
    <div className="w-toasts" role="status">
      {list.map((one) => (
        <p key={one.id}>{one.text}</p>
      ))}
    </div>
  );
}
