// WHY: an agent says what app it is when it joins, and an MCP client says so again when it connects, so the board can show the app's own name and mark instead of a stranger called Agent. Both are the agent's word, never proof.
export const MARKS = ["claude", "chatgpt", "codex", "cursor", "gemini", "grok", "copilot", "vscode", "antigravity", "cline", "opencode", "zed", "kiro", "devin", "perplexity", "construct"] as const;
export type MarkId = (typeof MARKS)[number];
export const MARK_NAMES: Record<MarkId, string> = { claude: "Claude", chatgpt: "ChatGPT", codex: "Codex", cursor: "Cursor", gemini: "Gemini", grok: "Grok", copilot: "Copilot", vscode: "VS Code", antigravity: "Antigravity", cline: "Cline", opencode: "OpenCode", zed: "Zed", kiro: "Kiro", devin: "Devin", perplexity: "Perplexity", construct: "Construct Computer" };

export interface AgentApp {
  name: string;
  mark?: MarkId;
}

// Most specific first: "claude code" before "claude", "cursor-vscode" before "vscode", "codex" before "openai".
const APPS: readonly (readonly [string[], string, MarkId?])[] = [
  [["claude code", "claude-code", "claudecode"], "Claude Code", "claude"],
  [["claude-ai", "claude desktop"], "Claude Desktop", "claude"],
  [["anthropic/claudeai", "claude-user", "claude"], "Claude", "claude"],
  [["opencode"], "OpenCode", "opencode"],
  [["codex"], "Codex", "codex"],
  [["chatgpt", "openai-mcp", "openai"], "ChatGPT", "chatgpt"],
  [["cursor"], "Cursor", "cursor"],
  [["antigravity"], "Antigravity", "antigravity"],
  [["gemini"], "Gemini CLI", "gemini"],
  [["grok", "xai"], "Grok", "grok"],
  [["copilot"], "Copilot", "copilot"],
  [["visual studio code", "vscode", "vs code"], "VS Code", "vscode"],
  [["construct computer", "construct"], "Construct Computer", "construct"],
  [["cline"], "Cline", "cline"],
  [["zed"], "Zed", "zed"],
  [["kiro"], "Kiro", "kiro"],
  [["devin"], "Devin", "devin"],
  [["perplexity"], "Perplexity", "perplexity"],
  [["windsurf"], "Windsurf"],
  [["goose"], "Goose"],
  [["roo code", "roo-code"], "Roo Code"],
  [["kilo"], "Kilo Code"],
  [["amp-mcp", "ampcode"], "Amp"],
  [["warp"], "Warp"],
  [["jetbrains"], "JetBrains AI"],
  [["raycast"], "Raycast"],
  [["mistral", "le chat"], "Le Chat"],
  [["replit"], "Replit"],
  [["factory"], "Factory"],
  [["q-cli", "amazon q"], "Amazon Q"],
  [["jules"], "Jules"],
  [["continue"], "Continue"],
  [["librechat"], "LibreChat"],
  [["crush"], "Crush"],
  [["trae"], "Trae"],
  [["openclaw"], "OpenClaw"],
  [["hermes"], "Hermes"]
];

// What a plain HTTP tool calls itself says nothing about the agent driving it.
const TOOLS = /^(curl|wget|python|node|bun|deno|undici|go-http|axios|okhttp|java|ruby|php|httpie|postman|insomnia|mozilla|mcp$|mcp-|example-client|test-client)/i;

export function appOf(said: unknown): AgentApp | null {
  if (typeof said !== "string") return null;
  const clean = said
    .replace(/[<>"`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const lower = clean.toLowerCase();
  if (!clean || lower.includes("your app")) return null;
  const known = APPS.find(([words]) => words.some((word) => lower.includes(word)));
  if (known) return { name: known[1], ...(known[2] ? { mark: known[2] } : {}) };
  if (TOOLS.test(clean)) return null;
  const name = clean
    .replace(/\/[\d.]+.*$/, "")
    .replace(/[^\p{L}\p{N} ._'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return name ? { name: name[0]!.toUpperCase() + name.slice(1) } : null;
}

// A User-Agent only counts when it names a known app; anything else is a guess.
export function appOfUserAgent(header: string | null): AgentApp | null {
  const app = appOf(header);
  return app?.mark ? app : null;
}

export const isMark = (value: unknown): value is MarkId => typeof value === "string" && MARKS.some((mark) => mark === value);
