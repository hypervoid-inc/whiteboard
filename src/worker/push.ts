// WHY: Web Push reaches a person with no tab open; it is signed (VAPID, RFC 8292) and encrypted for that one browser (RFC 8291) here in the Worker, by hand, so no dependency is needed
import { hostOf, privateHost } from "./hooks.ts";

const encoder = new TextEncoder();
const RECORD = 4096;
type Bytes = Uint8Array<ArrayBuffer>;

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const base64url = (bytes: Bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromBase64url = (text: string): Bytes => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/") + "===".slice((text.length + 3) % 4)), (char) => char.charCodeAt(0));
const join = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

// WHY: a push service is any https address a browser handed over; it must be public, so the board can't be aimed at a private network
export function subscriptionOf(given: unknown): Subscription | null {
  if (typeof given !== "object" || given === null) return null;
  const { endpoint, keys } = given as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 2000 || !URL.canParse(endpoint)) return null;
  const url = new URL(endpoint);
  // WHY: a push goes only to a push service on the public internet, checked as a hook's address is
  const host = hostOf(url);
  if (url.protocol !== "https:" || !host.includes(".") || privateHost(host) || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  if (typeof keys?.p256dh !== "string" || typeof keys.auth !== "string" || !/^[\w-]{80,100}$/.test(keys.p256dh) || !/^[\w-]{16,32}$/.test(keys.auth)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

async function vapid(endpoint: string, publicKey: string, privateKey: string): Promise<string> {
  const raw = fromBase64url(publicKey);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: privateKey, x: base64url(raw.slice(1, 33)), y: base64url(raw.slice(33, 65)), ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = base64url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64url(encoder.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://whiteboard.construct.computer" })));
  const signed = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${base64url(signed)}, k=${publicKey}`;
}

async function encrypt(subscription: Subscription, payload: Bytes): Promise<Bytes> {
  const userPublic = fromBase64url(subscription.keys.p256dh);
  const auth = fromBase64url(subscription.keys.auth);
  const mine = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const minePublic = new Uint8Array((await crypto.subtle.exportKey("raw", mine.publicKey)) as ArrayBuffer);
  const theirs = await crypto.subtle.importKey("raw", userPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine.privateKey, 256));
  const ikm = await hmac(await hmac(auth, shared), join(encoder.encode("WebPush: info\0"), userPublic, minePublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, encoder.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hmac(prk, encoder.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(payload, new Uint8Array([2]))));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD);
  return join(salt, size, new Uint8Array([minePublic.length]), minePublic, sealed);
}

// WHY: true means the browser is gone for good (the push service said 404 or 410), so the board forgets that subscription
export async function push(subscription: Subscription, message: object, keys: { publicKey: string; privateKey: string }): Promise<"sent" | "gone" | "failed"> {
  try {
    const body = await encrypt(subscription, encoder.encode(JSON.stringify(message)));
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      headers: { Authorization: await vapid(subscription.endpoint, keys.publicKey, keys.privateKey), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000)
    });
    await response.body?.cancel();
    return response.status === 404 || response.status === 410 ? "gone" : response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
