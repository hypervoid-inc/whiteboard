import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { Place, Spot, TaskRow, Who } from "../shared/contract.ts";
import type { LookTint } from "../shared/look.ts";
import { FaceArt, MarkGlyph } from "./face.tsx";

// WHY: the canvas. A lane is a frame, a task is a note of one size, and every place is worked out here from the board's own view: a note a person put somewhere in a frame stays there, and the rest take the free slots of a grid. Nothing is measured on screen, so arrows and cursors know where every note is.

export const NOTE = { w: 220, h: 160, gapX: 14, gapY: 24, pad: 16, label: 28, between: 28 } as const;
export type Tool = "select" | "hand";

export interface Frame {
  id: string;
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  spots: Map<string, Spot>;
}

function arrange(tasks: TaskRow[], key: string, held: Record<string, Place>) {
  const cols = Math.min(3, Math.max(1, Math.ceil(tasks.length / 6)));
  const spots = new Map<string, Spot>();
  const taken: Spot[] = [];
  const at = (slot: number): Spot => ({ x: (slot % cols) * (NOTE.w + NOTE.gapX), y: Math.floor(slot / cols) * (NOTE.h + NOTE.gapY) });
  const loose: [TaskRow, number][] = [];
  let slots = 0;
  // WHY: the notes nobody placed stand in the lane's order, one to a slot. A note moved out of its slot leaves the slot empty (its place says gap), so moving one note never shuffles the rest; a note that came from another frame takes no slot at all
  for (const task of tasks) {
    const place = held[task.id] ?? task.place;
    const here = place?.lane === key ? place : undefined;
    if (here) {
      spots.set(task.id, { x: here.x, y: here.y });
      taken.push(here);
    } else loose.push([task, slots]);
    if (!here || here.gap) slots++;
  }
  // WHY: a note in a slot steps aside only when a placed note has landed mostly on top of it, to the first slot that touches nothing
  const covered = (spot: Spot) => taken.some((one) => Math.abs(one.x - spot.x) < NOTE.w / 2 && Math.abs(one.y - spot.y) < NOTE.h / 2);
  const touched = (spot: Spot) => [...spots.values()].some((one) => Math.abs(one.x - spot.x) < NOTE.w + 4 && Math.abs(one.y - spot.y) < NOTE.h + 4);
  const aside: TaskRow[] = [];
  for (const [task, slot] of loose) {
    if (covered(at(slot))) aside.push(task);
    else spots.set(task.id, at(slot));
  }
  let free = 0;
  for (const task of aside) {
    while (touched(at(free))) free++;
    spots.set(task.id, at(free));
  }
  // WHY: a frame is as big as its own notes need and never smaller than a column three notes tall, so a lane with little in it is still easy to drop on. It grows under a note while that note is held, so it needs no spare room
  let w = cols * (NOTE.w + NOTE.gapX) - NOTE.gapX;
  let h = 3 * (NOTE.h + NOTE.gapY) - NOTE.gapY;
  for (const spot of spots.values()) {
    w = Math.max(w, spot.x + NOTE.w);
    h = Math.max(h, spot.y + NOTE.h);
  }
  return { spots, w, h };
}

// WHY: frames stand in a row until a person moves one. A moved frame keeps its slot in the row, so moving one never shifts the rest. moved and held are what the board has saved plus what this person has just let go of, drawn before the board answers
export function layout(lanes: { id: string; tasks: TaskRow[] }[], mode: string, moved: Record<string, Spot> = {}, held: Record<string, Place> = {}) {
  const frames: Frame[] = [];
  let x = 0;
  for (const lane of lanes) {
    const key = `${mode}:${lane.id}`;
    const made = arrange(lane.tasks, key, held);
    const at = moved[key];
    frames.push({ id: lane.id, key, x: at?.x ?? x, y: at?.y ?? 0, w: made.w + NOTE.pad * 2, h: made.h + NOTE.pad * 2, spots: made.spots });
    x += made.w + NOTE.pad * 2 + NOTE.between;
  }
  return frames;
}

// The frame a spot on the board is over, or failing that the nearest one
export function nearest(frames: Frame[], at: Spot): Frame | undefined {
  const away = (frame: Frame) => Math.hypot(Math.max(frame.x - at.x, 0, at.x - frame.x - frame.w), Math.max(frame.y - at.y, 0, at.y - frame.y - frame.h));
  return frames.reduce<Frame | undefined>((best, frame) => (!best || away(frame) < away(best) ? frame : best), undefined);
}

type Box = { x: number; y: number; w: number; h: number };

// Where a line from the middle of one box towards another point leaves the box
function edge(box: Box, towards: { x: number; y: number }, out: number) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = towards.x - cx;
  const dy = towards.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const t = Math.min(dx ? (box.w / 2 + out) / Math.abs(dx) : Infinity, dy ? (box.h / 2 + out) / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

// Where every note's box is on the board
export function boxes(frames: Frame[]) {
  const all = new Map<string, Box>();
  for (const frame of frames) for (const [id, spot] of frame.spots) all.set(id, { x: frame.x + NOTE.pad + spot.x, y: frame.y + NOTE.pad + spot.y, w: NOTE.w, h: NOTE.h });
  return all;
}

// The line from the note that comes first to the note that waits on it
export function route(from: Box, to: Box) {
  // WHY: two notes in one column with room for others between them join around the side, so the line never runs through a note's words
  if (Math.abs(from.x - to.x) < NOTE.w / 2 && Math.abs(from.y - to.y) > NOTE.h + NOTE.gapY) {
    const out = Math.max(from.x, to.x) + NOTE.w + 30;
    return `M${from.x + from.w + 4} ${from.y + from.h / 2}C${out} ${from.y + from.h / 2} ${out} ${to.y + to.h / 2} ${to.x + to.w + 9} ${to.y + to.h / 2}`;
  }
  const a = edge(from, { x: to.x + to.w / 2, y: to.y + to.h / 2 }, 4);
  const b = edge(to, { x: from.x + from.w / 2, y: from.y + from.h / 2 }, 9);
  const bend = Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) / 4);
  return `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + bend} ${b.x} ${b.y}`;
}

// "Starts after": an arrow from the note that comes first to the note that waits on it
export function Arrows({ frames, tasks }: { frames: Frame[]; tasks: TaskRow[] }) {
  const all = boxes(frames);
  const lines: { from: string; to: string; d: string }[] = [];
  for (const task of tasks) {
    const to = all.get(task.id);
    if (!to) continue;
    for (const id of task.blockedBy) {
      const from = all.get(id);
      if (from) lines.push({ from: id, to: task.id, d: route(from, to) });
    }
  }
  if (!lines.length) return null;
  return (
    <svg className="w-arrows" width="1" height="1" aria-hidden="true">
      <defs>
        <marker id="w-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1L9 5L1 9" />
        </marker>
      </defs>
      {lines.map((line) => (
        <path key={`${line.from}-${line.to}`} d={line.d} data-from={line.from} data-to={line.to} markerEnd="url(#w-arrowhead)" />
      ))}
    </svg>
  );
}

const CURSOR: Record<LookTint, string> = { blue: "#2f6fed", sea: "#0e7490", mint: "#0b7a57", lemon: "#a16207", peach: "#d9480f", rose: "#b4236b", stone: "#5f6b7a" };

// Whoever is working a note shows as a cursor resting on it: an arrow and one pill with their app's own mark, or their face, and their name
export function Pin({ who }: { who: Who }) {
  return (
    <span className="w-pin" style={{ "--c": CURSOR[who.look.tint] } as CSSProperties}>
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
        <path d="M2 1.5l11.5 5.4-4.9 1.7-1.9 5z" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" style={{ fill: "var(--c)" }} />
      </svg>
      <span className="w-st-tag">
        {who.mark && who.kind === "agent" ? (
          <MarkGlyph mark={who.mark} className="w-st-mark" />
        ) : (
          <span className="w-st-mark">
            <FaceArt look={who.look} kind={who.kind} bold />
          </span>
        )}
        <b>{who.name}</b>
      </span>
    </span>
  );
}

export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const changed = () => setMatches(media.matches);
    changed();
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, [query]);
  return matches;
}

const LOW = 0.35;
const HIGH = 1.5;
const EDGE = 24;
const keptZoom = () => {
  try {
    const kept = Number(localStorage.getItem("wb:zoom"));
    return kept >= LOW && kept <= HIGH ? kept : 1;
  } catch {
    return 1;
  }
};

// WHY: the board is an endless ground seen through a camera: where the board's corner sits on the screen, and how big it is drawn. Moving and zooming write straight to the page, so the board never redraws for them; only the zoom's number, the way back and other people's pointers listen. The zoom is kept on the device.
export class Camera {
  x = EDGE;
  y = EDGE;
  z = keptZoom();
  lost = false;
  // WHY: the filters and the add card float over the canvas's top left, as they sit at the top of the list, so the board starts below them
  inset = 0;
  #view: HTMLElement | null = null;
  #frames: Frame[] = [];
  #scene = "";
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  zoom = () => this.z;
  isLost = () => this.lost;

  #tell() {
    for (const listener of this.#listeners) listener();
  }

  // The box around every frame, with the names over their corners
  #bounds() {
    const frames = this.#frames;
    if (!frames.length) return { x: 0, y: 0, w: 0, h: 0 };
    const x = Math.min(...frames.map((frame) => frame.x));
    const y = Math.min(...frames.map((frame) => frame.y)) - NOTE.label;
    return { x, y, w: Math.max(...frames.map((frame) => frame.x + frame.w)) - x, h: Math.max(...frames.map((frame) => frame.y + frame.h)) - y };
  }

  // WHY: an open task lies over the right of the canvas, so the room to fit the board into ends where it starts
  #room(view: HTMLElement) {
    return { w: view.clientWidth - (view.closest(".on-task") ? Math.min(520, view.clientWidth / 2) : 0), h: view.clientHeight };
  }

  draw() {
    const view = this.#view;
    const world = view?.firstElementChild;
    const space = world?.firstElementChild;
    if (!view || !(world instanceof HTMLElement) || !(space instanceof HTMLElement)) return;
    const x = Math.round(this.x);
    const y = Math.round(this.y);
    world.style.translate = `${x}px ${y}px`;
    space.style.zoom = String(this.z);
    // WHY: zoomed far out the dots would crowd into a grey, so every other one is drawn
    const step = 22 * this.z * (this.z < 0.6 ? 2 : 1);
    view.style.backgroundSize = `${step}px ${step}px`;
    view.style.backgroundPosition = `${x}px ${y}px`;
  }

  // Called after every draw of the board: the page may be new, a frame may have moved, and a new way of drawing the lanes starts from its first frame
  mount(view: HTMLElement | null, frames: Frame[], scene: string) {
    const fresh = view !== this.#view || scene !== this.#scene;
    this.#view = view;
    this.#frames = frames;
    this.#scene = scene;
    if (!view) return;
    if (fresh) this.home();
    else this.draw();
  }

  #settle() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const view = this.#view;
      if (!view) return;
      try {
        localStorage.setItem("wb:zoom", String(Math.round(this.z * 100) / 100));
      } catch {
        // WHY: a device that keeps nothing still zooms; it only opens at 100% next time
      }
      const left = -this.x / this.z;
      const top = -this.y / this.z;
      const right = left + this.#room(view).w / this.z;
      const bottom = top + view.clientHeight / this.z;
      const lost = this.#frames.length > 0 && this.#frames.every((frame) => frame.x > right || frame.x + frame.w < left || frame.y - NOTE.label > bottom || frame.y + frame.h < top);
      if (lost === this.lost) return;
      this.lost = lost;
      this.#tell();
    }, 150);
  }

  move(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    this.draw();
    this.#settle();
  }

  // Zooms about a point on the screen, or the middle of the canvas, so what is under it stays under it
  zoomTo(next: number, about?: { x: number; y: number }) {
    const view = this.#view;
    if (!view) return;
    const z = Math.min(HIGH, Math.max(LOW, next));
    const rect = view.getBoundingClientRect();
    const px = about ? about.x - rect.left : this.#room(view).w / 2;
    const py = about ? about.y - rect.top : rect.height / 2;
    this.x = px - ((px - this.x) / this.z) * z;
    this.y = py - ((py - this.y) / this.z) * z;
    this.z = z;
    this.draw();
    this.#tell();
    this.#settle();
  }

  // Where a point on the screen is on the board
  world(clientX: number, clientY: number): Spot {
    const rect = this.#view?.getBoundingClientRect();
    return { x: (clientX - (rect?.left ?? 0) - this.x) / this.z, y: (clientY - (rect?.top ?? 0) - this.y) / this.z };
  }

  // WHY: something held near an edge of the canvas is being carried past what is in view, so the board slides under it, faster the nearer the edge
  edge(clientX: number, clientY: number): Spot {
    const view = this.#view;
    if (!view) return { x: 0, y: 0 };
    const rect = view.getBoundingClientRect();
    const pull = (from: number, to: number, at: number) => (at < from + 56 ? Math.max(0, at - from) / 56 - 1 : at > to - 56 ? 1 - Math.max(0, to - at) / 56 : 0);
    return { x: pull(rect.left, rect.left + this.#room(view).w, clientX) * 12, y: pull(rect.top, rect.bottom, clientY) * 12 };
  }

  // The first frame at the top left, at the zoom this device last used
  home() {
    const box = this.#bounds();
    this.x = EDGE - box.x * this.z;
    this.y = EDGE + this.inset - box.y * this.z;
    this.draw();
    this.#settle();
  }

  // The whole board in view, never bigger than life
  fit() {
    const view = this.#view;
    const box = this.#bounds();
    if (!view || !box.w || !box.h) return;
    const room = this.#room(view);
    this.z = Math.min(1, Math.max(LOW, Math.floor(Math.min((room.w - EDGE * 2) / box.w, (room.h - EDGE - this.inset - 96) / box.h) * 100) / 100));
    this.x = Math.max(EDGE, (room.w - box.w * this.z) / 2) - box.x * this.z;
    this.y = EDGE + this.inset - box.y * this.z;
    this.draw();
    this.#tell();
    this.#settle();
  }

  // The board keeps this much clear at the top for what floats there; when that changes, what is in view moves with it
  keepClear(top: number) {
    const moved = top - this.inset;
    if (!moved) return;
    this.inset = top;
    this.move(0, moved);
  }

  // WHY: a task just added can land out of view; the board slides only as far as it takes to show it, clear of the panel and the tools
  show(box: { x: number; y: number; w: number; h: number }) {
    const view = this.#view;
    if (!view) return;
    const room = this.#room(view);
    const left = box.x * this.z + this.x;
    const top = box.y * this.z + this.y;
    const right = left + box.w * this.z;
    const bottom = top + box.h * this.z;
    const dx = left < EDGE ? EDGE - left : right > room.w - EDGE ? Math.max(EDGE - left, room.w - EDGE - right) : 0;
    const dy = top < EDGE + this.inset ? EDGE + this.inset - top : bottom > room.h - 96 ? Math.max(EDGE + this.inset - top, room.h - 96 - bottom) : 0;
    if (dx || dy) this.move(dx, dy);
  }
}

// WHY: the camera is moved by dragging the ground, by the hand tool or the middle button from anywhere, by a wheel or a two finger scroll, and by a finger on a touch screen; it zooms with Ctrl or Cmd and the wheel, which is also what a trackpad's pinch sends, and with two fingers
export function useCanvas(box: RefObject<HTMLElement | null>, on: boolean, frames: Frame[], scene: string) {
  const [camera] = useState(() => new Camera());
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ moved: boolean } | null>(null);

  useLayoutEffect(() => camera.mount(on ? box.current : null, frames, scene));

  useEffect(() => {
    const el = box.current;
    if (!el || !on) return;
    const wheel = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest("[role=menu], [role=listbox], textarea")) return;
      event.preventDefault();
      // WHY: a pinch sends small steps and a mouse wheel sends 100 at once, so one notch never jumps more than a third
      if (event.ctrlKey || event.metaKey) return camera.zoomTo(camera.z * Math.exp(-Math.max(-30, Math.min(30, event.deltaY)) * 0.01), { x: event.clientX, y: event.clientY });
      const unit = event.deltaMode === 1 ? 16 : 1;
      const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
      camera.move(-dx * unit, -dy * unit);
    };
    // WHY: a focus or a jump to a note can scroll even a box that hides what runs over; that scroll becomes a move of the camera, so the board never sits half scrolled
    const scroll = () => {
      if (!el.scrollLeft && !el.scrollTop) return;
      camera.move(-el.scrollLeft, -el.scrollTop);
      el.scrollTo(0, 0);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("scroll", scroll);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("scroll", scroll);
    };
  }, [box, on, camera]);

  const pan = (hand: boolean) => {
    const done = (event: ReactPointerEvent<HTMLElement>) => {
      fingers.current.delete(event.pointerId);
      if (fingers.current.size) return;
      event.currentTarget.removeAttribute("data-pan");
      // WHY: the click that ends a drag must not open the note it ended on
      if (drag.current?.moved) setTimeout(() => (drag.current = null));
      else drag.current = null;
    };
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        const mouse = event.pointerType === "mouse";
        if (mouse && event.button !== 0 && event.button !== 1) return;
        const from = event.target instanceof Element ? event.target : null;
        // A mouse holds the ground; the hand, the middle button and a finger hold anything that isn't a control
        if (from?.closest(mouse && !hand && event.button === 0 ? ".w-ticket, .w-selbar, [data-lift], button, a, input" : ".w-selbar, button, a, input")) return;
        if (event.button === 1) event.preventDefault();
        fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (fingers.current.size === 1) drag.current = { moved: false };
      },
      onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
        const was = fingers.current.get(event.pointerId);
        const held = drag.current;
        if (!was || !held) return;
        const now = { x: event.clientX, y: event.clientY };
        const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
        if (other) {
          const before = Math.hypot(was.x - other.x, was.y - other.y);
          held.moved = true;
          camera.move((now.x - was.x) / 2, (now.y - was.y) / 2);
          if (before > 0) camera.zoomTo(camera.z * (Math.hypot(now.x - other.x, now.y - other.y) / before), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
        } else {
          if (!held.moved) {
            if (Math.hypot(now.x - was.x, now.y - was.y) < 5) return;
            held.moved = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.setAttribute("data-pan", "");
          }
          camera.move(now.x - was.x, now.y - was.y);
        }
        fingers.current.set(event.pointerId, now);
      },
      onPointerUp: done,
      onPointerCancel: done,
      onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
        if (!drag.current?.moved) return;
        event.preventDefault();
        event.stopPropagation();
      }
    };
  };

  return { camera, pan };
}

// What letting a note go on a frame would do: only move it (null, its own frame), nothing and why (the words), or the work that frame does
export type Verdict = null | string | (() => unknown);

interface Carried {
  task: TaskRow;
  el: HTMLElement;
  root: HTMLElement;
  pointer: number;
  start: Spot;
  last: Spot;
  origin: Spot;
  grab: Spot;
  home: string;
  moved: boolean;
  onto: Frame | null;
  spot: Spot;
  sliding: number;
  lines: { path: SVGPathElement; was: string; from: Box | null; to: Box | null }[];
  stop: () => void;
  off: () => void;
}

// WHY: a held note is the pointer. The note itself moves, written straight to the page with nothing easing it, and the board is not redrawn until it is let go. While it is held, the frame its middle is over stretches to hold it and its arrows follow, and nothing else moves. Let go, it stays: in its own frame it settles the last few pixels, and on another frame it waits where it was let go while the board does that frame's work, then goes back if the board said no
export function useCarry(camera: Camera, frames: Frame[], rule: (task: TaskRow, lane: string) => Verdict, put: (task: TaskRow, lane: string, at: Spot) => (keep: boolean) => void, say: (why: string) => void) {
  const held = useRef<Carried | null>(null);
  const swallow = useRef(false);
  const now = useRef({ frames, rule, put, say });
  useLayoutEffect(() => {
    now.current = { frames, rule, put, say };
  });

  const boxOf = (root: HTMLElement, frame: Frame) => root.querySelector<HTMLElement>(`.w-col[data-lane="${CSS.escape(frame.id)}"]`);

  const follow = (h: Carried) => {
    const home = now.current.frames.find((frame) => frame.key === h.home);
    if (!home) return;
    const at = camera.world(h.last.x, h.last.y);
    let x = at.x - h.grab.x;
    let y = at.y - h.grab.y;
    // WHY: the note's middle picks the frame, not the pointer, so a note held by its edge doesn't change lanes while most of it is still in its own; over open ground it stays its own frame's
    const inside = (frame: Frame) => x + NOTE.w / 2 >= frame.x && x + NOTE.w / 2 <= frame.x + frame.w && y + NOTE.h / 2 >= frame.y && y + NOTE.h / 2 <= frame.y + frame.h;
    const onto = inside(home) ? home : (now.current.frames.find(inside) ?? home);
    // WHY: a frame grows right and down, so past its top or left a note pulls against the pointer instead of going where it can't stay
    if (onto === home) {
      if (x < home.x + NOTE.pad) x = home.x + NOTE.pad + (x - home.x - NOTE.pad) * 0.3;
      if (y < home.y + NOTE.pad) y = home.y + NOTE.pad + (y - home.y - NOTE.pad) * 0.3;
    }
    h.el.style.translate = `${x - h.origin.x}px ${y - h.origin.y}px`;
    const takes = onto === home || typeof now.current.rule(h.task, onto.id) === "function";
    if (onto !== h.onto) {
      const before = h.onto && boxOf(h.root, h.onto);
      if (before) {
        before.style.minWidth = "";
        before.style.minHeight = "";
        before.removeAttribute("data-over");
      }
      h.onto = onto;
      if (onto !== home && takes) boxOf(h.root, onto)?.setAttribute("data-over", "");
    }
    h.spot = { x: Math.max(0, x - onto.x - NOTE.pad), y: Math.max(0, y - onto.y - NOTE.pad) };
    const box = takes ? boxOf(h.root, onto) : null;
    if (box) {
      box.style.minWidth = `${Math.max(onto.w, h.spot.x + NOTE.w + NOTE.pad * 2)}px`;
      box.style.minHeight = `${Math.max(onto.h, h.spot.y + NOTE.h + NOTE.pad * 2)}px`;
    }
    const live = { x, y, w: NOTE.w, h: NOTE.h };
    for (const line of h.lines) line.path.setAttribute("d", route(line.from ?? live, line.to ?? live));
  };

  // Held near an edge of the canvas, the board slides under the note until the pointer comes away from the edge
  const slide = (h: Carried) => {
    if (h.sliding) return;
    const step = () => {
      h.sliding = 0;
      const pull = camera.edge(h.last.x, h.last.y);
      if (held.current !== h || (!pull.x && !pull.y)) return;
      camera.move(-pull.x, -pull.y);
      follow(h);
      h.sliding = requestAnimationFrame(step);
    };
    h.sliding = requestAnimationFrame(step);
  };

  // Puts a note down where the board has it: whatever distance is left is crossed with the page's own short transition
  const back = (h: Carried) => {
    for (const line of h.lines) line.path.setAttribute("d", line.was);
    delete h.el.dataset.carry;
    h.el.style.translate = "";
    const source = h.el.closest(".w-col");
    setTimeout(() => source?.removeAttribute("data-source"), 220);
  };

  const end = (h: Carried, drop: boolean) => {
    if (held.current !== h) return;
    held.current = null;
    cancelAnimationFrame(h.sliding);
    h.stop();
    h.off();
    if (h.el.hasPointerCapture(h.pointer)) h.el.releasePointerCapture(h.pointer);
    h.root.removeAttribute("data-drag");
    for (const box of h.root.querySelectorAll<HTMLElement>(".w-col")) {
      box.removeAttribute("data-drop");
      box.removeAttribute("data-over");
      box.style.minWidth = "";
      box.style.minHeight = "";
    }
    const onto = h.onto;
    const said = !drop || !onto ? "" : onto.key === h.home ? null : now.current.rule(h.task, onto.id);
    if (typeof said === "string" || !onto) {
      if (typeof said === "string" && said) now.current.say(said);
      return back(h);
    }
    if (said === null) {
      const before = h.el.getBoundingClientRect();
      // WHY: the arrows go back to what the board last drew, so that when it draws them again for the note's new place nothing stale is left behind
      for (const line of h.lines.splice(0)) line.path.setAttribute("d", line.was);
      now.current.put(h.task, onto.id, h.spot)(true);
      h.el.style.translate = "";
      const after = h.el.getBoundingClientRect();
      h.el.style.translate = `${(before.left - after.left) / camera.z}px ${(before.top - after.top) / camera.z}px`;
      void h.el.offsetWidth;
      return back(h);
    }
    h.el.dataset.carry = "land";
    const source = h.el.closest(".w-col");
    // WHY: the note is drawn where it was let go at once, and its place is kept only if the board takes the move; refused, it goes back to the place it had
    const keep = now.current.put(h.task, onto.id, h.spot);
    void Promise.resolve(said()).then((took) => keep(took !== null && took !== false)).then(() =>
      requestAnimationFrame(() => {
        source?.removeAttribute("data-source");
        if (h.el.isConnected) back(h);
      })
    );
  };

  const begin = (h: Carried) => {
    h.moved = true;
    h.el.setPointerCapture(h.pointer);
    h.el.dataset.carry = "drag";
    h.el.closest(".w-col")?.setAttribute("data-source", "");
    h.root.setAttribute("data-drag", "");
    // WHY: while a note is held, the frames it can go to stay as they are and the rest dim, so nobody lets it go where nothing would happen
    for (const frame of now.current.frames) {
      const said = frame.key === h.home ? null : now.current.rule(h.task, frame.id);
      if (said !== null) boxOf(h.root, frame)?.setAttribute("data-drop", typeof said === "function" ? "can" : "no");
    }
    const all = boxes(now.current.frames);
    for (const path of h.root.querySelectorAll<SVGPathElement>(".w-arrows path[data-from]")) {
      const from = path.dataset.from ?? "";
      const to = path.dataset.to ?? "";
      if (from === h.task.id || to === h.task.id) h.lines.push({ path, was: path.getAttribute("d") ?? "", from: from === h.task.id ? null : (all.get(from) ?? null), to: to === h.task.id ? null : (all.get(to) ?? null) });
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      swallow.current = true;
      end(h, false);
    };
    document.addEventListener("keydown", key, true);
    h.stop = () => document.removeEventListener("keydown", key, true);
  };

  return (task: TaskRow, frame: Frame, spot: Spot, can: boolean) =>
    can
      ? {
          // WHY: from the press on, the pointer is followed on the window, not on the note, so a quick pull that leaves the note before it has moved 4 pixels still picks it up
          onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
            swallow.current = false;
            const root = event.currentTarget.closest<HTMLElement>(".w-cols");
            if (event.pointerType !== "mouse" || event.button !== 0 || held.current?.moved || !root || (event.target instanceof Element && event.target.closest("button, a, input, .w-selbar"))) return;
            // WHY: a press that was let go outside the window never said so, and must not stand in the way of the next one
            held.current?.off();
            const origin = { x: frame.x + NOTE.pad + spot.x, y: frame.y + NOTE.pad + spot.y };
            const at = camera.world(event.clientX, event.clientY);
            const here = { x: event.clientX, y: event.clientY };
            const h: Carried = { task, el: event.currentTarget, root, pointer: event.pointerId, start: here, last: here, origin, grab: { x: at.x - origin.x, y: at.y - origin.y }, home: frame.key, moved: false, onto: null, spot, sliding: 0, lines: [], stop: () => undefined, off: () => undefined };
            const move = (moved: PointerEvent) => {
              if (moved.pointerId !== h.pointer || held.current !== h) return;
              if (!h.moved) {
                if (Math.hypot(moved.clientX - h.start.x, moved.clientY - h.start.y) < 4) return;
                begin(h);
              }
              h.last = { x: moved.clientX, y: moved.clientY };
              follow(h);
              const pull = camera.edge(moved.clientX, moved.clientY);
              if (pull.x || pull.y) slide(h);
            };
            const up = (released: PointerEvent) => {
              if (released.pointerId !== h.pointer) return;
              h.off();
              if (held.current !== h) return;
              if (!h.moved) return void (held.current = null);
              swallow.current = true;
              end(h, released.type === "pointerup");
            };
            h.off = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
              window.removeEventListener("pointercancel", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
            window.addEventListener("pointercancel", up);
            held.current = h;
          },
          // WHY: the click that ends a carry must not open the note it was let go on
          onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
            if (!swallow.current) return;
            swallow.current = false;
            event.preventDefault();
            event.stopPropagation();
          },
          onDragStart: (event: ReactDragEvent<HTMLElement>) => event.preventDefault()
        }
      : {};
}

export interface Seen {
  who: string;
  lane: string;
  x: number;
  y: number;
}

// Other people's pointers: the cursor an agent's work has, at the spot in the frame they are over, gliding between the points they send. They keep one size at every zoom
export function Cursors({ camera, frames, seen, who }: { camera: Camera; frames: Frame[]; seen: { subscribe: (listener: () => void) => () => void; snapshot: () => readonly Seen[] }; who: (id: string) => Who | undefined }) {
  const zoom = useSyncExternalStore(camera.subscribe, camera.zoom);
  const all = useSyncExternalStore(seen.subscribe, seen.snapshot);
  return all.map((one) => {
    const frame = frames.find((each) => each.key === one.lane);
    const them = who(one.who);
    if (!frame || !them) return null;
    return (
      <span key={one.who} className="w-cursor" style={{ translate: `${Math.round((frame.x + one.x) * zoom)}px ${Math.round((frame.y + one.y) * zoom)}px` }}>
        <Pin who={them} />
      </span>
    );
  });
}

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function Tools({
  tool,
  onTool,
  canDo,
  onNote,
  onTidy,
  untidy,
  camera
}: {
  tool: Tool;
  onTool: (tool: Tool) => void;
  canDo: boolean;
  onNote: () => void;
  onTidy: () => void;
  untidy: boolean;
  camera: Camera;
}) {
  const zoom = useSyncExternalStore(camera.subscribe, camera.zoom);
  const lost = useSyncExternalStore(camera.subscribe, camera.isLost);
  const step = (by: number) => camera.zoomTo(Math.round((zoom + by) * 10) / 10);

  // V picks Select and G Move around, as the keys for tools do on other canvases; nothing moves, the tool just changes
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.metaKey || event.ctrlKey || event.altKey || target?.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open], .w-pop")) return;
      const pressed = event.key.toLowerCase();
      if (pressed !== "v" && pressed !== "g") return;
      event.preventDefault();
      onTool(pressed === "v" ? "select" : "hand");
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onTool]);

  // Holding Space moves the board around, as it does on every canvas people know, and letting go gives the tool back
  const spaced = useRef<Tool | null>(null);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey || target?.closest("input, textarea, select, button, a, summary, [contenteditable]") || document.querySelector("dialog[open], .w-pop")) return;
      event.preventDefault();
      if (spaced.current) return;
      spaced.current = tool;
      onTool("hand");
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== " " || !spaced.current) return;
      onTool(spaced.current);
      spaced.current = null;
    };
    // WHY: a Space let go in another window never comes back as a key up, so leaving the window gives the tool back too
    const away = () => {
      if (!spaced.current) return;
      onTool(spaced.current);
      spaced.current = null;
    };
    document.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("keyup", up);
      window.removeEventListener("blur", away);
    };
  }, [tool, onTool]);

  return (
    <>
      <div className="w-tools" role="toolbar" aria-label="Canvas tools">
        <button type="button" className={`icon ghost${tool === "select" ? " is-on" : ""}`} aria-pressed={tool === "select"} aria-label="Select" data-tip="Select (V)" onClick={() => onTool("select")}>
          <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 3.5l14 7-6 2.2L10.5 19z" fill="currentColor" stroke="none" />
          </svg>
        </button>
        <button type="button" className={`icon ghost${tool === "hand" ? " is-on" : ""}`} aria-pressed={tool === "hand"} aria-label="Move around" data-tip="Move around (G)" onClick={() => onTool(tool === "hand" ? "select" : "hand")}>
          <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true">
            <path {...stroke} d="M8.5 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0v8a6.5 6.5 0 0 1-6.5 6.5c-2.6 0-4.2-1.2-5.6-3.4L4.2 14.4a1.5 1.5 0 0 1 2.5-1.6L8.5 15" />
          </svg>
        </button>
        {canDo && <span className="w-tools-rule" aria-hidden="true" />}
        {canDo && (
          <button type="button" className="ghost small" onClick={onNote}>
            Note <kbd>N</kbd>
          </button>
        )}
        {canDo && (
          <button type="button" className="ghost small" disabled={!untidy} data-tip="Put everything back in place" onClick={onTidy}>
            Tidy
          </button>
        )}
      </div>
      {lost && (
        <button type="button" className="w-back-board small" onClick={() => camera.fit()}>
          Back to the board
        </button>
      )}
      <div className="w-zoom" role="group" aria-label="Zoom">
        <button type="button" className="icon ghost" aria-label="Zoom out" disabled={zoom <= LOW} onClick={() => step(-0.1)}>
          <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true">
            <path {...stroke} d="M6 12h12" />
          </svg>
        </button>
        <button type="button" className="ghost small" data-tip="Fit the board" onClick={() => camera.fit()}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="icon ghost" aria-label="Zoom in" disabled={zoom >= HIGH} onClick={() => step(0.1)}>
          <svg className="w-i" viewBox="0 0 24 24" aria-hidden="true">
            <path {...stroke} d="M12 6v12M6 12h12" />
          </svg>
        </button>
      </div>
    </>
  );
}
