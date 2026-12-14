import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { LANE_KEY, LIMITS, PEOPLE, TINTS, personToken, type BoardView, type MemberRow, type Place, type Spot, type TaskDetail, type TaskRow } from "../shared/contract.ts";
import { isSaved, known, markSaved, once, toast } from "./api.ts";
import { Arrows, Cursors, NOTE, Pin, Tools, layout, nearest, useCanvas, useCarry, useMedia, type Frame, type Tool } from "./canvas.tsx";
import { askToNotify, needing, notNow, notifyAsked, notifyOn, subscribePush, turnOff } from "./notify.ts";
import { qr } from "./qr.ts";
import { Joins, ListSheet } from "./sheets.tsx";
import { Setup, keepStage, setupStage, type Stage } from "./first-run.tsx";
import { TaskPane, type Fetcher } from "./task.tsx";
import { Dot, Face, Icon, Mark, Menu, Ring, Segmented, Sheet, SheetHead, copyFetched, copyText, leaving, composing, useCopied, type Asking, type MenuItem } from "./ui.tsx";
import type { Act, Live } from "./use-board.ts";
import { actionOf, asks, clock, due, groupOf, lineOf, listName, locked, many, onList, when, type Group } from "./words.ts";

export interface BoardProps {
  view: BoardView;
  detail: TaskDetail | null;
  missing?: boolean;
  selected: string | null;
  mode: "list" | "columns";
  secret?: string;
  act: Act;
  read?: <T>(path: string) => Promise<T | null>;
  presence?: Live;
  ask: (asking: Asking) => void;
  fetcher?: Fetcher;
  go: (to: { task?: string | null; mode?: "list" | "columns"; home?: true; board?: string; sheet?: "share" | "connect"; fresh?: true }) => void;
}

const TINT_NAMES: Record<(typeof TINTS)[number], string> = { sea: "Sea", mint: "Mint", peach: "Peach", blue: "Blue", lemon: "Lemon", rose: "Rose" };
const TITLES: Record<Group, string> = { needs: "Needs you", working: "Working", next: "Up next", closed: "Closed today" };
const EMPTY: Record<Group, string> = { needs: "Nothing needs you", working: "Nobody is working", next: "Nothing up next", closed: "Nothing closed today" };

function Anyone() {
  return (
    <span className="w-anyone" aria-hidden="true">
      <Icon name="person" size={12} />
    </span>
  );
}

function Bar({ plan, kids }: { plan: { done: number; total: number }; kids: TaskRow[] }) {
  const working = kids.filter((kid) => kid.state === "working").length;
  const needs = kids.filter((kid) => kid.state === "needs-person").length;
  return (
    <div className="w-bar">
      {Array.from({ length: plan.total }, (_, index) => (
        <i key={index} className={index < plan.done ? "d" : index < plan.done + working ? "w" : index < plan.done + working + needs ? "n" : undefined} />
      ))}
    </div>
  );
}

// WHY: @name and #list are taken out of what was typed, longest name first, so "@Ines Okafor" never stops at "@Ines"
function parseAdd(typed: string, people: { id: string; name: string }[], lists: { id: string; name: string }[]) {
  const pick = (text: string, mark: string, names: { id: string; name: string }[]): [string | null, string] => {
    const lower = text.toLowerCase();
    for (const one of [...names].sort((a, b) => b.name.length - a.name.length)) {
      const needle = `${mark}${one.name.toLowerCase()}`;
      for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + 1)) {
        const before = at === 0 || /\s/.test(lower[at - 1]!);
        const after = at + needle.length === lower.length || /\s/.test(lower[at + needle.length]!);
        if (before && after) return [one.id, `${text.slice(0, at)}${text.slice(at + needle.length)}`.replace(/ {2,}/g, " ")];
      }
    }
    return [null, text];
  };
  const [who, afterWho] = pick(typed, "@", people);
  const [list, rest] = pick(afterWho, "#", lists);
  const [first = "", ...more] = rest.trim().split("\n");
  return { who, list, head: first.trim().slice(0, LIMITS.title), body: [first.trim().slice(LIMITS.title), ...more].join("\n").trim() };
}

function faces(task: TaskRow, kids: TaskRow[]) {
  const people = task.plan ? [...new Map(kids.filter((kid) => kid.holder).map((kid) => [kid.holder!.id, kid.holder!])).values()].slice(0, 3) : task.holder ? [task.holder] : task.for ? [task.for] : [];
  if (!people.length) return null;
  return (
    <span className="w-faces">
      {people.map((who) => (
        <Face key={who.id} who={who} tip="left" />
      ))}
    </span>
  );
}

function QrCode({ text }: { text: string }) {
  const grid = qr(text);
  const size = grid.length + 8;
  return (
    <svg className="w-qr ph-no-capture" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="QR code of your link">
      <rect width={size} height={size} fill="#fff" />
      <path d={grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("")} fill="#1c1917" />
    </svg>
  );
}

const SHORTCUTS: [string, string][] = [
  ["N", "Add a task"],
  ["V", "Select, on the canvas"],
  ["G", "Move around the canvas"],
  ["↑ ↓ or J K", "Move between tasks"],
  ["Enter", "Move into the open task"],
  ["Esc", "Close the task, or stop typing"],
  ["⌘K", "Search"],
  ["?", "These shortcuts"]
];

const LINK_NOT_COPIED = "Your browser didn't copy your link, so it isn't saved yet. Try again.";
const QUIET_MS = 5 * 60_000;
const DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";
const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const bulkLeaving = leaving(160);

// WHY: when the board changes (an agent moves a task, a task is added or ticked done, a plan or Closed today folds open), rows and cards glide to their new places and new ones fade in instead of the list jumping; searching, filtering and switching views stay instant because they don't change the board
class Glide extends Component<{ watch: readonly unknown[]; root: RefObject<HTMLElement | null> }> {
  override getSnapshotBeforeUpdate(before: Readonly<{ watch: readonly unknown[] }>) {
    if (before.watch.every((one, index) => one === this.props.watch[index])) return null;
    const places = new Map<string, DOMRect>();
    for (const item of this.props.root.current?.querySelectorAll<HTMLElement>("[data-glide]") ?? []) places.set(item.dataset.glide ?? "", item.getBoundingClientRect());
    return places;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, places: Map<string, DOMRect> | null) {
    if (!places) return;
    const items = [...(this.props.root.current?.querySelectorAll<HTMLElement>("[data-glide]") ?? [])];
    for (const item of items) for (const running of item.getAnimations()) if (running.id === "glide") running.cancel();
    const now = items.map((item) => item.getBoundingClientRect());
    const still = calm();
    items.forEach((item, index) => {
      const was = places.get(item.dataset.glide ?? "");
      const box = now[index]!;
      if (!was) return void item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT, id: "glide" });
      // WHY: inside the zoomed canvas a move is drawn at the canvas's zoom, so the screen distance is divided by it
      const zoom = Number(Reflect.get(item, "currentCSSZoom") ?? 1) || 1;
      const dx = (was.left - box.left) / zoom;
      const dy = (was.top - box.top) / zoom;
      const seen = (one: DOMRect) => one.bottom > 0 && one.top < innerHeight;
      if (still || (Math.abs(dx) < 1 && Math.abs(dy) < 1) || (!seen(was) && !seen(box))) return;
      item.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: 300, easing: EASE_OUT, id: "glide" });
    });
  }

  override render() {
    return null;
  }
}
const PEEK = 10;
const GAP = 8;

// WHY: what needs the person floats over the board as one stack, so a card coming or going never moves the board; the most urgent sits in front, and the rest open on hover, focus or a tap
function Notes({ children }: { children: ReactElement[] }) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [measure] = useState(
    () =>
      new ResizeObserver((entries) =>
        setHeights((was) => {
          let next = was;
          // WHY: a stack hidden behind an open task measures 0; it keeps its last height so it comes back as it was
          for (const { target } of entries) if (target instanceof HTMLElement && target.dataset.key && target.offsetHeight && was[target.dataset.key] !== target.offsetHeight) next = { ...next, [target.dataset.key]: target.offsetHeight };
          // WHY: the same heights keep the same object, so observing a card again never causes another render
          return next;
        })
      )
  );
  useEffect(() => () => measure.disconnect(), [measure]);
  const observe = useCallback(
    (card: HTMLDivElement | null) => {
      if (!card) return;
      measure.observe(card);
      return () => measure.unobserve(card);
    },
    [measure]
  );
  // WHY: a card is measured before it is first painted, so a notice shows at its own height at once instead of growing in from nothing; until then it keeps its natural height, and later changes come through the observer
  const keys = children.map((child) => String(child.key)).join(" ");
  useLayoutEffect(() => {
    const cards = [...(box.current?.querySelectorAll<HTMLElement>(".w-note-in") ?? [])];
    setHeights((was) => {
      let next = was;
      for (const key of keys.split(" ")) {
        const card = cards.find((one) => one.dataset.key === key);
        if (card && was[key] !== card.offsetHeight) next = { ...next, [key]: card.offsetHeight };
      }
      return next;
    });
  }, [keys]);

  // WHY: toasts and the end of the list make room for the stack while it shows, so neither hides behind it
  useEffect(() => {
    const section = box.current;
    if (!section) return;
    const root = document.documentElement.style;
    const watch = new ResizeObserver(() => root.setProperty("--wb-notes", section.offsetHeight ? `${section.offsetHeight + GAP}px` : "0px"));
    watch.observe(section);
    return () => {
      watch.disconnect();
      root.removeProperty("--wb-notes");
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => box.current?.contains(event.target as Node) || setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const front = heights[String(children[0]?.key)];
  const places: { y: number; height?: number; scale: number }[] = [];
  let below = 0;
  for (const [index, child] of children.entries()) {
    const height = heights[String(child.key)];
    const depth = Math.min(index, 2);
    places.push(open ? { y: -below, height, scale: 1 } : { y: -PEEK * depth, height: front, scale: 1 - 0.05 * depth });
    below += (height ?? 0) + GAP;
  }
  const height = front === undefined ? undefined : open ? below - GAP : front + PEEK * Math.min(children.length - 1, 2);

  return (
    <section
      ref={box}
      className={`w-notes${open ? " is-open" : ""}`}
      aria-label="Notices"
      style={{ height }}
      onPointerEnter={(event) => event.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setOpen(false)}
      onFocus={(event) => event.target.matches(":focus-visible") && setOpen(true)}
      onBlur={(event) => box.current?.contains(event.relatedTarget) || setOpen(false)}
      onClick={(event) => open || (event.target as Element).closest("button, a, input") || setOpen(true)}
    >
      {children.map((child, index) => (
        <div key={child.key} className="w-note" data-back={index > 0 || undefined} data-deep={index > 2 || undefined} style={{ height: places[index]!.height, transform: `translateY(${places[index]!.y}px) scale(${places[index]!.scale})`, zIndex: children.length - index }}>
          <div
            className="w-note-in"
            data-key={String(child.key)}
            ref={observe}
          >
            {child}
          </div>
        </div>
      ))}
    </section>
  );
}
const LIST_CHIPS = 8;

export function BoardScreen({ view, detail, missing, selected, mode, secret, act, read, presence, ask, fetcher, go }: BoardProps) {
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [earlier, setEarlier] = useState<TaskRow[] | null>(null);
  const [title, setTitle] = useState("");
  const [naming, setNaming] = useState<"list" | "board" | "rename" | null>(null);
  // WHY: Escape leaves a name as it was, or a new list unmade; letting the field blur would save it
  const cancelNaming = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || composing(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setNaming(null);
  };
  const addInput = useRef<HTMLTextAreaElement>(null);
  // WHY: N can send you to a card far from where you were looking, so one light runs round its edge as it takes the focus (the founder's ask, 11 December 2026)
  const callNew = useCallback(() => {
    const input = addInput.current;
    if (!input) return;
    input.focus();
    const card = input.closest<HTMLElement>(".w-new");
    if (!card) return;
    card.removeAttribute("data-called");
    void card.offsetWidth;
    card.setAttribute("data-called", "");
    card.addEventListener("animationend", () => card.removeAttribute("data-called"), { once: true });
  }, []);
  const findInput = useRef<HTMLInputElement>(null);
  const cols = useRef<HTMLElement>(null);
  const [tool, setTool] = useState<Tool>("select");
  // WHY: a note or a frame is drawn where it was let go before the board answers, so nothing snaps back on a slow connection
  const [dropped, setDropped] = useState<{ notes: Record<string, Place>; frames: Record<string, Spot> }>({ notes: {}, frames: {} });
  const lifting = useRef<{ key: string; x: number; y: number; moved: boolean; box?: HTMLElement } | null>(null);
  // WHY: a frame let go by Escape, or by a pointer the browser takes away, goes back where it was, as a held note does
  const dropFrame = useCallback(() => {
    const box = lifting.current?.box;
    lifting.current = null;
    if (!box) return;
    box.style.translate = "";
    delete box.dataset.carry;
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !lifting.current?.moved) return;
      // WHY: Escape here only puts the frame back, so it never also closes the task or clears the search, as a note's drag does
      event.preventDefault();
      event.stopImmediatePropagation();
      dropFrame();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [dropFrame]);
  const phone = useMedia("(max-width: 720px)");
  const [copied, copy] = useCopied();
  const canDo = view.me.role !== "view";
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<"phone" | "keys" | null>(null);
  const [listSheet, setListSheet] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | null>(() => setupStage(view.id));
  const toStage = (next: Stage | null) => {
    keepStage(view.id, next);
    setStage(next);
  };
  const [saved, setSaved] = useState(() => isSaved(view.id));
  const app = useRef<HTMLDivElement>(null);
  const paneOpen = Boolean(selected);
  const listLeft = useRef<number | null>(null);
  const paneWas = useRef<boolean | null>(null);
  // WHY: the pane slides in from the edge it lives on, and on a wide screen the list glides aside with it instead of jumping; the copy leaving() keeps slides it back out
  useLayoutEffect(() => {
    const root = app.current;
    const list = mode === "list" ? root?.querySelector<HTMLElement>(".w-list") : null;
    const left = list?.firstElementChild?.getBoundingClientRect().left ?? null;
    const was = listLeft.current;
    listLeft.current = left;
    const toggled = paneWas.current !== null && paneWas.current !== paneOpen;
    paneWas.current = paneOpen;
    if (!toggled) return;
    const still = calm();
    if (paneOpen) root?.querySelector(".w-pane:not(.is-gone)")?.animate(still ? [{ opacity: 0 }, { opacity: 1 }] : [{ translate: "100% 0" }, { translate: "0 0" }], { duration: still ? 150 : 280, easing: DRAWER });
    if (!still && list && was !== null && left !== null && Math.abs(was - left) > 1) list.animate([{ translate: `${was - left}px 0` }, { translate: "0 0" }], { duration: 280, easing: DRAWER });
  }, [paneOpen, mode]);
  useEffect(() => {
    const measure = () => void (listLeft.current = app.current?.querySelector(".w-list")?.firstElementChild?.getBoundingClientRect().left ?? null);
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
  const [asked, setAsked] = useState(() => notifyAsked());
  const [notifying, setNotifying] = useState(() => notifyOn());
  // WHY: notifications stay a choice after the first one, from the board's menu, on or off
  const notifyItem: MenuItem | null =
    !("Notification" in window)
      ? null
      : notifying
        ? { label: "Turn notifications off", run: () => void turnOff().then(() => setNotifying(false)) }
        : {
            label: "Turn notifications on",
            run: () =>
              void askToNotify().then((granted) => {
                setAsked(true);
                setNotifying(granted);
                if (granted) void subscribePush(view.id, (subscription) => act("POST", "/push", { subscription })).catch(() => undefined);
                // WHY: a prompt closed without an answer can be asked again, so only a real block is reported
                else if (Notification.permission === "denied") toast("Your browser blocks notifications here. Allow them in its settings for this site, then turn them on again.");
              })
          };
  const [welcome, setWelcome] = useState(() => once(`wb:welcome:${view.id}`).value);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(beat);
  }, []);
  useEffect(() => {
    if (!notifyOn()) return;
    void subscribePush(view.id, (subscription) => act("POST", "/push", { subscription })).catch(() => undefined);
  }, [view.id, act]);
  const keepLink = () => {
    markSaved(view.id);
    setSaved(true);
  };

  // WHY: a tick is held back while its Undo shows, so the row reads as done at once but agents never see a done that gets taken back
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [unfold, setUnfold] = useState<ReadonlySet<string>>(() => new Set());
  const [lanes, setLanes] = useState<"state" | "who" | "list">(() => {
    try {
      const kept = localStorage.getItem("wb:lanes");
      return kept === "who" || kept === "list" ? kept : "state";
    } catch {
      return "state";
    }
  });
  const groupBy = (next: "state" | "who" | "list") => {
    setLanes(next);
    try {
      localStorage.setItem("wb:lanes", next);
    } catch {
      void 0;
    }
  };
  // WHY: several tasks can be done, given, moved or stopped at once; Shift or Cmd and a click, or Select in a row's menu, starts picking
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const choose = (id: string) => setChosen((was) => (was.has(id) ? new Set([...was].filter((one) => one !== id)) : new Set(was).add(id)));
  const tasks = useMemo(() => (ticked.size ? view.tasks.map((task) => (ticked.has(task.id) ? { ...task, state: "done" as const, need: undefined, closedAt: task.closedAt ?? now } : task)) : view.tasks), [view.tasks, ticked, now]);

  const kids = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const task of tasks) if (task.parent) map.set(task.parent, [...(map.get(task.parent) ?? []), task]);
    return map;
  }, [tasks]);

  // WHY: picking a face shows only what that one is on, so a person can ask "what is Builder doing" without reading every row
  const [who, setWho] = useState<string | null>(null);
  const me = view.me.id;
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const theirs = (task: TaskRow, id: string) => task.holder?.id === id || task.for?.id === id || (id === me && asks(view, task)) || Boolean(task.plan && tasks.some((kid) => kid.parent === task.id && kid.holder?.id === id));
    return tasks.filter((task) => onList(task) && (!tag || task.list === tag) && (!who || theirs(task, who)) && (!words || task.title.toLowerCase().includes(words)));
  }, [tasks, tag, query, who, me, view]);

  // WHY: the board holds open work and what closed today, so a search also asks the server for older closed tasks
  const [searched, setSearched] = useState<{ words: string; tasks: TaskRow[] }>({ words: "", tasks: [] });
  useEffect(() => {
    const words = query.trim();
    if (!read || words.length < 2) return;
    let live = true;
    const timer = setTimeout(() => void read<{ tasks: TaskRow[] }>(`/tasks?text=${encodeURIComponent(words)}&state=done,failed,stopped`).then((got) => live && setSearched({ words, tasks: got?.tasks.filter((task) => !task.parent) ?? [] })), 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, read]);
  const found = searched.words === query.trim() ? searched.tasks : [];

  const groups = useMemo(() => {
    const out: Record<Group, TaskRow[]> = { needs: [], working: [], next: [], closed: [] };
    for (const task of shown) out[groupOf(task, view)].push(task);
    out.closed.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
    return out;
  }, [shown, view]);

  const order = useMemo(() => [...groups.needs, ...groups.working, ...groups.next, ...(showClosed || mode === "columns" ? groups.closed : [])].map((task) => task.id), [groups, showClosed, mode]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));
      const plain = !typing && !event.metaKey && !event.ctrlKey && !event.altKey && !document.querySelector("dialog[open], .w-pop");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        findInput.current?.focus();
      } else if (plain && event.key.toLowerCase() === "n" && canDo) {
        event.preventDefault();
        callNew();
      } else if (plain && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "j" || event.key === "k") && order.length) {
        event.preventDefault();
        const at = selected ? order.indexOf(selected) : -1;
        const down = event.key === "ArrowDown" || event.key === "j";
        const next = order[at < 0 ? 0 : (at + (down ? 1 : order.length - 1)) % order.length]!;
        go({ task: next });
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-task="${next}"]`)?.focus({ preventScroll: false }));
      } else if (event.key === "Enter" && selected && event.target instanceof HTMLElement && event.target.dataset.task === selected) {
        event.preventDefault();
        document.getElementById("task")?.focus();
      } else if (plain && event.key === "?") {
        event.preventDefault();
        setSheet("keys");
      } else if (event.key === "Escape" && !document.querySelector("dialog[open], .w-pop")) {
        if (chosen.size && !typing) setChosen(new Set());
        else if (typing && event.target instanceof HTMLElement) event.target.blur();
        else if (query) setQuery("");
        else go({ task: null });
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [go, query, order, selected, canDo, chosen.size, callNew]);

  // WHY: an open task lies over the right of Columns, so while columns run on under it their edge fades out instead of being cut
  useEffect(() => {
    const box = cols.current;
    if (!box || !selected || mode !== "columns") return;
    const mark = () => box.toggleAttribute("data-more", box.scrollWidth - box.scrollLeft - box.clientWidth > 1);
    mark();
    box.addEventListener("scroll", mark, { passive: true });
    const watch = new ResizeObserver(mark);
    watch.observe(box);
    return () => {
      box.removeEventListener("scroll", mark);
      watch.disconnect();
      box.removeAttribute("data-more");
    };
  }, [selected, mode]);

  const lineFor = (member: MemberRow): string => {
    const held = tasks.filter((task) => !task.plan && task.holder?.id === member.id && task.state === "working");
    const todo = tasks.filter((task) => task.for?.id === member.id && task.state === "open").length;
    const needs = member.id === view.me.id ? tasks.filter((task) => onList(task) && asks(view, task)).length : 0;
    const parts = [needs ? `${needs} need${needs === 1 ? "s" : ""} you` : "", held.length ? (held.length === 1 ? `Working on ${held[0]!.title}` : `Working on ${held[0]!.title}, and ${held.length - 1} more`) : "", todo ? `${todo} to do` : ""].filter(Boolean);
    return parts.join(", ") || (member.kind === "agent" && member.live ? "Ready for tasks" : "Nothing assigned");
  };
  const crew = [view.members.find((member) => member.you) ?? view.me, ...view.members.filter((member) => !member.you && member.status === "active").sort((a, b) => Number(b.kind === "agent" && b.live) - Number(a.kind === "agent" && a.live))]
    .slice(0, 8)
    .map((member) => ({ member, line: lineFor(member) }));
  const picked = who ? crew.find((one) => one.member.id === who) : undefined;
  // WHY: lanes run in the order work moves, Up next to Done; by who or by list, they hold only open work, so dragging between them gives or moves it
  const openShown = shown.filter((task) => groupOf(task, view) !== "closed");
  // WHY: by who, a task sits in its holder's or person's lane, and anything with no lane of its own (left for people, or for someone who only views) sits under Anyone rather than nowhere
  const laned = new Set(view.members.filter((member) => member.status === "active" && member.role !== "view").map((member) => member.id));
  const whoLane = (task: TaskRow) => { const id = (task.holder ?? task.for)?.id; return id && laned.has(id) ? id : "anyone"; };
  const laneList: { id: string; title: string; lead?: ReactNode; tasks: TaskRow[]; empty: string }[] =
    lanes === "who"
      ? [
          { id: "anyone", title: "Anyone", tasks: openShown.filter((task) => whoLane(task) === "anyone"), empty: "Nothing for anyone" },
          ...view.members
            .filter((member) => member.status === "active" && member.role !== "view")
            .map((member) => ({ id: member.id, title: member.you ? "You" : member.name, lead: <Face who={member} size="sm" tip={false} />, tasks: openShown.filter((task) => (task.holder ?? task.for)?.id === member.id), empty: "Nothing assigned" }))
        ]
      : lanes === "list"
        ? view.lists.map((list) => ({ id: list.id, title: list.name, lead: <Dot tint={list.tint} />, tasks: openShown.filter((task) => task.list === list.id), empty: "Nothing open" }))
        : (["next", "working", "needs", "closed"] as Group[]).map((group) => ({ id: group, title: group === "closed" ? "Done" : TITLES[group], tasks: groups[group], empty: EMPTY[group] }));
  const total = view.lists.reduce((sum, list) => sum + list.open, 0);
  // WHY: General is where tasks land when no list is named, so it stays out of the way while it holds nothing; past eight lists the rest wait in one menu instead of wrapping over the board
  const listed = view.lists.filter((list) => list.id !== "general" || list.open > 0 || tag === "general");
  const chips = [...listed.slice(0, LIST_CHIPS), ...listed.slice(LIST_CHIPS).filter((list) => list.id === tag)];
  const moreLists = listed.slice(LIST_CHIPS).filter((list) => list.id !== tag);
  const fresh = view.tasks.length === 0 && !query;
  // WHY: a board with nothing open or closed today can still have older history, and once it's shown it can be searched
  const bare = fresh && !earlier?.length;
  // WHY: setup runs in the list until it's done or skipped, even after an agent adds the first task, since the add card, joins and the link strip wait for it there
  const setup = Boolean(stage) && canDo;
  const columns = mode === "columns" && !fresh && !setup;
  // WHY: wider than a phone, Canvas is a board of frames you pan and zoom, with every note at a place of its own; on a phone it stays lanes you swipe between, where a finger scrolls and nothing is dragged
  const canvasOn = columns && !phone;
  // WHY: a phone opens the lanes on what needs this person when anything does, rather than on Up next two swipes away; only on opening, so nothing moves while someone reads
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || !phone || !columns) return;
    landed.current = true;
    if (lanes === "state" && groups.needs.length) cols.current?.querySelector<HTMLElement>('[data-lane="needs"]')?.scrollIntoView({ inline: "start", block: "nearest" });
  }, [phone, columns, lanes, groups.needs.length]);
  const holding = useRef({ from: null as { x: number; y: number } | null, ghost: null as HTMLElement | null, over: null as HTMLElement | null, moved: false });
  const frames = layout(laneList, lanes, { ...view.frames, ...dropped.frames }, dropped.notes);
  const canvas = useCanvas(cols, canvasOn, frames, lanes);
  const cvTop = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | null>(null);
  // WHY: the board keeps clear of the floating panel; its words box growing while you type doesn't count, so typing never moves the board
  useLayoutEffect(() => {
    const panel = cvTop.current;
    if (!canvasOn || !panel) return;
    const camera = canvas.camera;
    const measure = () => camera.keepClear(Math.round(panel.offsetHeight - (panel.querySelector<HTMLElement>(".w-new-more")?.offsetHeight ?? 0)) + 12);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(panel);
    return () => {
      watch.disconnect();
      camera.keepClear(0);
    };
  }, [canvasOn, canvas.camera]);
  useEffect(() => {
    const id = reveal.current;
    if (!id || !canvasOn) return;
    for (const frame of frames) {
      const spot = frame.spots.get(id);
      if (!spot) continue;
      canvas.camera.show({ x: frame.x + NOTE.pad + spot.x, y: frame.y + NOTE.pad + spot.y, w: NOTE.w, h: NOTE.h });
      reveal.current = null;
      return;
    }
  }, [frames, canvasOn, canvas.camera]);
  // The board hears when this canvas is showing and in front, so other people's pointers come only then
  useEffect(() => {
    if (!presence) return;
    const say = () => presence.look(canvasOn && document.visibilityState === "visible");
    say();
    document.addEventListener("visibilitychange", say);
    return () => {
      document.removeEventListener("visibilitychange", say);
      presence.look(false);
    };
  }, [presence, canvasOn]);
  const link = secret ? `${location.origin}/b/${view.id}#${secret}` : "";
  const manage = view.me.role === "manage";

  // WHY: one box says everything a new task needs: @name gives it, #list files it, and words past the first line become its first post
  const [giveTo, setGiveTo] = useState<string | null>(null);
  const [addList, setAddList] = useState<string | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const people = view.members.filter((member) => member.status === "active" && member.role !== "view");
  const parsed = useMemo(() => parseAdd(title, people, view.lists), [title, people, view.lists]);
  const target = { for: giveTo ?? parsed.who, list: addList ?? parsed.list ?? tag };
  const typing = title.trim() !== "";
  const giving = target.for ? view.members.find((member) => member.id === target.for) : undefined;
  const openTasks = view.tasks.filter((task) => !task.parent && !["done", "failed", "stopped"].includes(task.state));

  async function add(event?: FormEvent) {
    event?.preventDefault();
    const typed = title;
    if (!parsed.head) return;
    setTitle("");
    const made = await act<{ id?: string }>("POST", "/tasks", { title: parsed.head, ...(target.list ? { list: target.list } : {}), ...(target.for ? { for: target.for } : {}), ...(after ? { blocked_by: [after] } : {}), ...(parsed.body ? { text: parsed.body } : {}) });
    if (!made) return setTitle((current) => current || typed);
    if (made.id) reveal.current = made.id;
    setGiveTo(null);
    setAddList(null);
    setAfter(null);
    // WHY: after Add the words box keeps the focus for the next task; on a touch screen it lets go, so the keyboard closes
    if (!matchMedia("(pointer: coarse)").matches) addInput.current?.focus();
  }

  async function loadEarlier() {
    const all: TaskRow[] = [];
    let page: string | undefined;
    for (let turn = 0; turn < 10; turn++) {
      // WHY: reading older pages changes nothing, so it doesn't refetch the whole board after each one
      const got = read ? await read<{ tasks: TaskRow[]; next_page?: string }>(`/tasks?state=done,failed,stopped${page ? `&page=${page}` : ""}`) : null;
      // WHY: a first page that didn't come is a failure, not an empty history, so the button stays to try again
      if (!got && !turn) return void toast("Whiteboard didn't answer. Try again in a moment.");
      if (!got) break;
      all.push(...got.tasks);
      if (!got.next_page) break;
      page = got.next_page;
    }
    const today = new Set(view.tasks.map((task) => task.id));
    setEarlier(all.filter((task) => !today.has(task.id) && !task.parent).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)));
  }

  const others = known().filter((board) => board.id !== view.id);
  const boardMenu: (MenuItem | "line")[] = [
    ...(manage ? [{ label: "Rename board", run: () => setNaming("board") }] : []),
    ...(others.length ? ([...(manage ? ["line" as const] : []), ...others.slice(0, 6).map((board) => ({ label: board.title || "Untitled board", run: () => go({ board: board.id }) }))] as (MenuItem | "line")[]) : []),
    ...(manage || others.length ? ["line" as const] : []),
    { label: "New board", run: () => go({ fresh: true }) }
  ];
  // WHY: the link is the only way back in, so it counts as kept only once it really is on the clipboard
  const copyLink = async () => {
    if (!(await copy(link, LINK_NOT_COPIED))) return;
    keepLink();
    toast("Your link is on your clipboard. Keep it somewhere safe.");
  };
  const laneItems: MenuItem[] = [
    { label: "By state", on: lanes === "state", run: () => groupBy("state") },
    { label: "By who", on: lanes === "who", run: () => groupBy("who") },
    ...(view.lists.length > 1 ? [{ label: "By list", on: lanes === "list", run: () => groupBy("list") }] : [])
  ];
  const moreMenu: (MenuItem | "line")[] = [
    { label: "Copy your link", hint: "Your way back in", run: () => void copyLink() }, { label: "Open on your phone", phone: false, run: () => setSheet("phone") },
    ...(notifyItem ? [notifyItem] : []),
    ...(canDo && view.lists.length < 2 ? [{ label: "New list", run: () => setNaming("list") }] : []),
    // WHY: with one list there's no list to pick, so its sharing and fields are reached from here
    ...(view.lists.length < 2 && view.lists[0]?.level === "manage" ? [{ label: `Sharing and fields for ${view.lists[0].name}`, run: () => setListSheet(view.lists[0]!.id) }] : []),
    ...(setup ? [] : [{ label: mode === "columns" ? "Show as a list" : "Show as a canvas", phone: true, run: () => go({ mode: mode === "columns" ? "list" : "columns" }) }]),
    // WHY: on a phone the header has no room for the lanes choice beside the board's name, so it sits here with the view
    ...(columns ? laneItems.map((item) => ({ ...item, phone: true })) : []),
    {
      label: "Copy board as Markdown",
      run: () =>
        void copyFetched(fetch(`/b/${view.id}.md`, { headers: { Authorization: `Bearer ${personToken(view.id, secret ?? "")}` } }).then((response) => (response.ok ? response.text() : Promise.reject(new Error("refused")))))
          .then((done) => toast(done ? "The board is on your clipboard as Markdown." : "Your browser didn't let Whiteboard copy the board."))
          .catch(() => toast("Couldn't get the board to copy. Try again."))
    },
    ...(manage
      ? ([
          "line",
          { label: "Review agents' work", on: view.review, run: () => void act("PATCH", "/board", { review: !view.review }) },
          { label: "Confirm agents' tasks", on: view.confirm, run: () => void act("PATCH", "/board", { confirm: !view.confirm }) },
          { label: view.paused ? "Let agents work again" : "Pause all agents", run: () => void act("PATCH", "/board", { paused: !view.paused }) },
          "line" as const,
          { label: "Keyboard shortcuts", hint: "?", phone: false, run: () => setSheet("keys") }, "line" as const,
          { label: "Delete board", danger: true, run: () => ask({ title: "Delete this board?", text: `"${view.title}" and everything on it will be deleted for everyone. You can't undo this.`, yes: "Delete board", run: () => void act("DELETE", "/board").then((ok) => ok && go({ home: true })) }) }
        ] as (MenuItem | "line")[])
      : [])
  ];

  // WHY: a done is held for Undo before it's sent, so what waits on it (a dropped note's place) hears whether it landed only then
  function tick(task: TaskRow): Promise<boolean> {
    setTicked((held) => new Set(held).add(task.id));
    const untick = () =>
      setTicked((held) => {
        const left = new Set(held);
        left.delete(task.id);
        return left;
      });
    return new Promise((sent) =>
      toast(
        `"${task.title}" is done.`,
        {
          label: "Undo",
          run: () => {
            untick();
            sent(false);
          }
        },
        () =>
          void act("POST", `/tasks/${task.id}/decide`, { answer: "done" }).then((ok) => {
            untick();
            sent(Boolean(ok));
          })
      )
    );
  }

  async function bulk(may: (task: TaskRow) => boolean, run: (task: TaskRow) => Promise<unknown>) {
    // WHY: an offer waiting for someone else's decision is left as it is, like any other task this person can't change
    const fits = (task: TaskRow) => may(task) && !locked(view, task);
    const these = tasks.filter((task) => chosen.has(task.id));
    const doable = these.filter(fits);
    for (const task of doable) await run(task);
    setChosen(new Set());
    if (doable.length < these.length) toast(`${many(these.length - doable.length, "task", "tasks")} couldn't be changed.`);
  }

  const decide = (task: TaskRow, answer: string, extra: object = {}) => void act("POST", `/tasks/${task.id}/decide`, { answer, ...extra });
  const stop = (task: TaskRow) => ask({ title: `Stop "${task.title}"?`, text: `${task.holder && task.holder.id !== view.me.id ? `${task.holder.name} will stop working on it. ` : ""}${task.plan ? "Its steps will stop too. " : ""}You can reopen it later.`, yes: "Stop", run: () => decide(task, "stop") });
  // WHY: giving a task back to anyone is a choice beside each name, as it is in the task itself
  const giveItems = (task: TaskRow): MenuItem[] => [
    { label: "Anyone", lead: <Anyone />, on: !task.for, run: () => void act("PATCH", `/tasks/${task.id}`, { for: "" }) },
    ...view.members
      .filter((member) => member.status === "active" && member.role !== "view")
      .map((member) => ({ label: member.name, lead: <Face who={member} size="sm" tip={false} />, hint: member.you ? "You" : member.kind === "agent" ? "Agent" : "", on: task.for?.id === member.id, run: () => void act("PATCH", `/tasks/${task.id}`, { for: member.id }) }))
  ];
  const rowMenu = (task: TaskRow, tickable: boolean): (MenuItem | "line")[] => [
    { label: "Open", run: () => go({ task: task.id }) },
    { label: chosen.has(task.id) ? "Unselect" : "Select", run: () => choose(task.id) },
    ...(tickable ? [{ label: "Mark done", run: () => tick(task) }] : []),
    { label: "Copy link", run: () => void copyText(`${location.origin}/b/${view.id}/t/${task.id}`).then((done) => toast(done ? "The link is on your clipboard." : "Your browser didn't let Whiteboard copy the link.")) },
    ...(view.lists.length > 1 && !task.parent && !locked(view, task) ? (["line", ...view.lists.map((list) => ({ label: `Move to ${list.name}`, lead: <Dot tint={list.tint} />, on: list.id === task.list, run: () => void act("PATCH", `/tasks/${task.id}`, { list: list.id }) }))] as (MenuItem | "line")[]) : []),
    ...(task.state !== "done" && task.state !== "failed" && task.state !== "stopped" && !locked(view, task) ? (["line", { label: task.plan ? "Stop plan" : "Stop task", danger: true, run: () => stop(task) }] as (MenuItem | "line")[]) : [])
  ];
  // WHY: what a row asks of a person is answered on the row itself; only a question with no choices, or one too long to read in a menu, opens the task
  const rowAction = (task: TaskRow, action: string) => {
    if (task.need === "ok") return <button type="button" className="small w-act" onClick={() => decide(task, "ok")}>{action}</button>;
    if (task.need === "offer") return <button type="button" className="small w-act" onClick={() => decide(task, "take")}>{action}</button>;
    if (task.need === "review") return <button type="button" className="small w-act" onClick={() => decide(task, "approve", { version: task.version ?? 0 })}>Approve</button>;
    if (task.need === "answer" && task.choices?.length)
      return <Menu label={`Answer "${task.title}"`} className="small w-act" align="right" items={task.choices.map((choice) => ({ label: choice, run: () => decide(task, "answer", { text: choice }) }))} button={action} />;
    return (
      <button type="button" className="small w-act" onClick={() => go({ task: task.id })}>
        {action}
      </button>
    );
  };

  // WHY: on a phone a row slides right under the thumb to mark it done, like a native list; it follows the finger 1:1, and a short or slow drag springs back
  const swipe = (task: TaskRow) => {
    let start: { x: number; y: number; at: number } | null = null;
    let sliding = false;
    const slab = (wrap: HTMLElement) => wrap.querySelector<HTMLElement>(".w-task.is-row");
    const reset = (wrap: HTMLElement) => {
      const element = slab(wrap);
      if (element) {
        element.style.transition = "transform 240ms var(--ease-out)";
        element.style.transform = "";
      }
      wrap.removeAttribute("data-swipe");
    };
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch" || chosen.size) return;
        start = { x: event.clientX, y: event.clientY, at: event.timeStamp };
        sliding = false;
      },
      onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (!sliding) {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (start = null);
          if (dx < 10 || Math.abs(dx) < Math.abs(dy)) return;
          sliding = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.setAttribute("data-swipe", "");
        }
        const element = slab(event.currentTarget);
        if (!element) return;
        element.style.transition = "none";
        element.style.transform = `translateX(${Math.max(0, dx)}px)`;
        event.currentTarget.toggleAttribute("data-armed", dx > event.currentTarget.offsetWidth * 0.35);
      },
      onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!start || !sliding) return void (start = null);
        const dx = event.clientX - start.x;
        const fast = dx / Math.max(1, event.timeStamp - start.at) > 0.6;
        const wrap = event.currentTarget;
        start = null;
        if (dx > wrap.offsetWidth * 0.35 || (fast && dx > 40)) {
          const element = slab(wrap);
          if (element) {
            element.style.transition = "transform 200ms var(--ease-out)";
            element.style.transform = "translateX(100%)";
          }
          setTimeout(() => (reset(wrap), tick(task)), 200);
        } else reset(wrap);
        wrap.removeAttribute("data-armed");
      },
      onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => {
        start = null;
        reset(event.currentTarget);
      },
      onClickCapture: (event: ReactMouseEvent<HTMLDivElement>) => {
        if (!sliding) return;
        sliding = false;
        event.preventDefault();
        event.stopPropagation();
      }
    };
  };

  // WHY: a person ticks done what nobody else is working on, and what doesn't wait on them
  const tickable = (task: TaskRow) => canDo && !task.plan && !task.need && (task.state === "open" || (task.state === "working" && (!task.holder || task.holder.id === view.me.id)));
  const row = (task: TaskRow, toggle?: () => void, unfolded = false) => {
    const action = actionOf(task);
    const inPlan = task.parent ? tasks.find((one) => one.id === task.parent) : undefined;
    const children = kids.get(task.id) ?? [];
    const canTick = tickable(task);
    const open = !["done", "failed", "stopped"].includes(task.state);
    return (
      <div
        className={`w-row-wrap${canTick ? " can-swipe" : ""}`}
        key={task.id}
        data-glide={task.id}
        {...(canTick ? swipe(task) : {})}
        onContextMenu={(event) => {
          const more = event.currentTarget.querySelector<HTMLButtonElement>(".w-row-more button");
          if (!more || (event.target instanceof HTMLElement && event.target.closest("button, input"))) return;
          event.preventDefault();
          more.click();
        }}
      >
      <div className={`w-task is-row${task.id === selected ? " is-sel" : ""}${chosen.has(task.id) ? " is-chosen" : ""}`}>
        <Ring state={task.state} need={task.need} label={task.plan ? `Plan, ${task.plan.done} of ${task.plan.total} done` : undefined} {...(task.plan ? { fill: task.plan.done / task.plan.total } : {})} />
        <div className="w-t">
          <a
            data-task={task.id}
            className="w-go"
            href={`/b/${view.id}/t/${task.id}`}
            aria-current={task.id === selected ? "true" : undefined}
            onClick={(event) => {
              event.preventDefault();
              if (canDo && (chosen.size || event.shiftKey || event.metaKey || event.ctrlKey)) return choose(task.id);
              go({ task: task.id });
            }}
          >
            <strong>{task.title}</strong>
          </a>
          {task.plan ? (
            <div style={{ maxWidth: 288, margin: "8px 0 4px" }}>
              <Bar plan={task.plan} kids={children} />
            </div>
          ) : (
            <span>{inPlan && onList(task) && !unfold.has(inPlan.id) ? `In ${inPlan.title}. ${lineOf(task, view)}` : lineOf(task, view)}</span>
          )}
        </div>
        {task.show && (
          <a className="w-shown" href={"url" in task.show ? task.show.url : `/b/${view.id}/t/${task.id}`} target={"url" in task.show ? "_blank" : undefined} rel="noopener noreferrer" data-tip={"url" in task.show ? new URL(task.show.url).host : task.show.file.name} aria-label={`Open the outcome of "${task.title}"`} onClick={(event) => !("url" in task.show!) && (event.preventDefault(), go({ task: task.id }))}>
            <Icon name="link" size={16} />
          </a>
        )}
        {toggle && (
          <button type="button" className="icon ghost small w-unfold" aria-expanded={unfolded} aria-label={unfolded ? `Hide the steps of "${task.title}"` : `Show the steps of "${task.title}"`} onClick={toggle}>
            <Icon name={unfolded ? "down" : "right"} size={16} />
          </button>
        )}
        {task.plan ? (
          <span className="w-when">
            {task.plan.done} of {task.plan.total}
          </span>
        ) : task.closedAt ? (
          <span className="w-when w-hide-phone">{when(task.closedAt)}</span>
        ) : task.due ? (
          <span className="w-when w-hide-phone">{due(task.due)}</span>
        ) : task.priority === "high" ? (
          <span className="w-when w-hide-phone">High</span>
        ) : null}
        {action && asks(view, task) && rowAction(task, action)}
        {canDo && (
          <span className={`w-hovers${action ? " is-quiet" : ""}`}>
            {open && !task.plan && !locked(view, task) && <Menu label={`Give "${task.title}" to`} className="icon ghost" align="right" tip="Give" items={giveItems(task)} button={<Icon name="give" size={16} />} />}
            <span className="w-row-more">
              <Menu label={`More for "${task.title}"`} className="icon ghost" align="right" tip="More" items={rowMenu(task, canTick)} button={<Icon name="dots" size={16} />} />
            </span>
          </span>
        )}
        {faces(task, children) ?? (action && canDo ? <span className="w-face is-empty" aria-hidden="true" /> : null)}
      </div>
      {canTick && <button type="button" className="w-check" aria-label={`Mark "${task.title}" done`} data-tip="Done" onClick={() => tick(task)} />}
      </div>
    );
  };

  // WHY: when one worker has every row in a group, its heading says so once instead of every row repeating the same face
  const soleWorker = (list: TaskRow[]) => {
    const ids = new Set(list.map((task) => (task.holder ?? task.for)?.id ?? ""));
    const only = list[0]?.holder ?? list[0]?.for;
    return list.length > 1 && ids.size === 1 && only ? only : null;
  };
  const section = (group: Group) => {
    const list = groups[group];
    const sole = soleWorker(list);
    return (
      list.length > 0 && (
        <section key={group}>
          <h2 className="w-group" data-glide={`group-${group}`}>
            <b>{TITLES[group]}</b>
            {list.length}
            {sole && (
              <span className="w-group-who">
                <Face who={sole} size="sm" tip={false} />
                {sole.name}
              </span>
            )}
          </h2>
          <div className={`w-tasks${list.length > 8 ? " is-compact" : ""}`}>{list.map((task) => plan(task))}</div>
        </section>
      )
    );
  };

  // WHY: a plan opens in place on the list, its steps ordered by what is moving, so following a plan never leaves the board
  const MOVING: Record<string, number> = { working: 0, "needs-person": 1, open: 2, blocked: 3, done: 4, failed: 5, stopped: 6 };
  const plan = (task: TaskRow) => {
    if (!task.plan) return row(task);
    const steps = [...(kids.get(task.id) ?? [])].sort((a, b) => (MOVING[a.state] ?? 9) - (MOVING[b.state] ?? 9) || a.n - b.n);
    const unfolded = unfold.has(task.id);
    return (
      <div key={task.id} className={`w-plan${unfolded ? " is-open" : ""}`}>
        {row(task, () => setUnfold((open) => (open.has(task.id) ? new Set([...open].filter((id) => id !== task.id)) : new Set(open).add(task.id))), unfolded)}
        {unfolded && <div className="w-plan-steps">{steps.map((step) => row(step))}</div>}
      </div>
    );
  };

  const closedCount = [view.closed.done && `${view.closed.done} done`, view.closed.failed && `${view.closed.failed} failed`, view.closed.stopped && `${view.closed.stopped} stopped`].filter(Boolean).join(", ");

  // WHY: a card dropped on a lane does what the lane means, and only where that works: Working starts it, Up next moves it back, Done marks it done, a person's lane gives it, a list's lane moves it. A lane that can't take it says why
  const dropOf = (task: TaskRow, lane: string): (() => unknown) | string | null => {
    if (locked(view, task) && lane !== (lanes === "who" ? whoLane(task) : lanes === "list" ? task.list : groupOf(task, view))) return `This is waiting for ${task.owner?.name ?? "a person"}.`;
    if (lanes === "who") return task.plan ? "Give a plan's steps one at a time." : lane === whoLane(task) ? null : () => act("PATCH", `/tasks/${task.id}`, { for: lane === "anyone" ? "" : lane });
    if (lanes === "list") return task.parent ? "A step stays on its plan's list." : lane === task.list ? null : () => act("PATCH", `/tasks/${task.id}`, { list: lane });
    if (lane === groupOf(task, view)) return null;
    if (groupOf(task, view) === "closed") return "Open it and choose Reopen first.";
    if (task.need) return asks(view, task) ? "This is waiting for you. Open it to see what it needs." : `This is waiting for ${task.owner?.name ?? "a person"}.`;
    if (task.plan) return "A plan moves along as its steps do.";
    if (task.state === "blocked" && lane !== "next") return "This waits on another task, so it can't start yet.";
    if (lane === "closed") return tickable(task) ? () => tick(task) : `${task.holder?.name ?? "Someone"} is working on this. Move it back to Up next first.`;
    if (lane === "working") return task.for && task.for.id !== PEOPLE && task.for.id !== view.me.id ? `This is for ${task.for.name}. Give it to yourself first.` : () => act("POST", `/tasks/${task.id}/take`);
    if (lane === "next") return () => act("POST", `/tasks/${task.id}/decide`, { answer: "release" });
    return "Tasks show up here when they need you.";
  };
  const place = (task: TaskRow, lane: string, at: { x: number; y: number }) => {
    const key = `${lanes}:${lane}`;
    if (!LANE_KEY.test(key)) return () => undefined;
    const snap = (value: number) => Math.min(LIMITS.placeMost, Math.max(0, Math.round(value / 8) * 8));
    // WHY: a note moved out of its slot in this lane leaves the slot empty, so the notes after it stay where they are
    const before = dropped.notes[task.id] ?? task.place;
    const stays = laneList.find((one) => one.id === lane)?.tasks.some((one) => one.id === task.id);
    const to: Place = { lane: key, x: snap(at.x), y: snap(at.y), ...(stays && (before?.lane !== key || before.gap) ? { gap: true as const } : {}) };
    flushSync(() => setDropped((was) => ({ ...was, notes: { ...was.notes, [task.id]: to } })));
    const drawn = () => setDropped((was) => ({ ...was, notes: Object.fromEntries(Object.entries(was.notes).filter(([id]) => id !== task.id)) }));
    return (keep: boolean) => (keep ? void act("PATCH", `/tasks/${task.id}`, { place: to }).then(drawn) : drawn());
  };
  const moveFrame = (key: string, at: Spot) => {
    const snap = (value: number) => Math.min(LIMITS.placeMost, Math.max(-LIMITS.placeMost, Math.round(value / 8) * 8));
    const to = { x: snap(at.x), y: snap(at.y) };
    flushSync(() => setDropped((was) => ({ ...was, frames: { ...was.frames, [key]: to } })));
    void act("PATCH", "/frames", { lane: key, ...to }).then(() => setDropped((was) => ({ ...was, frames: Object.fromEntries(Object.entries(was.frames).filter(([lane]) => lane !== key)) })));
  };
  // A frame is moved by its name: it follows the pointer, and where it is let go is kept for everyone
  const lift = (frame: Frame) => ({
    "data-lift": "",
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || tool !== "select") return;
      // WHY: a name is a small thing to hold, so it keeps the pointer from the first press and a quick pull can't slip off it
      event.currentTarget.setPointerCapture(event.pointerId);
      lifting.current = { key: frame.key, x: event.clientX, y: event.clientY, moved: false };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const held = lifting.current;
      const box = event.currentTarget.parentElement;
      if (!held || held.key !== frame.key || !box) return;
      const dx = event.clientX - held.x;
      const dy = event.clientY - held.y;
      if (!held.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        held.moved = true;
        held.box = box;
        box.dataset.carry = "drag";
      }
      box.style.translate = `${dx / canvas.camera.z}px ${dy / canvas.camera.z}px`;
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const held = lifting.current;
      const box = event.currentTarget.parentElement;
      lifting.current = null;
      if (!held?.moved || !box) return;
      moveFrame(frame.key, { x: frame.x + (event.clientX - held.x) / canvas.camera.z, y: frame.y + (event.clientY - held.y) / canvas.camera.z });
      // WHY: the frame is already where it was let go, so it must not glide there from where it started
      box.style.translate = "";
      void box.offsetWidth;
      delete box.dataset.carry;
    },
    onPointerCancel: dropFrame
  });
  const carry = useCarry(canvas.camera, frames, dropOf, place, toast);
  const strayed = Object.keys(view.frames ?? {}).filter((lane) => lane.startsWith(`${lanes}:`));
  const untidy = view.tasks.filter((task) => task.place?.lane.startsWith(`${lanes}:`));
  const tidy = async () => {
    for (const lane of strayed) await act("PATCH", "/frames", { lane });
    for (const task of untidy) await act("PATCH", `/tasks/${task.id}`, { place: null });
  };
  const bar = (task: TaskRow) => {
    if (["done", "failed", "stopped"].includes(task.state) || locked(view, task)) return null;
    const owner = view.members.find((member) => member.id === (task.for?.id ?? task.holder?.id));
    const list = view.lists.find((one) => one.id === task.list);
    return (
      <div className="w-selbar">
        {!task.plan && (
          <Menu
            label="Who it's for"
            className="w-pick"
            items={giveItems(task)}
            button={
              <>
                {owner ? <Face who={owner} size="sm" tip={false} /> : <Anyone />}
                <span className="w-clip">{owner ? (owner.you ? "You" : owner.name) : "Anyone"}</span>
                <Icon name="down" size={14} />
              </>
            }
          />
        )}
        {view.lists.length > 1 && !task.parent && (
          <Menu
            label="List"
            className="w-pick"
            items={view.lists.map((one) => ({ label: one.name, lead: <Dot tint={one.tint} />, on: one.id === task.list, run: () => void act("PATCH", `/tasks/${task.id}`, { list: one.id }) }))}
            button={
              <>
                <Dot tint={list?.tint ?? "sea"} />
                <span className="w-clip">{listName(view, task.list)}</span>
                <Icon name="down" size={14} />
              </>
            }
          />
        )}
        {(task.state === "open" || task.state === "blocked") && !task.parent && (
          <Menu
            label="When it starts"
            className={`w-pick${task.blockedBy.length ? "" : " is-quiet"}`}
            items={[
              { label: "Starts now", on: !task.blockedBy.length, run: () => void act("PATCH", `/tasks/${task.id}`, { blocked_by: [] }) },
              ...openTasks
                .filter((one) => one.id !== task.id)
                .map((one) => ({ label: `After ${one.title}`, on: task.blockedBy.includes(one.id), run: () => void act("PATCH", `/tasks/${task.id}`, { blocked_by: task.blockedBy.includes(one.id) ? task.blockedBy.filter((id) => id !== one.id) : [...task.blockedBy, one.id] }) }))
            ]}
            button={
              <>
                <span className="w-clip">{task.blockedBy.length === 0 ? "Starts now" : task.blockedBy.length === 1 ? `After ${view.tasks.find((one) => one.id === task.blockedBy[0])?.title ?? "a task"}` : `After ${task.blockedBy.length} tasks`}</span>
                <Icon name="down" size={14} />
              </>
            }
          />
        )}
        {tickable(task) && (
          <button type="button" className="ghost small" onClick={() => tick(task)}>
            Done
          </button>
        )}
        <button type="button" className="ghost small" onClick={() => stop(task)}>
          Stop
        </button>
      </div>
    );
  };

  const panning = canvas.pan(tool === "hand");
  // WHY: this person's pointer goes to the others looking at the canvas as the frame it is over and a spot in it, so it lands in the right place at any zoom. A private list's frame is never named, and with nobody else on the board nothing is sent
  const company = view.members.some((member) => member.kind === "person" && !member.you && member.live);
  const pointed = (event: ReactPointerEvent<HTMLElement>) => {
    panning.onPointerMove(event);
    if (!presence || !company || event.pointerType !== "mouse") return;
    const at = canvas.camera.world(event.clientX, event.clientY);
    const frame = nearest(frames, at);
    const hidden = lanes === "list" && view.lists.find((list) => list.id === frame?.id)?.private;
    const near = (value: number) => Math.max(-LIMITS.placeMost, Math.min(LIMITS.placeMost, Math.round(value)));
    presence.point(frame && !hidden ? { lane: frame.key, x: near(at.x - frame.x), y: near(at.y - frame.y) } : null);
  };

  const drag = (task: TaskRow) => {
    // WHY: the board redraws whenever anyone changes it, so what a held note needs lives past a redraw
    const held = holding.current;
    const laneAt = (x: number, y: number) => document.elementsFromPoint(x, y).map((element) => element.closest<HTMLElement>(".w-col[data-lane]")).find(Boolean) ?? null;
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.pointerType !== "mouse" || event.button !== 0 || !canDo || tool !== "select" || (event.target instanceof HTMLElement && event.target.closest("button"))) return;
        held.from = { x: event.clientX, y: event.clientY };
        held.moved = false;
      },
      onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
        if (!held.from) return;
        const dx = event.clientX - held.from.x;
        const dy = event.clientY - held.from.y;
        if (!held.ghost) {
          if (Math.hypot(dx, dy) < 6) return;
          held.moved = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          const box = event.currentTarget.getBoundingClientRect();
          held.ghost = event.currentTarget.cloneNode(true) as HTMLElement;
          held.ghost.classList.add("is-ghost");
          Object.assign(held.ghost.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, pointerEvents: "none", zIndex: "50" });
          event.currentTarget.closest<HTMLElement>(".wb")?.appendChild(held.ghost);
          event.currentTarget.classList.add("is-lifted");
          // WHY: while a card is held, the lanes it can go to stay as they are and the rest dim, so nobody drops it where nothing would happen
          for (const one of document.querySelectorAll<HTMLElement>(".w-col[data-lane]")) {
            const result = dropOf(task, one.dataset.lane ?? "");
            if (result !== null) one.dataset.drop = typeof result === "function" ? "can" : "no";
          }
        }
        held.ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(1.5deg)`;
        const lane = laneAt(event.clientX, event.clientY);
        if (lane !== held.over) {
          held.over?.removeAttribute("data-over");
          if (lane?.dataset.drop === "can") lane.setAttribute("data-over", "");
          held.over = lane;
        }
      },
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
        const lane = held.over?.dataset.lane;
        for (const one of document.querySelectorAll<HTMLElement>(".w-col[data-lane]")) {
          one.removeAttribute("data-over");
          one.removeAttribute("data-drop");
        }
        held.ghost?.remove();
        event.currentTarget.classList.remove("is-lifted");
        held.ghost = null;
        held.over = null;
        held.from = null;
        const result = held.moved && lane ? dropOf(task, lane) : null;
        if (typeof result === "string") return toast(result);
        if (typeof result === "function") result();
      },
      onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
        if (!held.moved) return;
        held.moved = false;
        event.preventDefault();
        event.stopPropagation();
      }
    };
  };

  const ticket = (task: TaskRow, placed = false) => {
    const list = view.lists.find((one) => one.id === task.list);
    const action = actionOf(task);
    const children = kids.get(task.id) ?? [];
    return (
      <article key={task.id} className={`w-ticket${task.id === selected ? " is-sel" : ""}`} data-paper={list?.tint ?? "lemon"} data-glide={task.id} onClick={() => go({ task: task.id })} {...(placed ? {} : drag(task))}>
        <div className="w-hd">
          <Ring state={task.state} need={task.need} {...(task.plan ? { fill: task.plan.done / task.plan.total } : {})} />
          <strong>{task.title}</strong>
        </div>
        {task.plan ? (
          <div style={{ margin: "4px 0" }}>
            <Bar plan={task.plan} kids={children} />
          </div>
        ) : (
          <span className="w-ln">{lineOf(task, view)}</span>
        )}
        <footer>
          {view.lists.length > 1 && list && <Dot tint={list.tint} />}
          {view.lists.length > 1 && list?.name}
          <span className="w-grow" />
          {task.plan ? `${task.plan.done} of ${task.plan.total}` : task.closedAt ? <span className="w-when">{clock(task.closedAt)}</span> : task.due ? due(task.due) : task.priority === "high" ? "High" : null}
          {action && canDo && asks(view, task) ? <span className="button small">{action}</span> : placed && task.holder && task.state === "working" && !task.plan ? null : faces(task, children)}
        </footer>
      </article>
    );
  };

  const quiet = view.members
    .filter((member) => member.kind === "agent" && member.status === "active" && !member.live && now - (member.seenAt ?? 0) > QUIET_MS)
    .map((member) => ({ member, waiting: view.tasks.filter((task) => (task.holder?.id === member.id && task.state === "working") || (task.for?.id === member.id && task.state === "open")) }))
    .filter((one) => one.waiting.length > 0);
  const quietNames = quiet.length > 2 ? `${quiet[0]!.member.name}, ${quiet[1]!.member.name} and ${quiet.length - 2} more` : quiet.map(({ member }) => member.name).join(" and ");
  const quietWaiting = [...new Map(quiet.flatMap(({ waiting }) => waiting).map((task) => [task.id, task])).values()];
  const nudge = () => `Carry on with my Whiteboard tasks on "${view.title}". Find what's for you with wb_tasks_find, do it, and wait with wb_task_wait until it says idle. The guide: ${location.origin}/skill.md`;
  const needs = needing(view).length;
  const notices = [
    ...(canDo && !stage && view.members.some((member) => member.status === "pending") ? [<Joins key="joins" view={view} act={act} most={2} onMore={() => go({ sheet: "share" })} />] : []),
    ...(welcome && welcome !== "done"
      ? [
          <div className="w-task w-strip" key="welcome">
            <span className="w-t is-wrap">
              <strong>{welcome} made this board for you</strong>
              <span>Agents start on the tasks they give each other right away. Their questions and finished work wait for you.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small" onClick={() => (once(`wb:welcome:${view.id}`).done(), setWelcome("done"))}>
                Got it
              </button>
            </span>
          </div>
        ]
      : []),
    // WHY: agents that stopped listening share one row, so five of them don't push the board off the screen
    ...(quiet.length
      ? [
          <div className="w-task w-strip" key="quiet">
            <span className="w-faces">
              {quiet.slice(0, 3).map(({ member }) => (
                <Face key={member.id} who={member} tip={false} />
              ))}
            </span>
            <span className="w-t is-wrap">
              <strong>{quietNames} {quiet.length === 1 ? "isn't" : "aren't"} checking for tasks</strong>
              <span>
                {quietWaiting.length === 1 ? `"${quietWaiting[0]!.title}" is waiting for ${quiet.length === 1 ? "it" : "them"}` : `${quietWaiting.length} tasks are waiting for ${quiet.length === 1 ? "it" : "them"}`}. Send {quiet.length === 1 ? "it" : "them"} a prompt to get {quiet.length === 1 ? "it" : "them"} going again.
              </span>
            </span>
            <span className="w-pair">
              <button type="button" className="small" onClick={() => void copyText(nudge()).then((done) => toast(!done ? "Your browser didn't let Whiteboard copy the prompt." : quiet.length === 1 ? `Copied. Send it to ${quiet[0]!.member.name}.` : "Copied. Send it to each of them."))}>
                Copy a prompt
              </button>
            </span>
          </div>
        ]
      : []),
    ...(secret && !stage && !saved
      ? [
          <div className="w-task w-strip" key="save">
            <span className="w-t is-wrap">
              <strong>Save your link</strong>
              <span>It's the only way back into this board, from this device or any other.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small ghost w-hide-phone" onClick={() => setSheet("phone")}>
                Open on your phone
              </button>
              <button type="button" className="small" onClick={() => void copyLink()}>
                Copy link
              </button>
            </span>
          </div>
        ]
      : []),
    ...(!asked && needs > 0 && "Notification" in window
      ? [
          <div className="w-task w-strip" key="notify">
            <span className="w-t is-wrap">
              <strong>Get a notification when something needs you</strong>
              <span>Agents keep working while you're away. Your browser can tell you when one needs you.</span>
            </span>
            <span className="w-pair">
              <button type="button" className="small ghost" onClick={() => (notNow(), setAsked(true))}>
                Not now
              </button>
              <button type="button" className="small" onClick={() =>
                  void askToNotify().then((granted) => {
                    setAsked(true);
                    setNotifying(granted);
                    if (granted) void subscribePush(view.id, (subscription) => act("POST", "/push", { subscription })).catch(() => undefined);
                  })
                }>
                Turn on
              </button>
            </span>
          </div>
        ]
      : [])
  ];

  // WHY: the list's top (search on a phone, the list tabs and faces, and the add card) is the same in both views, so a task is made and found the same way on the canvas
  const top = (
    <>
      {searching && (
        <label className="w-find is-open w-only-phone">
          <Icon name="search" size={16} />
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks" aria-label="Search tasks" enterKeyHint="search" autoCapitalize="none" />
          <button type="button" className="icon ghost" aria-label="Close search" onClick={() => (setQuery(""), setSearching(false))}>
            <Icon name="close" size={16} />
          </button>
        </label>
      )}

      {(naming === "list" || view.lists.length > 1 || (!fresh && crew.length > 1)) && (
        <div className="w-tags">
          {(view.lists.length > 1 || naming === "list") && (
          <button type="button" className={`w-tag${tag ? "" : " is-on"}`} aria-pressed={!tag} onClick={() => setTag(null)}>
            All <i>{total}</i>
          </button>
          )}
          {view.lists.length > 1 &&
            chips.map((list) =>
              naming === "rename" && list.id === tag ? (
                <form
                  key={list.id}
                  className="w-tag w-rename"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = new FormData(event.currentTarget).get("name");
                    setNaming(null);
                    if (typeof name === "string" && name.trim() && name.trim() !== list.name) void act("PATCH", `/lists/${list.id}`, { name: name.trim() });
                  }}
                >
                  <input name="name" defaultValue={list.name} maxLength={LIMITS.listName} aria-label="List name" autoFocus onFocus={(event) => event.currentTarget.select()} onBlur={(event) => event.currentTarget.form?.requestSubmit()} onKeyDown={cancelNaming} />
                </form>
              ) : (
              <button type="button" key={list.id} className={`w-tag${tag === list.id ? " is-on" : ""}`} aria-pressed={tag === list.id} onClick={() => setTag(tag === list.id ? null : list.id)}>
                <Dot tint={list.tint} />
                {list.name}
                {list.private && <Icon name="lock" size={14} />} <i>{list.open}</i>
              </button>
              )
            )}
          {moreLists.length > 0 && (
            <Menu
              label="More lists"
              className="w-tag"
              items={moreLists.map((list) => ({ label: list.name, lead: <Dot tint={list.tint} />, hint: String(list.open), run: () => setTag(list.id) }))}
              button={
                <>
                  {moreLists.length} more
                  <Icon name="down" size={16} />
                </>
              }
            />
          )}
          {canDo && (view.lists.length > 1 || naming === "list") &&
            (naming === "list" ? (
              <form
                className="w-tag w-rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = new FormData(event.currentTarget).get("name");
                  setNaming(null);
                  // WHY: the new list opens at once, so it shows and the next task added goes into it
                  if (typeof name === "string" && name.trim()) void act<{ id: string }>("POST", "/lists", { name: name.trim(), tint: TINTS[view.lists.length % TINTS.length] }).then((made) => made && setTag(made.id));
                }}
              >
                <input name="name" maxLength={LIMITS.listName} placeholder="List name" aria-label="List name" autoFocus onBlur={(event) => event.currentTarget.form?.requestSubmit()} onKeyDown={cancelNaming} />
              </form>
            ) : (
              <button type="button" className="w-tag is-icon" aria-label="New list" data-tip="New list" onClick={() => setNaming("list")}>
                <Icon name="plus" size={16} />
              </button>
            ))}
          {tag && canDo && (
            <Menu
              label="List menu"
              className="w-tag is-icon"
              items={[
                { label: "Rename", run: () => setNaming("rename") },
                // WHY: who sees a list, its fields and its review are for whoever manages it, as the board holds it
                ...(view.lists.find((list) => list.id === tag)?.level === "manage"
                  ? [{ label: "Sharing and fields", run: () => setListSheet(tag) }, { label: "Review finished tasks", on: Boolean(view.lists.find((list) => list.id === tag)?.review), run: () => void act("PATCH", `/lists/${tag}`, { review: !view.lists.find((list) => list.id === tag)?.review }) }]
                  : []),
                "line",
                ...TINTS.map((tint) => ({ label: TINT_NAMES[tint], lead: <Dot tint={tint} />, on: view.lists.find((list) => list.id === tag)?.tint === tint, run: () => void act("PATCH", `/lists/${tag}`, { tint }) })),
                ...(tag !== "general" && manage
                  ? (["line", { label: "Remove this list", danger: true, run: () => ask({ title: `Remove ${listName(view, tag)}?`, text: "Move its tasks to General, or delete them with the list. Agents that can only see this list stop seeing them.", yes: "Delete its tasks too", run: () => void act("DELETE", `/lists/${tag}?tasks=delete`).then(() => setTag(null)), also: { label: "Move to General", run: () => void act("DELETE", `/lists/${tag}`).then(() => setTag(null)) } }) }] as (MenuItem | "line")[])
                  : [])
              ]}
              button={<Icon name="dots" size={16} />}
            />
          )}
          {crew.length > 1 && (
            <span className="w-crew">
              {crew.map(({ member, line }) => (
                <button type="button" key={member.id} className={`w-crew-face${who === member.id ? " is-on" : ""}`} aria-pressed={who === member.id} aria-label={`${member.you ? "You" : member.name}: ${line}`} data-tip={`${member.you ? "You" : member.name}: ${line}`} onClick={() => setWho(who === member.id ? null : member.id)}>
                  <Face who={member} live={member.kind === "agent" && member.live} tip={false} />
                </button>
              ))}
            </span>
          )}
        </div>
      )}
      {picked && (
        <p className="w-meta w-picked-who">
          <span className="w-grow">
            {picked.member.you ? "Yours" : picked.member.name}. {picked.line}
          </span>
          <button type="button" className="ghost small" onClick={() => setWho(null)}>
            Show everyone
          </button>
        </p>
      )}

      {canDo && !stage && (
        // WHY: everything a new task needs sits in one card, as in Construct: the words first, then who it's for, its list and when it starts, which open once there are words to add
        <form onSubmit={add} className={`w-new${typing ? " is-typing" : ""}`}>
          <label className="w-new-row">
            {typing ? <Ring state={after ? "blocked" : "open"} /> : <Icon name="plus" />}
            <textarea
              ref={addInput}
              className="w-bare"
              aria-label="Add a task"
              placeholder={fresh ? "What needs doing?" : tag ? `Add a task to ${listName(view, tag)}` : "Add a task"}
              value={title}
              maxLength={LIMITS.title + LIMITS.post}
              rows={Math.min(6, Math.max(1, title.split("\n").length))}
              enterKeyHint="done"
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (composing(event)) return;
                if (event.key === "Escape" && title) {
                  event.preventDefault();
                  event.stopPropagation();
                  setTitle("");
                  setGiveTo(null);
                  setAddList(null);
                  setAfter(null);
                }
                if (event.key === "Enter" && !event.shiftKey && !composing(event)) {
                  event.preventDefault();
                  void add();
                }
              }}
            />
            {!title && !fresh && <kbd className="w-hide-phone">N</kbd>}
          </label>
          <div className="w-new-more" inert={!typing}>
            <div>
              <div className="w-new-opts">
                <Menu
                  label="Who it's for"
                  className="w-pick"
                  items={[{ label: "Anyone", lead: <Anyone />, on: !target.for, run: () => setGiveTo("") }, ...people.map((member) => ({ label: member.name, lead: <Face who={member} size="sm" tip={false} />, hint: member.you ? "You" : member.kind === "agent" ? "Agent" : "", on: target.for === member.id, run: () => setGiveTo(member.id) }))]}
                  button={
                    <>
                      {giving ? <Face who={giving} size="sm" tip={false} /> : <Anyone />}
                      <span className="w-clip">{giving ? (giving.you ? "You" : giving.name) : "Anyone"}</span>
                      <Icon name="down" size={14} />
                    </>
                  }
                />
                <Menu
                  label="List"
                  className="w-pick"
                  items={[
                    ...view.lists.map((list) => ({ label: list.name, lead: <Dot tint={list.tint} />, on: (target.list ?? "general") === list.id, run: () => setAddList(list.id) })),
                    ...(view.lists.length < LIMITS.lists ? (["line", { label: "New list", lead: <Icon name="plus" size={16} />, run: () => (setAddList(null), setNaming("list")) }] as (MenuItem | "line")[]) : [])
                  ]}
                  button={
                    <>
                      <Dot tint={view.lists.find((list) => list.id === (target.list ?? "general"))?.tint ?? "sea"} />
                      <span className="w-clip">{listName(view, target.list ?? "general")}</span>
                      <Icon name="down" size={14} />
                    </>
                  }
                />
                {openTasks.length > 0 && (
                  <Menu
                    label="When it starts"
                    className={`w-pick${after ? "" : " is-quiet"}`}
                    items={[{ label: "Starts now", on: !after, run: () => setAfter(null) }, ...openTasks.map((task) => ({ label: `After ${task.title}`, on: after === task.id, run: () => setAfter(task.id) }))]}
                    button={
                      <>
                        <span className="w-clip">{after ? `After ${view.tasks.find((task) => task.id === after)?.title ?? "a task"}` : "Starts now"}</span>
                        <Icon name="down" size={14} />
                      </>
                    }
                  />
                )}
                <button type="submit" className="small primary w-new-go" disabled={!parsed.head}>
                  Add
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </>
  );

  return (
    <div ref={app} className={`wb w-app${selected ? " on-task" : ""}${columns ? " is-columns" : ""}`}>
      <Glide watch={[view, tasks, unfold, showClosed]} root={app} />
      <header className="w-top">
        <a
          className="w-brand"
          href="/"
          aria-label="Whiteboard home"
          onClick={(event) => {
            event.preventDefault();
            go({ home: true });
          }}
        >
          <Mark />
        </a>
        {naming === "board" ? (
          <form
            className="w-rename"
            onSubmit={(event) => {
              event.preventDefault();
              const next = new FormData(event.currentTarget).get("title");
              setNaming(null);
              if (typeof next === "string" && next.trim() && next.trim() !== view.title) void act("PATCH", "/board", { title: next.trim() });
            }}
          >
            <input name="title" defaultValue={view.title} maxLength={LIMITS.boardTitle} aria-label="Board name" autoFocus onFocus={(event) => event.currentTarget.select()} onBlur={(event) => event.currentTarget.form?.requestSubmit()} onKeyDown={cancelNaming} />
          </form>
        ) : (
          <Menu
            label="Board"
            className="ghost small w-name"
            items={boardMenu}
            button={
              <>
                <span className="w-clip">{view.title}</span>
                <Icon name="down" size={16} />
              </>
            }
          />
        )}
        {!fresh && !setup && <Segmented className="w-hide-phone" label="View" name="view" value={mode} options={[["list", "List"], ["columns", "Canvas"]]} onChange={(next) => go({ mode: next })} />}
        {columns && (
          <Menu
            label="Group by"
            className="ghost small w-hide-phone"
            items={laneItems}
            button={
              <>
                {lanes === "who" ? "By who" : lanes === "list" ? "By list" : "By state"}
                <Icon name="down" size={16} />
              </>
            }
          />
        )}
        <span className="w-grow" />
        {view.paused &&
          (manage ? (
            <button type="button" className="w-tag is-warn w-hide-phone" data-tip="Let agents work again" onClick={() => void act("PATCH", "/board", { paused: false })}>
              <Icon name="pause" size={16} />
              Agents are paused
            </button>
          ) : (
            <span className="w-tag is-warn w-hide-phone">
              <Icon name="pause" size={16} />
              Agents are paused
            </span>
          ))}
        {!bare && (
          <button type="button" className="icon ghost w-only-phone" aria-label="Search tasks" onClick={() => setSearching(!searching)}>
            <Icon name="search" />
          </button>
        )}
        <label className="w-find w-hide-phone" hidden={bare}>
          <Icon name="search" size={16} />
          <input ref={findInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search or jump to" aria-label="Search tasks" enterKeyHint="search" autoCapitalize="none" onKeyDown={(event) => event.key === "Enter" && !composing(event) && shown[0] && go({ task: shown[0].id })} />
          <kbd>⌘K</kbd>
        </label>
        <button type="button" className="button w-share" aria-label={`Share. ${many(view.members.filter((member) => member.kind === "person").length, "person", "people")} and ${many(view.members.filter((member) => member.kind === "agent").length, "agent", "agents")} on this board`} onClick={() => go({ sheet: "share" })}>
          <span className="w-faces is-stack">
            {[view.me, ...view.members.filter((member) => !member.you && member.status === "active").sort((a, b) => Number(b.live) - Number(a.live))].slice(0, 3).map((member) => (
              <Face key={member.id} who={member} live={member.kind === "agent" && member.live} tip={false} />
            ))}
          </span>
          <span className="w-hide-phone">Share</span>
        </button>
        <Menu label="Board menu" className="icon ghost" align="right" items={moreMenu} button={<Icon name="dots" />} />
      </header>

      <div className="w-body">
        {canvasOn && (
          <Tools
            tool={tool}
            onTool={setTool}
            canDo={canDo}
            onNote={callNew}
            onTidy={() => void tidy()}
            untidy={untidy.length + strayed.length > 0}
            camera={canvas.camera}
          />
        )}
        {canvasOn && (
          <div ref={cvTop} className="w-cv-top">
            {top}
          </div>
        )}
        {columns ? (
          canvasOn ? (
            <main key="columns" className="w-cols is-canvas" ref={cols} data-tool={tool} {...panning} onPointerMove={pointed} onPointerLeave={() => presence?.point(null)}>
              <div className="w-world">
                <div className="w-space">
                  {frames.map((frame, index) => {
                    const lane = laneList[index]!;
                    return (
                      <section className="w-col" key={lane.id} data-lane={lane.id} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
                        <header data-glide={`lane-${lane.id}`} {...(canDo ? lift(frame) : {})}>
                          {lane.lead}
                          <b>{lane.title}</b>
                          {lane.tasks.length}
                        </header>
                        <div className="w-stack">
                          {lane.tasks.length ? (
                            lane.tasks.map((task) => {
                              const spot = frame.spots.get(task.id) ?? { x: 0, y: 0 };
                              return (
                                <div key={task.id} className="w-at" style={{ left: NOTE.pad + spot.x, top: NOTE.pad + spot.y }} {...carry(task, frame, spot, canDo && tool === "select")}>
                                  {ticket(task, true)}
                                  {task.holder && task.state === "working" && !task.plan && <Pin who={task.holder} />}
                                  {task.id === selected && canDo && bar(task)}
                                </div>
                              );
                            })
                          ) : (
                            <p className="w-none">{lane.empty}</p>
                          )}
                        </div>
                      </section>
                    );
                  })}
                  <Arrows frames={frames} tasks={view.tasks} />
                </div>
                {presence && <Cursors camera={canvas.camera} frames={frames} seen={presence.seen} who={(id) => view.members.find((member) => member.id === id)} />}
              </div>
            </main>
          ) : (
            <div className="w-cols-page">
              {top}
              <main key="columns" className={`w-cols${lanes === "state" ? "" : " is-wide"}`} ref={cols} style={lanes === "state" ? undefined : { gridTemplateColumns: `repeat(${laneList.length}, minmax(260px, 1fr))` }}>
                {laneList.map((lane) => (
                  <section className="w-col" key={lane.id} data-lane={lane.id}>
                    <header data-glide={`lane-${lane.id}`}>
                      {lane.lead}
                      <b>{lane.title}</b>
                      {lane.tasks.length}
                    </header>
                    <div className="w-stack">{lane.tasks.length ? lane.tasks.map((task) => ticket(task)) : <p className="w-none">{lane.empty}</p>}</div>
                  </section>
                ))}
              </main>
            </div>
          )
        ) : (
          <main key="list" className="w-list" style={stage ? { paddingTop: 32 } : undefined}>
            {stage && canDo && <Setup view={view} act={act} stage={stage} onStage={toStage} link={link} onCopied={keepLink} onPhone={() => setSheet("phone")} onMore={() => window.open("/agents#other", "_blank", "noopener")} />}

            {top}

            {!stage && (
              <>
                {section("needs")}
                {section("working")}
                {section("next")}
                {!groups.needs.length && !groups.working.length && !groups.next.length && !(query && (groups.closed.length || found.length)) && <p className="w-none">{query ? `Nothing matches "${query}".` : tag ? `Nothing open on ${listName(view, tag)}.` : "Nothing open. Add a task above."}</p>}
                {query.trim() ? (
                  (groups.closed.length > 0 || found.length > 0) && (
                    <section>
                      <h2 className="w-group">
                        <b>Closed</b>
                        {groups.closed.length + found.filter((task) => !groups.closed.some((one) => one.id === task.id)).length}
                      </h2>
                      <div className="w-tasks">{[...groups.closed, ...found.filter((task) => !groups.closed.some((one) => one.id === task.id) && (!tag || task.list === tag))].map((task) => plan(task))}</div>
                    </section>
                  )
                ) : (
                  // WHY: always there, since a board whose last tasks closed before today has no other way back to them
                  <div data-glide="closed">
                    <button type="button" className="ghost small w-fold" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                      <Icon name={showClosed ? "down" : "right"} size={16} />
                      {tag || query ? `${groups.closed.length} closed today` : closedCount ? `${closedCount} today` : "Closed"}
                    </button>
                    {showClosed && (
                      <>
                        <div className="w-tasks w-unfolded" style={{ marginTop: 8 }}>
                          {groups.closed.map((task) => plan(task))}
                          {earlier?.filter((task) => (!tag || task.list === tag) && (!query || task.title.toLowerCase().includes(query.toLowerCase()))).map((task) => row(task))}
                        </div>
                        {!earlier && (
                          <button type="button" className="ghost small w-fold" style={{ marginTop: 4 }} onClick={() => void loadEarlier()}>
                            Show earlier ones
                          </button>
                        )}
                        {earlier && !earlier.length && <p className="w-none">Nothing closed before today.</p>}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </main>
        )}

        {selected && <TaskPane key={selected} view={view} detail={detail} missing={Boolean(missing)} id={selected} act={act} close={() => go({ task: null })} open={(task) => go({ task })} ask={ask} fetcher={fetcher} />}
        {notices.length > 0 && <Notes>{notices}</Notes>}
      </div>

      {chosen.size > 0 && (
        <div className="w-bulk" ref={bulkLeaving} role="toolbar" aria-label={`${chosen.size} selected`}>
          <strong>{chosen.size} selected</strong>
          <span className="w-grow" />
          <button type="button" className="small" onClick={() => bulk((task) => !task.plan && !task.need && ["open", "working", "blocked"].includes(task.state), (task) => act("POST", `/tasks/${task.id}/decide`, { answer: "done" }))}>
            Done
          </button>
          <Menu label="Give the selected tasks to" className="small" up items={[{ label: "Anyone", lead: <Anyone />, run: () => bulk((task) => !task.plan, (task) => act("PATCH", `/tasks/${task.id}`, { for: "" })) }, ...view.members.filter((member) => member.status === "active" && member.role !== "view").map((member) => ({ label: member.name, lead: <Face who={member} size="sm" tip={false} />, run: () => bulk((task) => !task.plan, (task) => act("PATCH", `/tasks/${task.id}`, { for: member.id })) }))]} button="Give" />
          {view.lists.length > 1 && <Menu label="Move the selected tasks to" className="small" up items={view.lists.map((list) => ({ label: list.name, lead: <Dot tint={list.tint} />, run: () => bulk((task) => !task.parent, (task) => act("PATCH", `/tasks/${task.id}`, { list: list.id })) }))} button="Move" />}
          <button type="button" className="small" onClick={() => ask({ title: `Stop ${many(chosen.size, "task", "tasks")}?`, text: "Anyone working on them will stop. You can reopen them later.", yes: "Stop", run: () => bulk((task) => !["done", "failed", "stopped"].includes(task.state), (task) => act("POST", `/tasks/${task.id}/decide`, { answer: "stop" })) })}>
            Stop
          </button>
          <button type="button" className="icon ghost small" aria-label="Clear the selection" onClick={() => setChosen(new Set())}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {listSheet && view.lists.some((list) => list.id === listSheet) && <ListSheet view={view} list={view.lists.find((list) => list.id === listSheet)!} act={act} onClose={() => setListSheet(null)} />}

      {sheet === "phone" && (
        <Sheet label="Open on your phone" onClose={() => (keepLink(), setSheet(null))} narrow>
          <SheetHead title="Open on your phone" onClose={() => (keepLink(), setSheet(null))} />
          <QrCode text={link} />
          <p className="w-dim">Point your phone's camera at this. It opens the board as you, so keep it to yourself.</p>
          <button type="button" onClick={() => void copy(link, LINK_NOT_COPIED).then((done) => done && keepLink())}>
            {copied ? "Copied" : "Copy link instead"}
          </button>
        </Sheet>
      )}
      {sheet === "keys" && (
        <Sheet label="Keyboard shortcuts" onClose={() => setSheet(null)} narrow instant>
          <SheetHead title="Keyboard shortcuts" onClose={() => setSheet(null)} />
          <div>
            {SHORTCUTS.map(([keys, does]) => (
              <div className="w-row" key={keys}>
                <span className="w-grow">{does}</span>
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
