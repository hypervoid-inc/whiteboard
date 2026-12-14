import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, Switch, useLocation } from "wouter";
import { remember, secretOf } from "./api.ts";
import { BoardScreen, type BoardProps } from "./board.tsx";
import { Consent, Door, Notice, Stage } from "./doors.tsx";
import { Guide } from "./guide.tsx";
import { Landing, newBoard } from "./landing.tsx";
import { ConnectSheet, ShareSheet } from "./sheets.tsx";
import { Confirm, Skeleton, Toasts, type Asking } from "./ui.tsx";
import { isClosed, personToken } from "../shared/contract.ts";
import { reportError, setBoard, track } from "./analytics.ts";
import { useAttention } from "./notify.ts";
import type { Fetcher } from "./task.tsx";
import { useBoard } from "./use-board.ts";

const SECRET = /^#([1-9A-HJ-NP-Za-km-z]{32})$/;
const INVITE = /^#i\.([1-9A-HJ-NP-Za-km-z]{32})$/;
const MODE = "wb:mode";

// WHY: a personal link carries its secret after the #, which browsers never send anywhere; it is kept on this device and taken out of the address bar at once
function arrive(id: string): { secret: string | null; spare: string | null; invite: string | null; later?: string | null } {
  const own = SECRET.exec(location.hash)?.[1] ?? null;
  const invite = INVITE.exec(location.hash)?.[1] ?? null;
  const held = secretOf(id);
  if (own && !held) remember(id, own);
  if (own || invite) history.replaceState(null, "", location.pathname);
  // WHY: an invite opened on a device that already holds a link is kept aside, and used only if that link turns out to be taken back
  return { secret: held ?? own, spare: held && own && own !== held ? own : null, invite: invite && !held ? `${id}.${invite}` : null, later: invite && held ? `${id}.${invite}` : null };
}

// WHY: while the board loads, its frame is already there, so nothing jumps when the tasks arrive
const Loading = () => (
  <div className="wb w-app" aria-busy="true">
    <header className="w-top" />
    <div className="w-body">
      <main className="w-list">
        <Skeleton lines={6} />
      </main>
    </div>
  </div>
);

function BoardRoute({ id, task }: { id: string; task: string | null }) {
  const [, navigate] = useLocation();
  const [door, setDoor] = useState(() => arrive(id));
  const [sheet, setSheet] = useState<"share" | "connect" | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  // WHY: a board opens on the canvas unless this device chose the list
  const [mode, setMode] = useState<"list" | "columns">(() => {
    try {
      return localStorage.getItem(MODE) === "list" ? "list" : "columns";
    } catch {
      return "columns";
    }
  });
  const { view, detail, missing, gone, failed, act, read, secret, retry, live } = useBoard(id, door.invite ? null : door.secret, door.spare, task);

  useAttention(view);
  // What happens on this board is grouped under it in PostHog, and its opening says what it held
  useEffect(() => {
    setBoard(id);
    return () => setBoard(null);
  }, [id]);
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!view || opened.current === id) return;
    opened.current = id;
    const active = view.members.filter((member) => member.status === "active");
    track("board_opened", { view: mode === "columns" ? "canvas" : "list", people: active.filter((member) => member.kind === "person").length, agents: active.filter((member) => member.kind === "agent").length, open_tasks: view.tasks.filter((one) => !isClosed(one.state)).length, lists: view.lists.length, empty: view.tasks.length === 0 });
  }, [view, id, mode]);
  const fetcher = useCallback<Fetcher>(
    async (owner, file) => {
      if (!secret) return null;
      const got = await fetch(`/api/v1/tasks/${owner}/files/${file.id}`, { headers: { Authorization: `Bearer ${personToken(id, secret)}` } }).catch(() => null);
      return got?.ok ? got.blob() : null;
    },
    [id, secret]
  );

  const go = useCallback<BoardProps["go"]>(
    (to) => {
      if (to.home) navigate("/");
      else if (to.fresh) void newBoard(navigate);
      else if (to.board) navigate(`/b/${to.board}`);
      else if (to.sheet) {
        setSheet(to.sheet);
        track("sheet_opened", { sheet: to.sheet });
      } else if (to.mode) {
        track("view_switched", { to: to.mode === "columns" ? "canvas" : "list" });
        try {
          localStorage.setItem(MODE, to.mode);
        } catch {
          // WHY: with site storage blocked the choice lasts this visit only
        }
        setMode(to.mode);
      } else if ("task" in to) navigate(to.task ? `/b/${id}/t/${to.task}` : `/b/${id}`);
    },
    [id, navigate]
  );

  if (door.invite) return <Door kind="invite" code={door.invite} onIn={() => setDoor({ secret: secretOf(id), spare: null, invite: null })} />;
  if (!door.secret) return <Notice title="You need your own link" text="This device doesn't have your link to this board. Open the board on a device you've used it on and choose Open on your phone from its menu. If someone shared it with you, ask them for a new link." />;
  if (gone?.code === "key_revoked" && door.later) return <Door kind="invite" code={door.later} onIn={() => setDoor({ secret: secretOf(id), spare: null, invite: null })} />;
  if (gone) return <Notice title={gone.code === "board_gone" ? "This board is gone" : "Your link stopped working"} text={gone.code === "board_gone" ? "It was deleted, or nobody used it for a long time." : "It may not have been copied whole, or someone who manages this board removed it. Ask them for a new link."} />;
  if (!view && failed)
    return (
      <Stage>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1>Couldn't load this board</h1>
          <p className="w-dim">Whiteboard didn't answer. Your link is still good.</p>
        </div>
        <button type="button" className="primary block" onClick={() => void retry()}>
          Try again
        </button>
      </Stage>
    );
  if (!view) return <Loading />;

  return (
    <>
      <BoardScreen view={view} detail={detail} missing={missing} selected={task} mode={mode} secret={secret ?? undefined} act={act} read={read} presence={live} ask={setAsking} fetcher={fetcher} go={go} />
      {sheet === "share" && (
        <div className="wb">
          <ShareSheet view={view} act={act} ask={setAsking} onClose={() => setSheet(null)} connect={() => setSheet("connect")} />
        </div>
      )}
      {asking && (
        <div className="wb">
          <Confirm asking={asking} onClose={() => setAsking(null)} />
        </div>
      )}
      {sheet === "connect" && (
        <div className="wb">
          <ConnectSheet view={view} act={act} onClose={() => setSheet(null)} guide={() => window.open("/agents", "_blank", "noopener")} />
        </div>
      )}
    </>
  );
}

function ClaimRoute({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const [code] = useState(() => {
    const secret = SECRET.exec(location.hash)?.[1];
    if (secret) history.replaceState(null, "", location.pathname);
    return secret ? `${id}.${secret}` : null;
  });
  if (!code) return <Notice title="This link is incomplete" text="Part of it is missing. Ask your agent to send the whole link again." />;
  return <Door kind="claim" code={code} onIn={(board) => navigate(`/b/${board}`)} />;
}

// WHY: one throw anywhere would otherwise unmount everything and leave a blank page
class Catch extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    reportError(error, { boundary: "app" });
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Stage>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1>Something went wrong</h1>
          <p className="w-dim">Your boards and links are safe.</p>
        </div>
        <button type="button" className="primary block" onClick={() => location.reload()}>
          Reload
        </button>
      </Stage>
    );
  }
}

export function App() {
  return (
    <Catch>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/agents" component={Guide} />
        <Route path="/oauth/authorize" component={Consent} />
        <Route path="/claim/:id">{(params) => <ClaimRoute id={params.id} />}</Route>
        <Route path="/b/:id/t/:task">{(params) => <BoardRoute key={params.id} id={params.id} task={params.task} />}</Route>
        <Route path="/b/:id">{(params) => <BoardRoute key={params.id} id={params.id} task={null} />}</Route>
        <Route>
          <Notice title="Nothing here" text="There's no page at this address." />
        </Route>
      </Switch>
      <div className="wb">
        <Toasts />
      </div>
    </Catch>
  );
}
