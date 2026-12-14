import type { CaptureResult, PostHogConfig, PostHogInterface as PostHog } from "posthog-js/dist/module.no-external";
import { ANALYTICS_APP, ANALYTICS_HOST, POSTHOG_APP_HOST, POSTHOG_KEY, PRODUCTION_HOST, redacted, type ProductEventName, type ProductEvents } from "../shared/analytics.ts";
import { GUIDE_VERSION } from "../shared/contract.ts";

// WHY: the app's analytics, after v3's (apps/web/src/analytics.ts): PostHog bundled from npm with nothing fetched from PostHog, sent through Construct's own address, started once the page has settled so it never slows what a person is waiting for. Pageviews, clicks, rage and dead clicks, web vitals, errors and session recordings come from PostHog itself; a few product events say what a click can't. Only the live site reports. Nothing that opens a board leaves: the part of an address after # is never kept, every event is cleared of keys, tokens and codes, and what shows a secret on screen is left out of recordings (ph-no-capture).

// A person can try it on a dev server with localStorage "wb:analytics" set to "on"; its events say environment "development"
const environment = (() => {
  if (location.hostname === PRODUCTION_HOST) return "production";
  try {
    return localStorage.getItem("wb:analytics") === "on" ? "development" : null;
  } catch {
    return null;
  }
})();

let client: PostHog | null = null;
let loading = false;
let board: string | null = null;
const waiting: ((posthog: PostHog) => void)[] = [];

function later(run: (posthog: PostHog) => void) {
  if (client) run(client);
  else if (environment && waiting.length < 100) waiting.push(run);
}

export function track<E extends ProductEventName>(event: E, properties: ProductEvents[E]) {
  later((posthog) => posthog.capture(event, properties));
}

export function reportError(error: unknown, context: Record<string, unknown> = {}) {
  later((posthog) => posthog.captureException(error, { ...(board ? { board } : {}), ...context }));
}

// Everything from here on belongs to this board, so PostHog can show a board's whole history and how many boards are active
export function setBoard(id: string | null) {
  if (board === id) return;
  board = id;
  later((posthog) => (id ? posthog.group("board", id) : posthog.resetGroups()));
}

// WHY: the browser's own notes (a size change held to the next frame, another origin's hidden script error, a skipped transition) never mean ours broke
const NOISE = [/^ResizeObserver loop /, /^Script error\.$/, /^(AbortError|InvalidStateError): Skipping view transition/, /^Non-Error promise rejection captured with value: Object Not Found Matching Id:/];

function foreignConsole(one: unknown): boolean {
  if (Reflect.get(Object(Reflect.get(Object(one), "mechanism")), "type") !== "onconsole") return false;
  const frames: unknown = Reflect.get(Object(Reflect.get(Object(one), "stacktrace")), "frames");
  return Array.isArray(frames) && frames.some((frame: unknown) => {
    const file = String(Reflect.get(Object(frame), "filename") ?? "");
    return /^[a-z][\w+.-]*:\/\//i.test(file) && !file.startsWith(`${location.origin}/`);
  });
}

const onlyNoise = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every((one: unknown) => NOISE.some((pattern) => pattern.test(String(Reflect.get(Object(one), "value") ?? ""))) || foreignConsole(one));

// WHY: every event, recordings included, is cleared of secrets before it leaves: a recording's page address carries the board's secret after #, and a copied link or a clicked link's address can carry a code
export function sentEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  if (event.event === "$exception" && onlyNoise(event.properties.$exception_list)) return null;
  const { token, ...rest } = event.properties;
  // An event that can't be cleared isn't sent at all
  try {
    return { ...event, properties: { ...redacted(rest), ...(token === undefined ? {} : { token }), app: ANALYTICS_APP } };
  } catch {
    return null;
  }
}

const early: unknown[] = [];
const keepEarly = (event: ErrorEvent | PromiseRejectionEvent) => {
  if (early.length < 20) early.push(event instanceof PromiseRejectionEvent ? event.reason : (event.error ?? event.message));
};
if (environment) {
  addEventListener("error", keepEarly);
  addEventListener("unhandledrejection", keepEarly);
}

function sendEarly(posthog: PostHog) {
  removeEventListener("error", keepEarly);
  removeEventListener("unhandledrejection", keepEarly);
  for (const error of early.splice(0)) posthog.captureException(error, { boundary: "boot" });
}

const LOAD_AFTER_MS = 1500;

// WHY: PostHog's code is about 150 KB, so it loads once the page has had a moment to settle; what is tracked meanwhile waits in `waiting`, and early errors in `early`
export function startAnalytics() {
  if (!environment || loading || client) return;
  loading = true;
  setTimeout(() => void load(), LOAD_AFTER_MS);
}

async function load() {
  const posthog = await Promise.all([
    import("posthog-js/dist/module.no-external"),
    import("posthog-js/dist/exception-autocapture"),
    import("posthog-js/dist/web-vitals-with-attribution"),
    import("posthog-js/dist/dead-clicks-autocapture"),
    import("posthog-js/dist/tracing-headers")
  ])
    .then(([module]) => module.posthog)
    .catch(() => null);
  if (!posthog) {
    loading = false;
    return;
  }
  bundledOnly();
  posthog.init(POSTHOG_KEY, config());
}

// WHY: nothing is fetched from PostHog's own servers, so an extension that isn't bundled says so instead of loading a script
function bundledOnly() {
  const extensions: unknown = Reflect.get(window, "__PosthogExtensions__");
  if (typeof extensions !== "object" || extensions === null || typeof Reflect.get(extensions, "loadExternalDependency") === "function") return;
  Reflect.set(extensions, "loadExternalDependency", (_posthog: unknown, kind: string, done: (error?: string) => void) => done(Reflect.get(extensions, kind) ? undefined : `${kind} isn't bundled`));
}

function record(posthog: PostHog) {
  void import("posthog-js/dist/posthog-recorder")
    .then(() => posthog.startSessionRecording(true))
    .catch(() => undefined);
}

function config(): Partial<PostHogConfig> {
  return {
    api_host: ANALYTICS_HOST,
    ui_host: POSTHOG_APP_HOST,
    disable_external_dependency_loading: true,
    persistence: "localStorage+cookie",
    cross_subdomain_cookie: false,
    person_profiles: "always",
    capture_pageview: "history_change",
    capture_pageleave: true,
    disable_capture_url_hashes: true,
    capture_exceptions: { capture_unhandled_errors: true, capture_unhandled_rejections: true, capture_console_errors: true },
    capture_performance: { web_vitals: true, web_vitals_attribution: ["CLS", "INP", "LCP"], network_timing: true },
    // WHY: the app's own calls carry this visit's PostHog id and session, so what the Worker records about them sits with the person and their recording
    tracing_headers: [location.hostname],
    autocapture: { capture_copied_text: true },
    rageclick: true,
    capture_heatmaps: true,
    capture_dead_clicks: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    advanced_disable_feature_flags: true,
    enable_recording_console_log: true,
    disable_session_recording: true,
    // WHY: a call's headers carry the person's token and its body can carry a code, so a recording keeps a call's timing and never those
    session_recording: { maskAllInputs: false, maskInputOptions: { password: true }, blockClass: "ph-no-capture", recordHeaders: false, recordBody: false },
    before_send: sentEvent,
    loaded: (posthog) => {
      client = posthog;
      loading = false;
      posthog.register({ app: ANALYTICS_APP, environment, guide_version: GUIDE_VERSION });
      if (board) posthog.group("board", board);
      record(posthog);
      sendEarly(posthog);
      for (const run of waiting.splice(0)) run(posthog);
    }
  };
}
