import type { MarkId } from "../shared/agents.ts";
import type { Kind, Who } from "../shared/contract.ts";
import type { Look, LookEyes, LookMouth, LookTint } from "../shared/look.ts";
import { MARK_ART } from "./marks.ts";

export const TINT_FILL: Record<LookTint, string> = {
  blue: "#8fb6e3",
  sea: "oklch(0.80 0.08 205)",
  mint: "oklch(0.82 0.09 160)",
  lemon: "oklch(0.88 0.11 95)",
  peach: "oklch(0.80 0.10 55)",
  rose: "oklch(0.79 0.10 10)",
  stone: "oklch(0.85 0.015 80)"
};

const INK = "#1c1917";
const line = (d: string) => <path d={d} fill="none" stroke={INK} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />;

function Eye({ kind, agent, cx, side }: { kind: LookEyes; agent: boolean; cx: number; side: -1 | 1 }) {
  const cy = 19.4;
  const dot = agent ? <rect x={cx - 4.2} y={cy - 4.2} width="8.4" height="8.4" rx="1.3" fill={INK} /> : <circle cx={cx} cy={cy} r="4.5" fill={INK} />;
  if (kind === "dot") return dot;
  if (kind === "tall") return <rect x={cx - 3.2} y={cy - 5.6} width="6.4" height="11.2" rx={agent ? 1.2 : 3.2} fill={INK} />;
  if (kind === "wide") {
    const x = cx + side * 2.4;
    return agent ? <rect x={x - 3.2} y={cy - 3.2} width="6.4" height="6.4" rx="1.1" fill={INK} /> : <circle cx={x} cy={cy} r="3.5" fill={INK} />;
  }
  if (kind === "smile") return agent ? line(`M${cx - 4.4} ${cy + 2.2}L${cx} ${cy - 2.4}L${cx + 4.4} ${cy + 2.2}`) : line(`M${cx - 4.6} ${cy + 1.8}Q${cx} ${cy - 4.6} ${cx + 4.6} ${cy + 1.8}`);
  if (side < 0) return dot;
  return agent ? line(`M${cx - 4.4} ${cy}H${cx + 4.4}`) : line(`M${cx - 4.6} ${cy - 1.4}Q${cx} ${cy + 3.6} ${cx + 4.6} ${cy - 1.4}`);
}

function Mouth({ kind, agent }: { kind: LookMouth; agent: boolean }) {
  const y = 31.4;
  if (kind === "smile") return agent ? line(`M18 ${y - 1.6}V${y + 2.2}H30V${y - 1.6}`) : line(`M17.6 ${y - 1.2}Q24 ${y + 5.4} 30.4 ${y - 1.2}`);
  if (kind === "flat") return line(`M19 ${y + 1}H29`);
  if (kind === "w") return line(`M17.2 ${y - 1.8}L20.9 ${y + 3.4}L24 ${y - 0.8}L27.1 ${y + 3.4}L30.8 ${y - 1.8}`);
  if (kind === "oh") return agent ? <rect x="20.9" y={y - 2.4} width="6.2" height="6.2" rx="1.1" fill={INK} /> : <circle cx="24" cy={y + 0.8} r="3.3" fill={INK} />;
  return agent ? <rect x="17.4" y={y - 1.6} width="13.2" height="6" rx="1.3" fill={INK} /> : <path d={`M17 ${y - 1.8}H31A7 7 0 0 1 17 ${y - 1.8}Z`} fill={INK} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />;
}

// WHY: one drawing for every size; under 24 pixels the features are drawn a little larger so the eyes and mouth still read
export function FaceArt({ look, kind, bold = false }: { look: Look; kind: Kind; bold?: boolean }) {
  const agent = kind === "agent";
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      {agent ? <rect width="48" height="48" rx="13" fill={TINT_FILL[look.tint]} /> : <circle cx="24" cy="24" r="24" fill={TINT_FILL[look.tint]} />}
      <g transform={bold ? "translate(24 24) scale(1.16) translate(-24 -24)" : undefined}>
        <Eye kind={look.eyes} agent={agent} cx={17} side={-1} />
        <Eye kind={look.eyes} agent={agent} cx={31} side={1} />
        <Mouth kind={look.mouth} agent={agent} />
      </g>
    </svg>
  );
}

// WHY: an agent that says what app it is wears that app's own mark, on a plain tile so the mark keeps its own colours in light and dark
export function MarkArt({ mark }: { mark: MarkId }) {
  const art = MARK_ART[mark];
  const inset = mark === "construct" ? 6 : 9;
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <rect x="0.5" y="0.5" width="47" height="47" rx="12.5" fill="#fffefa" stroke="rgb(28 25 23 / 0.16)" />
      <svg x={inset} y={inset} width={48 - inset * 2} height={48 - inset * 2} viewBox={art.box} style={{ color: "#1c1917" }} dangerouslySetInnerHTML={{ __html: art.body }} />
    </svg>
  );
}

// The mark alone, with no tile, for where it sits on a ground of its own: a cursor's pill, a window's title
export function MarkGlyph({ mark, className }: { mark: MarkId; className?: string }) {
  const art = MARK_ART[mark];
  return <svg className={className} viewBox={art.box} aria-hidden="true" dangerouslySetInnerHTML={{ __html: art.body }} />;
}

export function Face({ who, size, live, tip = true }: { who: Pick<Who, "kind" | "name" | "look" | "mark">; size?: "sm" | "lg" | "xl"; live?: boolean; tip?: boolean | "left" }) {
  return (
    <span className={`w-face${who.kind === "agent" ? " is-agent" : ""}${size ? ` is-${size}` : ""}${live ? " is-live" : ""}`} role="img" aria-label={who.name} {...(tip ? { "data-tip": who.name } : {})} {...(tip === "left" ? { "data-side": "left" } : {})}>
      {who.mark && who.kind === "agent" ? <MarkArt mark={who.mark} /> : <FaceArt look={who.look} kind={who.kind} bold={size === "sm"} />}
    </span>
  );
}
