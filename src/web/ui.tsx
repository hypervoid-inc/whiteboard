import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { MARKS, MARK_NAMES, type MarkId } from "../shared/agents.ts";
import type { Kind, Need, State, Tint } from "../shared/contract.ts";
import { LOOK_EYES, LOOK_MOUTHS, LOOK_TINTS, randomLook, type Look } from "../shared/look.ts";
import { dismiss, onToasts, toast, type ToastAction } from "./api.ts";
import { FaceArt, MarkArt, TINT_FILL } from "./face.tsx";

export { Face } from "./face.tsx";

// WHY: the copies live in one layer of their own, because the wrapper a sheet sits in often goes in the same moment the sheet does
let layer: HTMLElement | null = null;
const goneLayer = () => {
  if (layer?.isConnected) return layer;
  layer = Object.assign(document.createElement("div"), { className: "wb w-gone" });
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  return layer;
};

// WHY: React drops a closed pane, sheet or menu at once; a still copy of it plays the way out, so closing moves the way opening does
export function leaving(ms: number, { unless, veil }: { unless?: string; veil?: string } = {}) {
  const since = new WeakMap<Element, number>();
  return (node: HTMLElement | null) => {
    if (!node) return;
    since.set(node, performance.now());
    return () => {
      const box = node.getBoundingClientRect();
      // WHY: a strict-mode remount in development detaches at once, and a box with no size has nothing to show leaving
      if (!node.isConnected || performance.now() - (since.get(node) ?? 0) < 80 || !box.width || !box.height) return;
      const parent = goneLayer();
      const copy = node.cloneNode(true) as HTMLElement;
      for (const one of [copy, ...copy.querySelectorAll("[id]")]) one.removeAttribute("id");
      copy.removeAttribute("popover");
      copy.inert = true;
      copy.setAttribute("aria-hidden", "true");
      copy.classList.add("is-gone");
      Object.assign(copy.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, right: "auto", bottom: "auto", width: `${box.width}px`, height: `${box.height}px`, maxWidth: "none", maxHeight: "none", margin: "0", boxSizing: "border-box", translate: "none", transform: "none", zIndex: "80", pointerEvents: "none", visibility: "hidden" });
      parent.appendChild(copy);
      const at = copy.getBoundingClientRect();
      if (at.left !== box.left || at.top !== box.top) Object.assign(copy.style, { left: `${2 * box.left - at.left}px`, top: `${2 * box.top - at.top}px` });
      copy.scrollTop = node.scrollTop;
      const dim = veil ? Object.assign(document.createElement("div"), { className: `${veil} is-gone` }) : null;
      if (dim) parent.appendChild(dim);
      // WHY: a pane swapped for the next task's pane is not closing, so its copy goes without being seen
      queueMicrotask(() => {
        if (unless && document.querySelector(`${unless}:not(.is-gone)`)) return void (copy.remove(), dim?.remove());
        copy.style.visibility = "";
        setTimeout(() => (copy.remove(), dim?.remove()), ms);
      });
    };
  };
}

const sheetLeaving = leaving(160, { veil: "w-veil" });
const menuLeaving = leaving(160);
const scrimLeaving = leaving(160);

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
  give: ["M5 12h12M13 7l5 5-5 5"],
  lock: ["M8 11V8a4 4 0 0 1 8 0v3", "M6 11h12v9H6z"],
  shuffle: ["M4 7h3.5c5 0 5 10 10 10H20", "M4 17h3.5c1.6 0 2.7-1 3.6-2.4M20 7h-2.5c-1.6 0-2.7 1-3.6 2.4", "M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5"],
  send: ["M12 19V5M6 11l6-6 6 6"],
  pause: ["M9 6v12M15 6v12"],
  clip: ["M20.5 11.5l-8.2 8.2a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"],
  phone: ["M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3Z", "M11 18h2"],
  keys: ["M4 7h16v10H4z", "M7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8"],
  person: ["M15.5 8.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z", "M5.5 19.5a6.5 6.5 0 0 1 13 0"]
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
  open: ["", "Up next"],
  blocked: [" is-after", "Waiting on another task"],
  working: [" is-work", "Working"],
  "needs-person": [" is-need", "Needs you"],
  done: [" is-done", "Done"],
  failed: [" is-fail", "Failed"],
  stopped: [" is-stop", "Stopped"]
};

// WHY: a plan's ring fills as its steps finish, so "12 of 20" reads at a glance without the bar
export function Ring({ state, need, label, fill }: { state: State; need?: Need; label?: string; fill?: number }) {
  const [cls, name] = need ? RINGS["needs-person"] : RINGS[state];
  const filling = fill !== undefined && !need && state !== "done" && state !== "failed" && state !== "stopped";
  return <span className={`w-ring${filling ? " is-fill" : cls}`} role="img" aria-label={label ?? name} {...(filling ? { style: { "--fill": String(Math.max(0.08, fill)) } as CSSProperties } : {})} />;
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
type Watcher = { onclose: (() => void) | null; destroy: () => void };

// WHY: while Japanese, Chinese or Korean input is picking a candidate, Enter and Escape belong to the input method; Safari reports that Enter with keyCode 229 and isComposing false
export const composing = (event: { nativeEvent: { isComposing: boolean }; keyCode: number }) => event.nativeEvent.isComposing || event.keyCode === 229;
const PHONE = "(max-width: 720px)";

// WHY: on a phone a menu opens from the bottom edge, in reach of the thumb that opened it, over a dimmed board; the system back gesture closes it like any sheet
export function Popover({ button, label, className = "", align = "left", up = false, tip, role = "menu", children }: { button: ReactNode; label: string; className?: string; align?: "left" | "right"; up?: boolean; tip?: string; role?: "menu" | "dialog"; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [closed, setClosed] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popRef = useCallback((node: HTMLDivElement | null) => {
    pop.current = node;
    return menuLeaving(node);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setClosed((count) => count + 1);
  }, []);
  // WHY: focus goes back to the button only when nothing else took it, so an item that opens a field (New list, Rename) keeps the focus it gave that field
  useEffect(() => {
    const now = document.activeElement;
    if (closed && (!now || now === document.body || !now.isConnected)) trigger.current?.focus();
  }, [closed]);
  useLayoutEffect(() => {
    const box = pop.current;
    const from = trigger.current?.getBoundingClientRect();
    if (!open || !box || !from) return;
    // WHY: a menu opens in the top layer, so a row that slides or a parent with a transform can't carry it away from its button, and it shows above an open sheet
    // WHY: without the Popover API (Safari before 17) the menu still opens, fixed over the page, instead of throwing and blanking it
    if (typeof box.showPopover === "function" && !box.matches(":popover-open")) box.showPopover();
    // WHY: inside the zoomed canvas the menu would be zoomed too, at half its place or off the screen; it undoes the zoom it inherits, so it sits by its button at its own size
    const inherited = Number(Reflect.get(box.parentElement ?? {}, "currentCSSZoom") ?? 1) || 1;
    box.style.zoom = inherited === 1 ? "" : String(1 / inherited);
    if (sheet) return void box.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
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
  }, [open, align, up, sheet]);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      // WHY: a resize's target is the window, which isn't a node
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) setOpen(false);
    };
    const Closer = (window as unknown as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    const watcher = sheet && Closer ? new Closer() : null;
    if (watcher) watcher.onclose = close;
    // WHY: where the browser has no close watcher, an open menu holds one history step, so the back gesture closes it instead of leaving the board
    const step = sheet && !watcher ? `menu-${Date.now()}` : null;
    if (step) {
      history.pushState({ ...(history.state ?? {}), menu: step }, "");
      addEventListener("popstate", close);
    }
    document.addEventListener("mousedown", away);
    document.addEventListener("scroll", away, true);
    // WHY: the canvas pans on the wheel without scrolling, which would leave a menu behind
    document.addEventListener("wheel", away, { capture: true, passive: true });
    // WHY: a phone's address bar showing or hiding is a resize too, and must not close a menu someone is reading
    if (!sheet) window.addEventListener("resize", away);
    return () => {
      watcher?.destroy();
      if (step) {
        removeEventListener("popstate", close);
        if ((history.state as { menu?: string } | null)?.menu === step) history.back();
      }
      document.removeEventListener("mousedown", away);
      document.removeEventListener("scroll", away, true);
      document.removeEventListener("wheel", away, { capture: true });
      window.removeEventListener("resize", away);
    };
  }, [open, sheet, close]);
  const keys = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    // WHY: items shown only on a phone are in the menu but not drawn, so the keys skip them
    const items = [...(root.current?.querySelectorAll<HTMLElement>(".w-pop button:not(:disabled)") ?? [])].filter((item) => item.getClientRects().length > 0);
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  return (
    <span className="w-menu" ref={root} onKeyDown={keys}>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup={role}
        aria-expanded={open}
        onClick={() => {
          setSheet(matchMedia(PHONE).matches);
          setOpen(!open);
        }}
        {...(tip && !open ? { "data-tip": tip } : {})}
      >
        {button}
      </button>
      {open && sheet && <div className="w-scrim" aria-hidden="true" onClick={close} ref={scrimLeaving} />}
      {open && (
        <div className={`w-pop is-${align}${sheet ? " is-sheet" : ""}`} role={role} aria-label={label} ref={popRef} popover="manual">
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

// WHY: a sheet opened from the keyboard appears at once; one opened by a press rises
export function Sheet({ label, onClose, children, narrow = false, instant = false }: { label: string; onClose: () => void; children: ReactNode; narrow?: boolean; instant?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOut = useRef(false);
  const attach = useCallback(
    (node: HTMLDialogElement | null) => {
      dialog.current = node;
      return instant ? undefined : sheetLeaving(node);
    },
    [instant]
  );
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog
      ref={attach}
      className={`w-dialog${instant ? " is-instant" : ""}`}
      aria-label={label}
      // WHY: Escape closes through the board, so the sheet stays on screen long enough to leave the way it came
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      // WHY: only a press that starts and ends on the dim around the sheet closes it, so selecting text that runs past its edge doesn't
      onPointerDown={(event) => {
        pressedOut.current = event.target === dialog.current;
      }}
      onClick={(event) => {
        if (event.target === dialog.current && pressedOut.current) onClose();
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
  also?: { label: string; run: () => void };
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
        {asking.also && (
          <button
            type="button"
            onClick={() => {
              onClose();
              asking.also!.run();
            }}
          >
            {asking.also.label}
          </button>
        )}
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

// WHY: a button whose words change, as Copy turns to Copied, keeps the width of the longer words, so neither it nor what sits beside it moves
export function Swap({ done, label, doneLabel }: { done: boolean; label: string; doneLabel: string }) {
  return (
    <span className="w-swap">
      <span aria-hidden={done || undefined}>{label}</span>
      <span aria-hidden={!done || undefined}>{doneLabel}</span>
    </span>
  );
}

// WHY: a browser can refuse the clipboard (no permission, a page that isn't in front, a page that isn't https, an older browser), so copying tries the older way too, and the caller learns whether it worked instead of assuming it did
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // the older way below
  }
  // An open sheet makes the rest of the page inert, so the text to copy goes inside it
  const was = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const host = was?.closest("dialog[open]") ?? document.body;
  const area = document.createElement("textarea");
  // What is copied is often a link or a key, so recordings leave it out
  area.className = "ph-no-capture";
  area.value = text;
  area.readOnly = true;
  area.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  host.appendChild(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand("copy");
  } catch {
    done = false;
  }
  area.remove();
  was?.focus({ preventScroll: true });
  return done;
}

// WHY: Safari copies only inside the press itself, so text that has to be fetched first goes to the clipboard as a promise; a fetch that fails still fails the copy
export async function copyFetched(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((one) => new Blob([one], { type: "text/plain" })) })]);
      return true;
    } catch {
      // the older way, once the text is here
    }
  }
  return copyText(await text);
}

export const NOT_COPIED = "Your browser didn't let Whiteboard copy that. Select the text and copy it yourself.";

export function useCopied(): [boolean, (text: string | Promise<string>, refused?: string) => Promise<boolean>] {
  const [copied, setCopied] = useState(false);
  // WHY: text still on its way (a new invite) is copied as a promise inside the press, which Safari needs; if it never comes, whatever made it already said why
  const copy = useCallback(async (text: string | Promise<string>, refused = NOT_COPIED) => {
    const done = await (typeof text === "string" ? copyText(text) : copyFetched(text)).catch(() => null);
    if (done === null) return false;
    if (!done) {
      toast(refused);
      return false;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    return true;
  }, []);
  return [copied, copy];
}

// WHY: a sheet opens in the browser's top layer, so toasts live there too and are raised above it each time one lands; a refusal is never hidden under the sheet that caused it
export function Toasts() {
  const [list, setList] = useState<{ id: number; text: string; action?: ToastAction; leaving?: true }[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const newest = useRef(0);
  useEffect(() => onToasts(setList), []);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || typeof element.showPopover !== "function") return;
    const open = element.matches(":popover-open");
    const top = Math.max(0, ...list.map((one) => one.id));
    const arrived = top > newest.current;
    newest.current = Math.max(newest.current, top);
    if (!list.length) return void (open && element.hidePopover());
    if (open && !arrived) return;
    if (open) element.hidePopover();
    element.showPopover();
  }, [list]);
  return (
    <div ref={box} className="w-toasts" role="status" popover="manual">
      {list.map((one) => (
        <p key={one.id} className={one.leaving ? "is-leaving" : undefined}>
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

const PICKABLE: readonly MarkId[] = ["construct", ...MARKS.filter((mark) => mark !== "construct")];

// WHY: a face is three choices; picking one is three rows of the faces themselves, with a shuffle for people who don't want to choose. An agent can wear its app's logo instead, picked from the apps the board knows
export function LookPicker({ look, kind, onChange, apps }: { look: Look; kind: Kind; onChange: (look: Look) => void; apps?: { mark?: MarkId; pick: (mark: MarkId | "off") => void } }) {
  const [logos, setLogos] = useState(Boolean(apps?.mark));
  if (apps && logos)
    return (
      <div className="w-looks">
        <div role="radiogroup" aria-label="Its app" className="w-marks">
          <button type="button" role="radio" aria-checked={!apps.mark} aria-label="Its face" data-tip="Its face" className="w-face is-pick is-agent" onClick={() => (setLogos(false), apps.mark && apps.pick("off"))}>
            <FaceArt look={look} kind="agent" />
          </button>
          {PICKABLE.map((mark) => (
            <button type="button" key={mark} role="radio" aria-checked={apps.mark === mark} aria-label={MARK_NAMES[mark]} data-tip={MARK_NAMES[mark]} className="w-face is-pick is-agent" onClick={() => apps.pick(mark)}>
              <MarkArt mark={mark} />
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <div className="w-looks">
      {apps && (
        <button type="button" className="small ghost" onClick={() => setLogos(true)}>
          Use its app's logo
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
