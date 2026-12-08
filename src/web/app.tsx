import { useCallback, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import { remember, secretOf } from "./api.ts";
import { BoardScreen, type BoardProps } from "./board.tsx";
import { Door, Notice } from "./doors.tsx";
import { Guide } from "./guide.tsx";
import { Landing, newBoard } from "./landing.tsx";
import { ConnectSheet, ShareSheet } from "./sheets.tsx";
import { Confirm, Toasts, type Asking } from "./ui.tsx";
import { personToken } from "../shared/contract.ts";
import { useAttention } from "./notify.ts";
import type { Fetcher } from "./task.tsx";
import { useBoard } from "./use-board.ts";

const SECRET = /^#([1-9A-HJ-NP-Za-km-z]{32})$/;
const INVITE = /^#i\.([1-9A-HJ-NP-Za-km-z]{32})$/;
const MODE = "wb:mode";

// WHY: a personal link carries its secret after the #, which browsers never send anywhere; it is kept on this device and taken out of the address bar at once
function arrive(id: string): { secret: string | null; spare: string | null; invite: string | null } {
  const own = SECRET.exec(location.hash)?.[1] ?? null;
  const invite = INVITE.exec(location.hash)?.[1] ?? null;
  const held = secretOf(id);
  if (own && !held) remember(id, own);
  if (own || invite) history.replaceState(null, "", location.pathname);
  return { secret: held ?? own, spare: held && own && own !== held ? own : null, invite: invite && !held ? `${id}.${invite}` : null };
}

function BoardRoute({ id, task }: { id: string; task: string | null }) {
  const [, navigate] = useLocation();
  const [door, setDoor] = useState(() => arrive(id));
  const [sheet, setSheet] = useState<"share" | "connect" | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [mode, setMode] = useState<"list" | "columns">(() => (localStorage.getItem(MODE) === "columns" ? "columns" : "list"));
  const { view, detail, gone, act, secret } = useBoard(id, door.invite ? null : door.secret, door.spare, task);

  useAttention(view);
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
      else if (to.sheet) setSheet(to.sheet);
      else if (to.mode) {
        localStorage.setItem(MODE, to.mode);
        setMode(to.mode);
      } else if ("task" in to) navigate(to.task ? `/b/${id}/t/${to.task}` : `/b/${id}`);
    },
    [id, navigate]
  );

  if (door.invite) return <Door kind="invite" code={door.invite} onIn={() => setDoor({ secret: secretOf(id), spare: null, invite: null })} />;
  if (!door.secret) return <Notice title="You need your own link" text="A board opens only from a personal link, and this device doesn't have one for it. If it's your board, open it where you made it and choose Open on your phone from the board's menu. If someone shared it with you, ask them for a new link." />;
  if (gone) return <Notice title={gone.code === "board_gone" ? "This board is gone" : "Your link was taken back"} text={gone.code === "board_gone" ? "It was deleted, or nobody used it for a long time." : "Someone who manages this board removed your access. Ask them for a new link."} />;
  if (!view) return <div className="wb" style={{ minHeight: "100dvh" }} />;

  return (
    <>
      <BoardScreen view={view} detail={detail} selected={task} mode={mode} secret={secret ?? undefined} act={act} ask={setAsking} fetcher={fetcher} go={go} />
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
  if (!code) return <Notice title="This link can't be used" text="It's missing its second half. Ask your agent to send the whole claim link again." />;
  return <Door kind="claim" code={code} onIn={(board) => navigate(`/b/${board}`)} />;
}

export function App() {
  return (
    <>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/agents" component={Guide} />
        <Route path="/claim/:id">{(params) => <ClaimRoute id={params.id} />}</Route>
        <Route path="/b/:id/t/:task">{(params) => <BoardRoute key={params.id} id={params.id} task={params.task} />}</Route>
        <Route path="/b/:id">{(params) => <BoardRoute key={params.id} id={params.id} task={null} />}</Route>
        <Route>
          <Notice title="Nothing here" text="That address doesn't lead anywhere." />
        </Route>
      </Switch>
      <div className="wb">
        <Toasts />
      </div>
    </>
  );
}
