// WHY: Whiteboard reports to the same PostHog project as Construct's site and app (v3), so one place shows how people and their agents use all of them; every event says app "whiteboard". The project key is public by design: it can only send events.
export const POSTHOG_KEY = "phc_Wgx6j1nXV6CCqEL602SpqRXrF9fb235klLVzUYHJlpZ";
// WHY: pages send through Construct's own address (PostHog's managed proxy), so a blocker that stops posthog.com doesn't stop it; the Worker sends straight to PostHog's EU region
export const ANALYTICS_HOST = "https://x.construct.computer";
export const POSTHOG_APP_HOST = "https://eu.posthog.com";
export const POSTHOG_INGEST_HOST = "https://eu.i.posthog.com";
export const ANALYTICS_APP = "whiteboard";
export const PRODUCTION_HOST = "whiteboard.construct.computer";

// WHY: a board's link carries its secret after #, keys and person tokens open a board, and claim, invite and join codes let someone in. None of them may reach PostHog, wherever in an event they sit: a URL, a copied text, a link's address or an error message.
const SECRETS: readonly (readonly [RegExp, string])[] = [
  [/wb_live_[A-Za-z0-9_]+/g, "wb_live_[secret]"],
  [/wbp_[A-Za-z0-9_]+/g, "wbp_[secret]"],
  [/whsec_[A-Za-z0-9+/=_-]+/g, "whsec_[secret]"],
  [/\b(Bearer|Basic)(\s+|%20)[A-Za-z0-9._~+/=%-]+/gi, "$1$2[secret]"],
  [/(\/(?:b|claim|invite|join)\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_/-]*)?)#[^\s"'<>]*/g, "$1#[secret]"],
  // the same link inside another link, its slashes and # encoded
  [/(%2F(?:b|claim|invite|join)%2F[A-Za-z0-9_-]+(?:%2F[A-Za-z0-9_-]*)*)%23[^\s"'<>&%]*/gi, "$1%23[secret]"],
  // a code, secret, token or key handed over in a form or a query, encoded or not, wherever a letter doesn't run into it
  [/(?<![A-Za-z])(code|secret|token|key)(=|%3D)[^\s"'&<>%]+/gi, "$1$2[secret]"],
  [/("(?:code|secret|token|key|password)"\s*:\s*")[^"]*/gi, "$1[secret]"]
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRETS) out = out.replace(pattern, replacement);
  return out;
}

const SECRET_NAME = /^(code|secret|token|key|password)$/i;

// Any value, with every secret in it replaced, keeping its shape
// WHY: it walks the value rather than its JSON, since a pattern that ate a JSON escape beside a secret left the whole event unparsed and sent as it was; a property named like a secret is cleared whatever it holds
export function redacted<T>(value: T): T {
  return clear(value) as T;
}

function clear(value: unknown): unknown {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(clear);
  if (value === null || typeof value !== "object") return value;
  const json: unknown = Reflect.get(value, "toJSON");
  if (typeof json === "function") return clear(json.call(value));
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [redact(name), SECRET_NAME.test(name) && typeof item === "string" ? "[secret]" : clear(item)]));
}

// What the app tells PostHog on its own, beside pageviews, clicks, errors and recordings, which PostHog collects by itself
export interface ProductEvents {
  board_opened: { view: "canvas" | "list"; people: number; agents: number; open_tasks: number; lists: number; empty: boolean };
  view_switched: { to: "canvas" | "list" };
  sheet_opened: { sheet: string };
  prompt_copied: { where: "hero" | "agents" };
}
export type ProductEventName = keyof ProductEvents;
