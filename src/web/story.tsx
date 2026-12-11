import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MarkId } from "../shared/agents.ts";
import type { Look } from "../shared/look.ts";
import { FaceArt, MarkGlyph } from "./face.tsx";

// WHY: the landing page's picture, told by scrolling. Four lists on four machines can't see each other; scrolling gathers them onto one board, the agents arrive, one is told a task is taken, and a person answers. Every place on the stage is worked out from how far the page has scrolled, so the story runs backwards as easily as forwards and nothing moves by itself. What moves from frame to frame moves by transform and opacity only.

type Size = "wide" | "narrow";
type Lane = "up" | "work" | "need" | "done";
type Point = readonly [number, number];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Win extends Box {
  rows: readonly number[];
}

interface Shape {
  w: number;
  h: number;
  note: Point;
  gap: number;
  wins: readonly [Win, Win, Win, Win];
  frames: Record<Lane, Box>;
  slots: Record<Lane, readonly Point[]>;
  chips: readonly Point[] | null;
  scroll: number;
}

const SHAPES: Record<Size, Shape> = {
  wide: {
    w: 1200,
    h: 400,
    note: [168, 92],
    gap: 28,
    wins: [
      { x: 0, y: 60, w: 280, h: 200, rows: [46, 78, 110] },
      { x: 306, y: 100, w: 280, h: 196, rows: [46, 100] },
      { x: 612, y: 50, w: 280, h: 132, rows: [46, 78] },
      { x: 918, y: 126, w: 280, h: 104, rows: [48] }
    ],
    frames: { up: { x: 80, y: 40, w: 196, h: 290 }, work: { x: 300, y: 40, w: 400, h: 290 }, need: { x: 724, y: 40, w: 196, h: 290 }, done: { x: 944, y: 40, w: 196, h: 290 } },
    slots: { up: [[94, 56], [94, 184]], work: [[314, 56], [520, 56], [314, 184], [520, 184]], need: [[738, 56]], done: [[958, 56]] },
    chips: [[80, 352], [352, 352], [596, 352], [924, 352]],
    scroll: 2400
  },
  narrow: {
    w: 342,
    h: 584,
    note: [160, 84],
    gap: 22,
    wins: [
      { x: 0, y: 0, w: 342, h: 126, rows: [38, 60, 82] },
      { x: 0, y: 134, w: 342, h: 118, rows: [38, 76] },
      { x: 0, y: 260, w: 342, h: 90, rows: [38, 60] },
      { x: 0, y: 358, w: 342, h: 68, rows: [38] }
    ],
    frames: { up: { x: 0, y: 22, w: 342, h: 116 }, work: { x: 0, y: 176, w: 342, h: 236 }, need: { x: 0, y: 448, w: 168, h: 108 }, done: { x: 174, y: 448, w: 168, h: 108 } },
    slots: { up: [[8, 34], [174, 34]], work: [[8, 188], [174, 188], [8, 296], [174, 296]], need: [[4, 460]], done: [[178, 460]] },
    chips: null,
    scroll: 1800
  }
};

interface Owner {
  name: string;
  place: string;
  at: string;
  mark?: MarkId;
  look?: Look;
  term?: boolean;
}

const WEEBLET: Look = { tint: "rose", eyes: "dot", mouth: "smile" };
const YOU: Look = { tint: "blue", eyes: "dot", mouth: "smile" };

const OWNERS: readonly [Owner, Owner, Owner, Owner] = [
  { name: "Claude Code", place: "Your laptop", at: "on your laptop", mark: "claude", term: true },
  { name: "Codex", place: "A teammate's laptop", at: "on a teammate's laptop", mark: "codex" },
  { name: "Construct Computer", place: "A browser tab", at: "in a browser tab", mark: "construct" },
  { name: "Weeblet", place: "Their notes", at: "on their laptop", look: WEEBLET }
];

type Ring = "up" | "work" | "need" | "done";

interface Item {
  id: string;
  row: string;
  title: string;
  tint: "mint" | "sea" | "peach";
  home: readonly [0 | 1 | 2 | 3, number];
  slot: Record<Size, readonly [Lane, number]>;
  fly: readonly [number, number];
  ring: Ring;
  problem?: string;
  gone?: boolean;
  ask?: boolean;
}

const both = (lane: Lane, index: number): Record<Size, readonly [Lane, number]> => ({ wide: [lane, index], narrow: [lane, index] });

// WHY: the order of the flights carries the story. The task written twice meets itself first, then the rest land, quicker as they go.
const ITEMS: readonly Item[] = [
  { id: "faq", row: "[ ] Write the FAQ section", title: "Write the FAQ section", tint: "mint", home: [0, 0], slot: { wide: ["work", 1], narrow: ["work", 0] }, fly: [0.13, 0.29], ring: "work" },
  { id: "faq-twice", row: "[~] Write the FAQ section", title: "Write the FAQ section", tint: "mint", home: [1, 0], slot: { wide: ["work", 1], narrow: ["work", 0] }, fly: [0.15, 0.31], ring: "work", problem: "Claude Code is writing this too.", gone: true },
  { id: "table", row: "[~] Build the pricing table", title: "Build the pricing table", tint: "sea", home: [0, 1], slot: { wide: ["work", 0], narrow: ["work", 1] }, fly: [0.17, 0.32], ring: "work" },
  { id: "ask", row: "[?] 15% or 20% a year?", title: "Pick the yearly discount", tint: "peach", home: [0, 2], slot: both("need", 0), fly: [0.19, 0.34], ring: "need", problem: "Asked you 3 hours ago. You never saw it.", ask: true },
  { id: "headlines", row: "[x] Draft three headlines", title: "Draft three headlines", tint: "mint", home: [1, 1], slot: both("done", 0), fly: [0.21, 0.355], ring: "done", problem: "Marked done, but nobody checked it." },
  { id: "compare", row: "Write the plan comparison", title: "Write the plan comparison for docs", tint: "mint", home: [3, 0], slot: both("work", 2), fly: [0.225, 0.37], ring: "work" },
  { id: "redirects", row: "[ ] Set up redirects from /plans", title: "Set up redirects from /plans", tint: "sea", home: [2, 0], slot: both("up", 0), fly: [0.24, 0.38], ring: "up" },
  { id: "invoices", row: "[ ] Check invoices show the names", title: "Check invoices show the new plan names", tint: "peach", home: [2, 1], slot: both("up", 1), fly: [0.25, 0.39], ring: "up" }
];

interface Pointer {
  name: string;
  color: string;
  mark?: MarkId;
  look?: Look;
  on: string;
  join: number;
}

const POINTERS: readonly Pointer[] = [
  { name: "Claude Code", color: "#d9480f", mark: "claude", on: "table", join: 0.46 },
  { name: "Codex", color: "#0b7a57", mark: "codex", on: "faq", join: 0.49 },
  { name: "Construct Computer", color: "#2456c9", mark: "construct", on: "redirects", join: 0.52 },
  { name: "Weeblet", color: "#b4236b", look: WEEBLET, on: "compare", join: 0.55 },
  { name: "You", color: "#2f6fed", look: YOU, on: "ask", join: 0.84 }
];

const LANES: readonly [Lane, string][] = [
  ["up", "Up next"],
  ["work", "Working"],
  ["need", "Needs you"],
  ["done", "Done"]
];

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const round = (value: number) => Math.round(value * 10) / 10;
const smooth = (t: number) => t * t * (3 - 2 * t);

const Badge = ({ mark, look }: { mark?: MarkId; look?: Look }) =>
  mark ? (
    <MarkGlyph mark={mark} className="w-st-mark" />
  ) : look ? (
    <span className="w-st-mark">
      <FaceArt look={look} kind="person" bold />
    </span>
  ) : null;

// One moment of the story. p runs from 0 (four lists) to 1 (one board, answered). Off screen, the cursors' drift stops.
function Stage({ p, size, idle = false }: { p: number; size: Size; idle?: boolean }) {
  const shape = SHAPES[size];
  const [nw, nh] = shape.note;
  const ease = (from: number, to: number) => smooth(clamp((p - from) / (to - from)));
  const slot = (lane: Lane, index: number): Point => shape.slots[lane][index] ?? [0, 0];
  const taken = ease(0.72, 0.82);
  const answered = p >= 0.93;

  // Where a task sits once it is on the board. Construct Computer takes the redirects, so that note crosses to Working and the one under it moves up.
  const onBoard = (item: Item): Point => {
    const [lane, index] = item.slot[size];
    const [x, y] = slot(lane, index);
    if (item.id === "redirects") {
      const [tx, ty] = slot("work", 3);
      return [mix(x, tx, taken), mix(y, ty, taken)];
    }
    if (item.id === "invoices") {
      const [tx, ty] = slot("up", 0);
      return [mix(x, tx, taken), mix(y, ty, taken)];
    }
    return [x, y];
  };
  const find = (id: string) => ITEMS.find((item) => item.id === id) ?? ITEMS[0]!;
  const flight = (item: Item) => ease(item.fly[0], item.fly[1]);
  // WHY: a row hands over to its note in the first fifth of the flight, so the list's words and the note's never sit on top of each other
  const lifted = (item: Item) => clamp((p - item.fly[0]) / ((item.fly[1] - item.fly[0]) * 0.22));

  const counts: Record<Lane, number> = { up: 0, work: 0, need: 0, done: 0 };
  for (const item of ITEMS) {
    if (item.gone || flight(item) <= 0.85) continue;
    counts[item.id === "redirects" && taken > 0.5 ? "work" : item.slot[size][0]] += 1;
  }

  return (
    <div className={`w-st-stage is-${size}`} style={{ width: shape.w, height: shape.h }}>
      {LANES.map(([lane, label]) => (
        <div key={lane} className={`w-st-frame is-${lane}`} style={{ left: shape.frames[lane].x, top: shape.frames[lane].y, width: shape.frames[lane].w, height: shape.frames[lane].h, opacity: ease(0.1, 0.24) }}>
          <b>
            {label} <span className="w-st-count">{counts[lane]}</span>
          </b>
        </div>
      ))}

      {shape.wins.map((win, index) => {
        const owner = OWNERS[index]!;
        const mine = ITEMS.filter((item) => item.home[0] === index);
        // WHY: a list window leaves once its last row has lifted, so it never fades over notes still on their way out
        const gone = ease(Math.max(...mine.map((item) => item.fly[0])) + 0.02, Math.max(...mine.map((item) => item.fly[0])) + 0.06);
        return (
          <div key={owner.name} className={`w-st-win${owner.term ? " is-term" : ""}`} style={{ left: win.x, top: win.y, width: win.w, height: win.h, opacity: 1 - gone, transform: `scale(${Math.round((1 - 0.03 * gone) * 1000) / 1000})` }}>
            <header>
              <Badge mark={owner.mark} look={owner.look} />
              {owner.name}
              <span>{owner.place}</span>
            </header>
            {mine.map((item) => {
              const top = win.rows[item.home[1]] ?? 0;
              return (
                <div key={item.id} style={{ opacity: 1 - lifted(item) }}>
                  <span className="w-st-row" style={{ top }}>
                    {item.row}
                  </span>
                  {item.problem && <p style={{ top: top + shape.gap }}>{item.problem}</p>}
                </div>
              );
            })}
          </div>
        );
      })}

      {ITEMS.map((item, index) => {
        const t = flight(item);
        if (t <= 0) return null;
        const win = shape.wins[item.home[0]];
        const [bx, by] = onBoard(item);
        const x = mix(win.x + 12, bx, t);
        const y = mix(win.y + (win.rows[item.home[1]] ?? 0) - 4, by, t) - Math.sin(Math.PI * t) * 30;
        const grow = mix(0.58, 1, smooth(clamp(t / 0.7)));
        // The copy written twice flies into the first one and merges into it as it lands; the first gives a small bump.
        const merge = item.gone ? clamp((t - 0.82) / 0.18) : 0;
        const bump = item.id === "faq" ? Math.sin(Math.PI * clamp((flight(find("faq-twice")) - 0.82) / 0.18)) * 0.035 : 0;
        const ring: Ring = item.id === "redirects" ? (taken > 0.5 ? "work" : "up") : item.ask && answered ? "done" : item.ring;
        const style: CSSProperties = {
          width: nw,
          height: nh,
          transform: `translate(${round(x)}px, ${round(y)}px) scale(${Math.round((grow + bump) * 1000) / 1000})`,
          opacity: Math.min(lifted(item), 1 - merge),
          zIndex: 2 + index
        };
        return (
          <div key={item.id} className="w-st-note" data-paper={item.tint} style={style}>
            <b>{item.title}</b>
            <span className={`w-ring${ring === "up" ? "" : ` is-${ring}`}`} />
            {item.ask && (
              <div className="w-st-choices">
                <i className={answered ? "is-on" : undefined}>15%</i>
                <i>20%</i>
              </div>
            )}
          </div>
        );
      })}

      {shape.chips?.map(([left, top], index) => {
        const owner = OWNERS[index]!;
        return (
          <div key={owner.name} className="w-st-chip" style={{ left, top, opacity: ease(0.42, 0.47) }}>
            <Badge mark={owner.mark} look={owner.look} />
            {owner.name}
            <span>{owner.at}</span>
          </div>
        );
      })}

      {POINTERS.map((pointer, index) => {
        const [bx, by] = onBoard(find(pointer.on));
        // A cursor rests on its note's lower edge, under the title; yours rests under the question's two answers
        const rest: Point = pointer.on === "ask" ? [bx + 24, by + nh - 6] : [bx + (size === "wide" ? 10 : 2), by + nh - 30];
        // An agent rises from where it runs (its chip on a wide screen); a person comes in from below
        const chip = shape.chips?.[index];
        const start: Point = chip && pointer.name !== "You" ? [chip[0] + 40, chip[1] - 40] : pointer.name === "You" ? [shape.w - 160, shape.h - 30] : [rest[0], shape.h - 30];
        const t = ease(pointer.join, pointer.join + 0.08);
        let x = mix(start[0], rest[0], t);
        let y = mix(start[1], rest[1], t);
        // Claude Code reaches for the FAQ, which Codex holds, is told so under the note, and goes back
        if (pointer.name === "Claude Code") {
          const [fx, fy] = onBoard(find("faq"));
          const away = ease(0.66, 0.7) - ease(0.77, 0.8);
          x = mix(x, fx + Math.round(nw * 0.45), away);
          y = mix(y, fy + nh + 2, away);
        }
        const refused = pointer.name === "Claude Code" && p >= 0.7 && p < 0.78;
        const words = refused ? "Codex has it" : pointer.name === "You" && answered ? "15%" : null;
        const shown = ease(pointer.join, pointer.join + 0.025);
        return (
          <div key={pointer.name} className="w-st-cur" style={{ transform: `translate(${round(x)}px, ${round(y)}px)`, opacity: shown, zIndex: 20 }}>
            <div style={{ animationDelay: `${-1.3 * index}s`, animationPlayState: idle || shown === 0 ? "paused" : undefined }}>
              <svg viewBox="0 0 16 16" width="20" height="20">
                <path d="M2 1.5l11.5 5.4-4.9 1.7-1.9 5z" fill={pointer.color} stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
              </svg>
              <span className="w-st-tag" style={{ "--c": refused ? "var(--w-warn)" : pointer.color } as CSSProperties}>
                <Badge mark={pointer.mark} look={pointer.look} />
                <b>{pointer.name}</b>
                {words && <em>{`· ${words}`}</em>}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const NAV = 84;
const STORY = "Four task lists, on your laptop, a teammate's laptop, a browser tab and a notes app, come together on one board. Each agent claims a task before it starts, a second agent is told that task is already taken, and you answer the question that was waiting for you.";

// WHY: a phone's toolbar grows and shrinks the window as the page scrolls; the small viewport height doesn't, so the pinned stage stays put
function viewHeight() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none";
  document.body.appendChild(probe);
  const height = probe.offsetHeight || window.innerHeight;
  probe.remove();
  return height;
}

// WHY: the stage is drawn at one size and scaled to fit the window, in width and in the height left under the nav (and under the headline when it rides along), so it never runs off a small screen. While the story plays it all holds the middle of that space.
function fit(hero: number) {
  const width = document.documentElement.clientWidth;
  const height = viewHeight();
  const size: Size = width >= 1000 ? "wide" : "narrow";
  const shape = SHAPES[size];
  const above = size === "wide" && hero > 0 ? hero + 24 : 0;
  const scale = Math.max(0.5, Math.min(1, (width - (size === "wide" ? 48 : 32)) / shape.w, (height - NAV - 56 - above) / shape.h));
  const total = above + shape.h * scale + 32;
  return { size, scale, top: NAV + Math.max(0, Math.round((height - NAV - 24 - total) / 2)) };
}

function Scaled({ size, scale, p, idle }: { size: Size; scale: number; p: number; idle?: boolean }) {
  const shape = SHAPES[size];
  return (
    <div style={{ width: shape.w * scale, height: shape.h * scale }}>
      <div style={{ width: shape.w, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <Stage p={p} size={size} idle={idle} />
      </div>
    </div>
  );
}

// The headline and its buttons come in as children. On a wide screen they ride in the pinned frame above the story, so the four lists and the words about them stay together; on a phone there's no room for both, so the headline scrolls away first.
export function Story({ children }: { children?: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const heroBox = useRef<HTMLDivElement>(null);
  const [p, setP] = useState(0);
  const [hero, setHero] = useState(0);
  const [{ size, scale, top }, setFit] = useState(() => fit(0));
  const [still, setStill] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [seen, setSeen] = useState(true);
  const riding = !still && size === "wide";

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => setStill(motion.matches);
    motion.addEventListener("change", changed);
    return () => motion.removeEventListener("change", changed);
  }, []);

  useLayoutEffect(() => {
    const box = heroBox.current;
    if (!riding || !box) {
      setHero(0);
      return;
    }
    const measure = () => setHero(box.offsetHeight);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [riding]);

  useLayoutEffect(() => {
    const refit = () => setFit((was) => {
      const next = fit(hero);
      return next.size === was.size && next.scale === was.scale && next.top === was.top ? was : next;
    });
    refit();
    window.addEventListener("resize", refit);
    return () => window.removeEventListener("resize", refit);
  }, [hero]);

  useEffect(() => {
    if (still) return;
    let frame = 0;
    let start = 0;
    // WHY: where the story starts is measured when the page's layout changes, never per frame, so scrolling reads only scrollY
    const measure = () => {
      const box = track.current?.getBoundingClientRect();
      if (box) start = Math.max(0, box.top + window.scrollY - top);
    };
    const read = () => {
      frame = 0;
      setP(clamp((window.scrollY - start) / SHAPES[size].scroll));
    };
    const scrolled = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    const moved = new ResizeObserver(() => {
      measure();
      scrolled();
    });
    moved.observe(document.body);
    const shown = new IntersectionObserver(([entry]) => setSeen(Boolean(entry?.isIntersecting)));
    if (track.current) shown.observe(track.current);
    measure();
    read();
    window.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      moved.disconnect();
      shown.disconnect();
      window.removeEventListener("scroll", scrolled);
    };
  }, [still, size, top]);

  // WHY: with motion turned down nothing follows the scroll; the page shows the start and the end as two still pictures
  if (still) {
    return (
      <>
        {children}
        <div className="w-story is-still" role="img" aria-label={STORY}>
          <Scaled size={size} scale={scale} p={0} />
          <Scaled size={size} scale={scale} p={1} />
        </div>
      </>
    );
  }

  const step = p < 0.13 ? 0 : p < 0.44 ? 1 : p < 0.84 ? 2 : 3;
  return (
    <>
      {!riding && children}
      <div ref={track} className="w-story">
        <div className="w-story-pin" style={{ top }}>
          {riding && (
            <div ref={heroBox} className="w-story-hero">
              {children}
            </div>
          )}
          <div className="w-enter" style={{ "--w-delay": "200ms", animationDuration: "800ms" } as CSSProperties} role="img" aria-label={STORY}>
            <Scaled size={size} scale={scale} p={p} idle={!seen} />
          </div>
          <div className="w-st-dots" aria-hidden="true">
            <i style={{ transform: `translateX(${step * 16}px)` }} />
            {[0, 1, 2, 3].map((dot) => (
              <b key={dot} />
            ))}
          </div>
        </div>
        <div style={{ height: SHAPES[size].scroll }} />
      </div>
    </>
  );
}
