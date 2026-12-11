// WHY: chat apps that take only a connector address sign in with OAuth: they register themselves, a person allows them on a board in the browser that already holds that board's link, and the token they get is an ordinary agent key. Nothing about a client is stored: its id is its own details, signed with the Worker's secret
const encoder = new TextEncoder();
const URIS_MOST = 5;
const URI_MOST = 2000;
const NAME_MOST = 60;

export interface Client {
  name: string;
  uris: string[];
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));

async function mac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(`oauth client v1:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))));
}

// WHY: a redirect goes back to the app that asked, so it must be https, or a loopback address for an app on the person's own computer
export function redirectOk(value: unknown): value is string {
  if (typeof value !== "string" || value.length > URI_MOST || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
}

export async function signClient(secret: string, client: Client): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify({ n: client.name, r: client.uris })));
  return `wbc_${body}.${await mac(secret, body)}`;
}

export async function readClient(secret: string | undefined, id: unknown): Promise<Client | null> {
  if (!secret || typeof id !== "string" || !id.startsWith("wbc_")) return null;
  const [body, sig] = id.slice(4).split(".");
  if (!body || !sig || (await mac(secret, body)) !== sig) return null;
  try {
    const raw = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as { n?: unknown; r?: unknown };
    if (typeof raw.n !== "string" || !Array.isArray(raw.r) || !raw.r.every(redirectOk)) return null;
    return { name: raw.n, uris: raw.r };
  } catch {
    return null;
  }
}

export function registration(given: unknown): Client | string {
  const body = typeof given === "object" && given !== null ? (given as Record<string, unknown>) : {};
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || uris.length > URIS_MOST || !uris.every(redirectOk)) return `redirect_uris takes 1 to ${URIS_MOST} https addresses, or loopback ones.`;
  const name = typeof body.client_name === "string" && body.client_name.trim() ? [...body.client_name.trim()].filter((char) => char >= " ").join("").slice(0, NAME_MOST) : "An app";
  return { name, uris };
}

export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
}

export function metadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["board"]
  };
}

export const resource = (origin: string) => ({ resource: `${origin}/mcp/connect`, authorization_servers: [origin], bearer_methods_supported: ["header"], scopes_supported: ["board"], resource_name: "Whiteboard" });
