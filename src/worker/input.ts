import { cut, type Code, type Refusal } from "../shared/contract.ts";

export class Refused extends Error {
  constructor(
    readonly code: Code,
    message: string,
    readonly next: string,
    readonly retryAfter?: number,
    readonly after?: () => void
  ) {
    super(message);
  }
}

export function refuse(code: Code, message: string, next: string, retryAfter?: number, after?: () => void): never {
  throw new Refused(code, message, next, retryAfter, after);
}

export const refusal = (code: Code, message: string, next: string, retryAfter?: number): Refusal => ({ error: { code, message, next, ...(retryAfter ? { retry_after: retryAfter } : {}) } });

export type Args = Record<string, unknown>;

export const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);

// WHY: control characters other than a newline or a tab are taken out of text before it's kept, so a secret is looked for in text as it will be kept too
const CONTROL = /(?![\n\t])\p{Cc}/gu;

const wordsIn = (value: unknown): string[] => (typeof value === "string" ? [value.replace(CONTROL, "")] : Array.isArray(value) ? value.flatMap(wordsIn) : isRecord(value) ? Object.values(value).flatMap(wordsIn) : []);

// WHY: a secret can ride in what a call says or inside a file it sends as base64, so both are read for one
export function secretsIn(input: unknown, shape: RegExp): string[] {
  const texts = [JSON.stringify(input ?? null), ...wordsIn(input)];
  for (const file of isRecord(input) && Array.isArray(input.files) ? input.files : []) {
    if (!isRecord(file) || typeof file.base64 !== "string") continue;
    try {
      texts.push(atob(file.base64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "")));
    } catch {
      continue;
    }
  }
  return [...new Set(texts.flatMap((said) => said.match(shape) ?? []))];
}

export function text(args: Args, key: string, most: number, required = false): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") {
    if (required) refuse("invalid", `${key} is missing.`, `Send ${key}, up to ${most} characters.`);
    return undefined;
  }
  if (typeof value !== "string") refuse("invalid", `${key} takes text.`, `Send ${key} as a string.`);
  // WHY: control characters other than a newline or a tab are never meant, and text made only of them would be stored empty
  const clean = value.replace(/\r\n/g, "\n").replace(CONTROL, "").trim();
  if (!clean) {
    if (required) refuse("invalid", `${key} is empty.`, `Send ${key}, up to ${most} characters.`);
    return undefined;
  }
  if (clean.length > most) refuse("invalid", `${key} takes up to ${most} characters; yours has ${clean.length}.`, `Shorten ${key} and send it again.`);
  return clean;
}

export function flag(args: Args, key: string): boolean {
  const value = args[key];
  return value === true || value === "true" || value === "1" || value === 1;
}

// WHY: a filter sent as "yes" must not quietly read as no filter at all
export function bool(args: Args, key: string): boolean {
  const value = args[key];
  if (value === undefined || value === null || value === "" || value === false || value === "false" || value === "0" || value === 0) return false;
  if (value === true || value === "true" || value === "1" || value === 1) return true;
  return refuse("invalid", `${key} takes true or false.`, `Send ${key} as true, or leave it out.`);
}

export function count(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(number) || number < 0) refuse("invalid", `${key} takes a whole number.`, `Send ${key} as a number.`);
  return number;
}

export function strings(args: Args, key: string, most: number): string[] {
  const value = args[key];
  if (value === undefined || value === null || value === "") return [];
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : refuse("invalid", `${key} takes a list.`, `Send ${key} as a list of strings.`);
  const out = [...new Set(list.map((item) => (typeof item === "string" || typeof item === "number" ? String(item).trim() : refuse("invalid", `${key} takes a list of strings.`, `Send ${key} as a list of strings.`))).filter(Boolean))];
  if (out.length > most) refuse("invalid", `${key} takes up to ${most}; yours has ${out.length}.`, `Send fewer in ${key}.`);
  return out;
}

export function plain(value: unknown, most: number): string {
  if (typeof value !== "string") return "";
  const clean = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} ._'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return cut(clean, most).trim();
}

export function oneLine(value: unknown, most: number): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
  return cut(clean, most).trim();
}
