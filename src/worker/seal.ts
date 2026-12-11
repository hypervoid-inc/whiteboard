// WHY: Whiteboard keeps only hashes of its own links, keys and codes, but a hook's secret or a cloud agent's vendor key has to be read back to be used, so those are sealed with the Worker's secret and bound to the row they belong to; a sealed value copied to another row won't open
const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

function keyFor(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle
      .importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"])
      .then((base) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("whiteboard"), info: encoder.encode("seal v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
    keys.set(secret, key);
  }
  return key;
}

export class Unsealable extends Error {}

export async function seal(secret: string | undefined, where: string, plain: string): Promise<string> {
  if (!secret) throw new Unsealable("No secret to seal with");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(where) }, await keyFor(secret), encoder.encode(plain));
  return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(box))}`;
}

export async function unseal(secret: string | undefined, where: string, sealed: string): Promise<string> {
  const [version, iv, box] = sealed.split(".");
  if (!secret || version !== "v1" || !iv || !box) throw new Unsealable("Can't open that");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv), additionalData: encoder.encode(where) }, await keyFor(secret), fromBase64(box)).catch(() => {
    throw new Unsealable("Can't open that");
  });
  return new TextDecoder().decode(plain);
}
