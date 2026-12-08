import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { MarkId } from "../shared/agents.ts";
import type { Kind, Need, State, Tint } from "../shared/contract.ts";
import { LOOK_EYES, LOOK_MOUTHS, LOOK_TINTS, randomLook, type Look } from "../shared/look.ts";
import { dismiss, onToasts, type ToastAction } from "./api.ts";
import { FaceArt, MarkArt, TINT_FILL } from "./face.tsx";

export { Face } from "./face.tsx";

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
  plus: ["M12 5v14M5 12h14"],
  down: ["M6 9l6 6 6-6"],
  right: ["M9 6l6 6-6 6"],
  left: ["M15 6l-6 6 6 6"],
  close: ["M6 6l12 12M18 6L6 18"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  search: ["M17.5 11a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z", "M20 20l-4.2-4.2"],
  link: ["M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1", "M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"],
  dots: ["M5 12h.01M12 12h.01M19 12h.01"],
  shuffle: ["M4 7h3.5c5 0 5 10 10 10H20", "M4 17h3.5c1.6 0 2.7-1 3.6-2.4M20 7h-2.5c-1.6 0-2.7 1-3.6 2.4", "M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5"],
  send: ["M12 19V5M6 11l6-6 6 6"],
  pause: ["M9 6v12M15 6v12"],
  clip: ["M20.5 11.5l-8.2 8.2a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"],
  phone: ["M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3Z", "M11 18h2"],
  keys: ["M4 7h16v10H4z", "M7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8"]
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg className={`w-i${name === "dots" ? " is-dots" : ""}`} viewBox="0 0 24 24" aria-hidden="true" style={size === 18 ? undefined : { width: size, height: size }}>
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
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
  lead?: ReactNode;
  on?: boolean;
  danger?: boolean;
  keep?: boolean;
  // true shows the item only on phones, false never on phones
  phone?: boolean;
  run: () => void;
}

// WHY: one popover for every menu, so they all open the same way, close on a click outside or Escape, and can be walked with the arrow keys. It is placed on the window, not in its parent, so no sheet or scrolling list can cut it off, and it opens upward when there is no room below.
export function Popover({ button, label, className = "", align = "left", up = false, tip, children }: { button: ReactNode; label: string; className?: string; align?: "left" | "right"; up?: boolean; tip?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setClosed((count) => count + 1);
  }, []);
  useEffect(() => {
    if (closed) trigger.current?.focus();
  }, [closed]);
  useLayoutEffect(() => {
    const box = pop.current;
    const from = trigger.current?.getBoundingClientRect();
    if (!open || !box || !from) return;
    const size = box.getBoundingClientRect();
    const below = innerHeight - from.bottom - 12;
    const above = up || (size.height > below && from.top > below);
    box.style.top = above ? "auto" : `${from.bottom + 6}px`;
    box.style.bottom = above ? `${innerHeight - from.top + 6}px` : "auto";
    box.style.left = align === "right" ? "auto" : `${Math.max(8, Math.min(from.left, innerWidth - size.width - 8))}px`;
    box.style.right = align === "right" ? `${Math.max(8, innerWidth - from.right)}px` : "auto";
    box.style.maxHeight = `${Math.max(160, (above ? from.top : below) - 12)}px`;
    box.classList.toggle("is-up", above);
    box.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [open, align, up]);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);
  const keys = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>(".w-pop button:not(:disabled)") ?? [])];
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  return (
    <span className="w-menu" ref={root} onKeyDown={keys}>
      <button ref={trigger} type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} {...(tip && !open ? { "data-tip": tip } : {})}>
        {button}
      </button>
      {open && (
        <div className={`w-pop is-${align}`} role="menu" ref={pop}>
          {children(close)}
        </div>
      )}
    </span>
  );
}

export function Menu({ items, ...rest }: { button: ReactNode; items: (MenuItem | "line")[]; align?: "left" | "right"; up?: boolean; label: string; className?: string; tip?: string }) {
  return (
    <Popover {...rest}>
      {(close) =>
        items.map((item, index) =>
          item === "line" ? (
            <hr key={index} />
          ) : (
            <button
              type="button"
              key={`${index}-${item.label}`}
              role="menuitem"
              className={`${item.danger ? "is-danger" : ""}${item.phone ? " w-only-phone" : item.phone === false ? " w-hide-phone" : ""}`}
              onClick={() => {
                if (!item.keep) close();
                item.run();
              }}
            >
              {item.lead}
              <span className="w-grow">{item.label}</span>
              {item.hint && <span className="w-dim">{item.hint}</span>}
              {item.on !== undefined && <span className="w-tick">{item.on && <Icon name="check" size={16} />}</span>}
            </button>
          )
        )
      }
    </Popover>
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

export interface Asking {
  title: string;
  text: string;
  yes: string;
  run: () => void;
}

// WHY: nothing is removed on one press; the question is asked in the product's own sheet, saying exactly what goes
export function Confirm({ asking, onClose }: { asking: Asking; onClose: () => void }) {
  return (
    <Sheet label={asking.title} onClose={onClose} narrow>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2>{asking.title}</h2>
        <p className="w-dim">{asking.text}</p>
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={onClose} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="primary is-danger"
          onClick={() => {
            onClose();
            asking.run();
          }}
        >
          {asking.yes}
        </button>
      </div>
    </Sheet>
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
  const [list, setList] = useState<{ id: number; text: string; action?: ToastAction }[]>([]);
  useEffect(() => onToasts(setList), []);
  if (!list.length) return null;
  return (
    <div className="w-toasts" role="status">
      {list.map((one) => (
        <p key={one.id}>
          <span className="w-grow">{one.text}</span>
          {one.action && (
            <button
              type="button"
              className="w-toast-act"
              onClick={() => {
                dismiss(one.id);
                one.action!.run();
              }}
            >
              {one.action.label}
            </button>
          )}
        </p>
      ))}
    </div>
  );
}

export const Skeleton = ({ lines = 3 }: { lines?: number }) => (
  <div className="w-skeleton" aria-hidden="true">
    {Array.from({ length: lines }, (_, index) => (
      <i key={index} style={{ width: `${[92, 78, 56, 84, 64][index % 5]}%` }} />
    ))}
  </div>
);

// WHY: a face is three choices; picking one is three rows of the faces themselves, with a shuffle for people who don't want to choose
export function LookPicker({ look, kind, onChange, logo }: { look: Look; kind: Kind; onChange: (look: Look) => void; logo?: { mark: MarkId; name: string; on: boolean; set: (on: boolean) => void } }) {
  if (logo?.on)
    return (
      <div className="w-looks">
        <div className="w-logo">
          <span className="w-face is-agent is-lg">
            <MarkArt mark={logo.mark} />
          </span>
          <span>
            It says it's {logo.name}, so it wears that mark.
          </span>
        </div>
        <button type="button" className="small ghost" onClick={() => logo.set(false)}>
          Give it a face instead
        </button>
      </div>
    );
  return (
    <div className="w-looks">
      {logo && (
        <button type="button" className="small ghost" onClick={() => logo.set(true)}>
          Use {logo.name}'s mark
        </button>
      )}
      <div role="radiogroup" aria-label="Colour">
        {LOOK_TINTS.map((tint) => (
          <button type="button" key={tint} role="radio" aria-checked={look.tint === tint} aria-label={tint} className="w-swatch" style={{ background: TINT_FILL[tint] }} onClick={() => onChange({ ...look, tint })} />
        ))}
      </div>
      <div role="radiogroup" aria-label="Eyes">
        {LOOK_EYES.map((eyes) => (
          <button type="button" key={eyes} role="radio" aria-checked={look.eyes === eyes} aria-label={`${eyes} eyes`} className={`w-face is-pick${kind === "agent" ? " is-agent" : ""}`} onClick={() => onChange({ ...look, eyes })}>
            <FaceArt look={{ ...look, eyes }} kind={kind} />
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Mouth">
        {LOOK_MOUTHS.map((mouth) => (
          <button type="button" key={mouth} role="radio" aria-checked={look.mouth === mouth} aria-label={`${mouth} mouth`} className={`w-face is-pick${kind === "agent" ? " is-agent" : ""}`} onClick={() => onChange({ ...look, mouth })}>
            <FaceArt look={{ ...look, mouth }} kind={kind} />
          </button>
        ))}
      </div>
      <button type="button" className="small ghost" onClick={() => onChange(randomLook())}>
        <Icon name="shuffle" size={16} />
        Shuffle
      </button>
    </div>
  );
}
