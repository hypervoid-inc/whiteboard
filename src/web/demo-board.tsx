import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "./api.ts";
import { BoardScreen, type BoardProps } from "./board.tsx";
import { SCRIPT, demoAct, demoFile, detailOf, makeDemo, type Demo } from "./demo.ts";
import { newBoard } from "./landing.tsx";
import { ShareSheet } from "./sheets.tsx";
import { Confirm, type Asking } from "./ui.tsx";
import type { Act } from "./use-board.ts";

const MAKE_ONE = "This is a sample board. Press New board to make your own.";

// WHY: the board on the landing page is the real board screen over a board kept in this tab, so everything a visitor presses works, and its agents carry on working while they watch
export function DemoBoard() {
  const [demo, setDemo] = useState<Demo>(() => makeDemo());
  const state = useRef(demo);
  const apply = useCallback((run: (current: Demo) => Demo) => {
    state.current = run({ ...state.current });
    setDemo(state.current);
  }, []);
  const [selected, setSelected] = useState<string | null>(() => (matchMedia("(max-width: 720px)").matches ? null : "tsk_copy"));
  const [mode, setMode] = useState<"list" | "columns">("list");
  const [sheet, setSheet] = useState<"share" | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [, navigate] = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const later = useCallback((ms: number, run: (current: Demo) => Demo) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      apply(run);
    }, ms);
    timers.current.add(timer);
  }, [apply]);

  useEffect(() => {
    const held = timers.current;
    return () => held.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let step = 0;
    let beat: ReturnType<typeof setInterval> | undefined;
    const watch = new IntersectionObserver(([entry]) => {
      clearInterval(beat);
      if (!entry?.isIntersecting || step >= SCRIPT.length) return;
      beat = setInterval(() => {
        const next = SCRIPT[step++];
        if (next) apply(next);
        if (step >= SCRIPT.length) clearInterval(beat);
      }, 4500);
    }, { threshold: 0.4 });
    watch.observe(element);
    return () => {
      watch.disconnect();
      clearInterval(beat);
    };
  }, [apply]);

  const act = useCallback<Act>(
    async <T,>(method: string, path: string, body?: object) => {
      const done = demoAct({ ...state.current }, method, path, (body ?? {}) as Record<string, unknown>, later);
      state.current = done.demo;
      setDemo(done.demo);
      if (done.result === null && method !== "GET") toast(MAKE_ONE);
      return done.result as T | null;
    },
    [later]
  );

  const go = useCallback<BoardProps["go"]>(
    (to) => {
      if (to.fresh) void newBoard(navigate);
      else if (to.home) box.current?.closest("section")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      else if (to.board) toast(MAKE_ONE);
      else if (to.sheet === "share") setSheet("share");
      else if (to.sheet === "connect") toast("Make your own board, then connect an agent from Share.");
      else if (to.mode) setMode(to.mode);
      else if ("task" in to) setSelected(to.task ?? null);
    },
    [navigate]
  );

  return (
    <div ref={box} style={{ height: "100%" }} aria-label="A sample board you can try">
      <BoardScreen view={demo.view} detail={detailOf(demo, selected)} selected={selected} mode={mode} demo act={act} ask={setAsking} fetcher={demoFile} go={go} />
      {sheet && <ShareSheet view={demo.view} act={act} ask={setAsking} onClose={() => setSheet(null)} connect={() => (setSheet(null), go({ sheet: "connect" }))} />}
      {asking && <Confirm asking={asking} onClose={() => setAsking(null)} />}
    </div>
  );
}
