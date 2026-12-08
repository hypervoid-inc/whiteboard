const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const LOWER = "23456789abcdefghjkmnpqrstuvwxyz";
const UPPER = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function pick(alphabet: string, length: number): string {
  const most = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < most && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

export const boardId = () => pick(ALNUM, 10);
export const secret = () => pick(BASE58, 32);
export const joinCode = () => pick(UPPER, 8);
export const taskId = () => `tsk_${pick(LOWER, 5)}`;
export const memberId = (kind: "person" | "agent") => `${kind === "person" ? "p" : "a"}_${pick(LOWER, 6)}`;
export const shortId = () => pick(LOWER, 8);

export async function hash(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
