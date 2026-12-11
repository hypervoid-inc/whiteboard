import { hookUrl } from "./hooks.ts";
import { ROUTINE_URL } from "../shared/contract.ts";

// WHY: a cloud agent is a vendor's own agent started by the board for each task given to it: Cursor, Devin, Jules, a Claude Code routine, or any address that takes a brief. Each preset follows its vendor's public API as Construct uses it (Cursor Cloud Agents v1, Devin v3, Jules v1alpha, a routine's /fire trigger)
export const CLOUD_SERVICES = ["cursor", "devin", "jules", "routine", "url"] as const;
export type CloudService = (typeof CLOUD_SERVICES)[number];
export const CLOUD_NAMES: Record<CloudService, string> = { cursor: "Cursor", devin: "Devin", jules: "Jules", routine: "Claude Code routine", url: "Any address" };

export interface Kept {
  key?: string;
  url?: string;
  org?: string;
  repo?: string;
  branch?: string;
}

export interface Ran {
  state: "running" | "done" | "failed";
  result?: string;
  link?: string;
}

export class CloudError extends Error {}

const TIMEOUT_MS = 15_000;
const RESULT_MOST = 2000;
export const FIRST_CHECK_MS = 5 * 60_000;
export const CHECK_MS = 10 * 60_000;
export const CHECKS_MOST = 72;
export const RUN_MS = 12 * 60 * 60_000;
const ID = /^[\w.:/-]{1,200}$/;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

const linkOf = (value: unknown): string | undefined => (typeof value === "string" && /^https:\/\/\S{1,2000}$/.test(value) ? value : undefined);
const idOf = (value: unknown): string => {
  if (typeof value === "string" && ID.test(value)) return value;
  throw new CloudError("sent back something Whiteboard couldn't read");
};
const field = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((at, key) => (typeof at === "object" && at !== null ? Reflect.get(at, key) : undefined), value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const said = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim().slice(0, RESULT_MOST) : undefined);
const bearer = (key: string | undefined): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {});

// WHY: every call leaves for a fixed vendor host or an address that passed the public-address check, never follows a redirect, and gives up after 15 seconds
async function call(url: string, headers: Record<string, string>, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "User-Agent": "Whiteboard", Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  }).catch((error: unknown) => {
    throw new CloudError(error instanceof Error && error.name === "TimeoutError" ? "took too long to answer" : "couldn't be reached");
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new CloudError(response.status === 401 || response.status === 403 ? "didn't accept the key" : `answered ${response.status}`);
  }
  return response.json().catch(() => ({}));
}

interface Service {
  start(kept: Kept, brief: string, task: { id: string; title: string }, token: string): Promise<{ run?: Record<string, string>; link?: string }>;
  check?(kept: Kept, run: Record<string, string>): Promise<Ran>;
}

export const SERVICES: Record<CloudService, Service> = {
  cursor: {
    async start(kept, brief, task) {
      const made = await call("https://api.cursor.com/v1/agents", bearer(kept.key), { prompt: { text: brief }, name: task.title.slice(0, 100), autoCreatePR: true, ...(kept.repo ? { repos: [{ url: `https://github.com/${kept.repo}` }] } : {}) });
      const link = linkOf(field(made, "agent", "url"));
      return { run: { agent: idOf(field(made, "agent", "id")), run: idOf(field(made, "run", "id")) }, ...(link ? { link } : {}) };
    },
    async check(kept, run) {
      const got = await call(`https://api.cursor.com/v1/agents/${idOf(run.agent)}/runs/${idOf(run.run)}`, bearer(kept.key));
      const status = field(got, "status");
      const pr = list(field(got, "git", "branches")).map((one) => linkOf(field(one, "prUrl"))).find(Boolean);
      const result = said(field(got, "result"));
      if (status === "FINISHED") return { state: "done", ...(result ? { result } : {}), ...(pr ? { link: pr } : {}) };
      return status === "ERROR" || status === "CANCELLED" || status === "EXPIRED" ? { state: "failed", result: `Cursor's run ended as ${status.toLowerCase()}.` } : { state: "running" };
    }
  },
  devin: {
    async start(kept, brief, task, token) {
      const made = await call(`https://api.devin.ai/v3/organizations/${encodeURIComponent(kept.org ?? "")}/sessions`, bearer(kept.key), { prompt: brief, title: task.title, session_secrets: [{ key: "WHITEBOARD_KEY", value: token, sensitive: true }] });
      const link = linkOf(field(made, "url"));
      return { run: { session: idOf(field(made, "session_id")) }, ...(link ? { link } : {}) };
    },
    async check(kept, run) {
      const got = await call(`https://api.devin.ai/v3/organizations/${encodeURIComponent(kept.org ?? "")}/sessions/${idOf(run.session)}`, bearer(kept.key));
      const status = field(got, "status");
      const pr = list(field(got, "pull_requests")).map((one) => linkOf(field(one, "pr_url"))).find(Boolean);
      if (status === "exit") return { state: "done", ...(pr ? { link: pr } : {}) };
      return status === "error" ? { state: "failed", result: "Devin's session ended with an error." } : { state: "running" };
    }
  },
  jules: {
    async start(kept, brief, task) {
      if (!kept.repo) throw new CloudError("needs a GitHub repo");
      const made = await call("https://jules.googleapis.com/v1alpha/sessions", { "X-Goog-Api-Key": kept.key ?? "" }, { prompt: brief, title: task.title, sourceContext: { source: `sources/github/${kept.repo}`, githubRepoContext: { startingBranch: kept.branch || "main" } }, automationMode: "AUTO_CREATE_PR" });
      const name = idOf(field(made, "name"));
      if (!/^sessions\/[\w-]+$/.test(name)) throw new CloudError("sent back something Whiteboard couldn't read");
      const link = linkOf(field(made, "url"));
      return { run: { session: name }, ...(link ? { link } : {}) };
    },
    async check(kept, run) {
      const name = idOf(run.session);
      if (!/^sessions\/[\w-]+$/.test(name)) return { state: "failed", result: "Whiteboard lost track of the Jules session." };
      const got = await call(`https://jules.googleapis.com/v1alpha/${name}`, { "X-Goog-Api-Key": kept.key ?? "" });
      const state = field(got, "state");
      const pr = list(field(got, "outputs")).map((one) => linkOf(field(one, "pullRequest", "url"))).find(Boolean);
      if (state === "COMPLETED") return { state: "done", ...(pr ? { link: pr } : {}) };
      return state === "FAILED" ? { state: "failed", result: "Jules couldn't finish the session." } : { state: "running" };
    }
  },
  routine: {
    async start(kept, brief) {
      if (!kept.url || !ROUTINE_URL.test(kept.url)) throw new CloudError("needs the routine's fire address");
      const made = await call(kept.url, { ...bearer(kept.key), "anthropic-beta": "experimental-cc-routine-2026-04-01", "anthropic-version": "2023-06-01" }, { text: brief });
      const link = linkOf(field(made, "claude_code_session_url"));
      return link ? { link } : {};
    }
  },
  url: {
    async start(kept, brief, task) {
      if (!kept.url) throw new CloudError("needs an address");
      await call(kept.url, bearer(kept.key), { text: brief, task: task.id });
      return {};
    }
  }
};

// WHY: what a person types when adding a cloud agent is checked here, so a wrong key shape or a private address never gets stored
export function keptOf(service: CloudService, given: Record<string, unknown>, local: boolean): Kept | string {
  const text = (key: string, most: number) => (typeof given[key] === "string" ? (given[key] as string).trim().slice(0, most) : "");
  const key = text("key", 4096);
  const kept: Kept = {};
  if (key) {
    if (!/^\S{8,4096}$/.test(key)) return "That key doesn't look right.";
    kept.key = key;
  }
  if (service !== "url" && !kept.key) return `${CLOUD_NAMES[service]} needs its key.`;
  if (service === "devin") {
    const org = text("org", 100);
    if (!/^[\w-]{1,100}$/.test(org)) return "Devin needs your organization id.";
    kept.org = org;
  }
  const repo = text("repo", 201);
  if (repo) {
    if (!REPO.test(repo)) return "A repo is written owner/name, like acme/site.";
    kept.repo = repo;
  }
  if (service === "jules" && !kept.repo) return "Jules needs the GitHub repo it works in, like acme/site.";
  const branch = text("branch", 100);
  if (branch) kept.branch = branch;
  if (service === "routine") {
    const url = text("url", 300);
    if (!ROUTINE_URL.test(url)) return "Copy the address from the routine's API trigger. It ends in /fire.";
    kept.url = url;
  }
  if (service === "url") {
    const url = hookUrl(text("url", 2000), local);
    if (!url) return "The address must be https on the public internet.";
    kept.url = url;
  }
  return kept;
}
