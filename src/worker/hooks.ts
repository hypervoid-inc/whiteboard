import { ROUTINE_URL } from "../shared/contract.ts";

// WHY: an agent that isn't looping can still be woken: the board posts a signed pointer to the agent's own address when something lands for it. The pointer names the board and a cursor only, never a task's words, so the address learns nothing it couldn't read with the key
export const HOOK_EVENT = "task.pointer";
export const HOOK_FAILS = 3;
export const HOOK_REST_MS = 5 * 60_000;
export const SUB_LEAST_MS = 5 * 60_000;
export const SUB_USUAL_MS = 60 * 60_000;
export const SUB_MOST_MS = 24 * 60 * 60_000;
const HOOK_TIMEOUT_MS = 10_000;
const URL_MOST = 2000;
const ECHO_MOST = 4096;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export function hookSecret(): string {
  return `whsec_${toBase64(crypto.getRandomValues(new Uint8Array(32)))}`;
}

// WHY: Standard Webhooks secrets are whsec_ and the base64 of 24 to 64 random bytes, so any of its libraries can check the board's calls
export function isHookSecret(value: unknown): value is string {
  if (typeof value !== "string" || !/^whsec_(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false;
  const bytes = ((value.length - 6) / 4) * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);
  return bytes >= 24 && bytes <= 64;
}

// WHY: Standard Webhooks signs "<id>.<timestamp>.<body>" with HMAC-SHA256 under the bytes after whsec_
export async function signHook(secret: string, id: string, timestamp: number, body: string): Promise<string> {
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return `v1,${toBase64(new Uint8Array(signed))}`;
}

// WHY: a Claude Code routine's API trigger starts a fresh session with a brief; its token is sealed like a hook's secret
export const isRoutine = (url: string) => ROUTINE_URL.test(url);
export const isRoutineToken = (value: unknown): value is string => typeof value === "string" && /^\S{8,4096}$/.test(value);

const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|lan|home\.arpa|intranet|corp)$/;
// WHY: a name with one trailing dot is the same host, so the dot goes before the name is checked
export const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, "");
export const privateHost = (host: string) => PRIVATE_NAMES.test(host);

// WHY: a hook may only reach the public internet, so the board can't be pointed at something on a private network; any address written as numbers is refused outright
export function hookUrl(value: unknown, local: boolean): string | null {
  if (typeof value !== "string" || !value || value.length > URL_MOST || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password) return null;
  const host = hostOf(url);
  if (local && url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) return url.toString();
  if (url.protocol !== "https:" || !host.includes(".") || privateHost(host)) return null;
  if (/^[\d.]+$/.test(host) || host.startsWith("[") || host.includes(":")) return null;
  return url.toString();
}

export async function postSigned(url: string, secret: string, id: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
  const timestamp = Math.floor(Date.now() / 1000);
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Whiteboard", "webhook-id": id, "webhook-timestamp": String(timestamp), "webhook-signature": await signHook(secret, id, timestamp, body), ...headers },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(HOOK_TIMEOUT_MS)
  });
}

async function head(response: Response, most: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  while (text.length < most) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return text;
}

// WHY: MCP Events asks the address to echo a challenge before anything else goes to it, so a key can't aim calls at someone else's server
export async function verifyHook(url: string, secret: string, sub: string): Promise<boolean> {
  const challenge = toBase64(crypto.getRandomValues(new Uint8Array(24))).replace(/[+/=]/g, "");
  try {
    const response = await postSigned(url, secret, `msg_verification_${crypto.randomUUID().replaceAll("-", "")}`, JSON.stringify({ type: "verification", challenge }), { "X-MCP-Subscription-Id": sub });
    const said = await head(response, ECHO_MOST).catch(() => "");
    if (response.status < 200 || response.status >= 300) return false;
    const got: unknown = Reflect.get(Object(JSON.parse(said)), "challenge");
    return typeof got === "string" && got === challenge;
  } catch {
    return false;
  }
}

export type HookRow = {
  hook_url: string | null;
  hook_secret: string | null;
  hook_sub: string | null;
  hook_until: number | null;
  hook_fails: number;
  hook_failed_at: number | null;
};

export interface HookHost {
  board(): string;
  local: boolean;
  row(member: string): HookRow | undefined;
  open(member: string, sealed: string): Promise<string>;
  result(member: string, url: string, ok: boolean): void;
  expired(member: string, url: string): void;
  later(work: Promise<unknown>): void;
  awake(member: string): boolean;
  skipped(member: string): void;
  brief(): string;
}

// WHY: an agent gets at most one call in flight; pointers that land meanwhile fold into the newest, and an address that keeps failing rests for 5 minutes
export class Hooks {
  #pending = new Map<string, number | null>();

  constructor(private host: HookHost) {}

  send(member: string, cursor: number) {
    if (this.#pending.has(member)) {
      this.#pending.set(member, cursor);
      return;
    }
    this.#pending.set(member, null);
    this.host.later(this.drain(member, cursor));
  }

  private async drain(member: string, first: number) {
    try {
      for (let cursor: number | null = first; cursor !== null; ) {
        await this.deliver(member, cursor);
        cursor = this.#pending.get(member) ?? null;
        this.#pending.set(member, null);
      }
    } finally {
      this.#pending.delete(member);
    }
  }

  private async deliver(member: string, cursor: number) {
    const row = this.host.row(member);
    const now = Date.now();
    if (!row?.hook_url || !row.hook_secret) return;
    if (row.hook_until !== null && row.hook_until <= now) return this.host.expired(member, row.hook_url);
    if (row.hook_fails >= HOOK_FAILS && row.hook_failed_at !== null && now - row.hook_failed_at < HOOK_REST_MS) return;
    const url = hookUrl(row.hook_url, this.host.local);
    if (!url) return;
    if (isRoutine(url)) return this.fire(member, url, row.hook_secret);
    const timestamp = new Date(now).toISOString();
    const data = { board: this.host.board(), cursor };
    const body = row.hook_sub ? JSON.stringify({ eventId: `ptr_${cursor}`, name: HOOK_EVENT, timestamp, data, cursor: String(cursor) }) : JSON.stringify({ type: HOOK_EVENT, timestamp, data });
    const ok = await this.host
      .open(member, row.hook_secret)
      .then((secret) => postSigned(url, secret, `msg_${crypto.randomUUID().replaceAll("-", "")}`, body, row.hook_sub ? { "X-MCP-Subscription-Id": row.hook_sub } : {}))
      .then(
        async (response) => {
          await response.body?.cancel();
          return response.status >= 200 && response.status < 300;
        },
        () => false
      );
    this.host.result(member, row.hook_url, ok);
  }

  // WHY: a routine starts a whole session, so it fires only for an agent that isn't already calling the board, and its brief names no task; a wake skipped for that is kept, so the board can fire it once the agent is quiet
  private async fire(member: string, url: string, sealed: string) {
    if (this.host.awake(member)) return this.host.skipped(member);
    const ok = await this.host
      .open(member, sealed)
      .then((token) =>
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": "Whiteboard", Authorization: `Bearer ${token}`, "anthropic-beta": "experimental-cc-routine-2026-04-01", "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ text: this.host.brief() }),
          redirect: "manual",
          signal: AbortSignal.timeout(HOOK_TIMEOUT_MS)
        })
      )
      .then(
        async (response) => {
          await response.body?.cancel();
          return response.ok;
        },
        () => false
      );
    this.host.result(member, url, ok);
  }
}
