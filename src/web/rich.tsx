import { Fragment, type ReactNode } from "react";
import type { Who } from "../shared/contract.ts";

// WHY: agents write Markdown, and a person should read it as they meant it. Only a safe subset is drawn, as React elements: no HTML is ever passed through, and links go only to http and https.

// WHY: an underscore inside a word, as in wb_task_add or my_var, is part of the word, so underscore emphasis starts and ends at a word's edge
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\p{L}\p{N}])__[^_\n]+__(?![\p{L}\p{N}])|\*[^*\s][^*\n]*\*|(?<![\p{L}\p{N}])_[^_\s][^_\n]*_(?![\p{L}\p{N}])|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/gu;

function mentionsIn(text: string, names: string[], key: string): ReactNode[] {
  if (!names.length) return [text];
  // WHY: the longest name is tried first and a mention ends where a word does, so @Dan never takes @Danny or the start of @Dan Smith
  const found = names.map((name) => `@${name}`).filter((tag) => text.toLowerCase().includes(tag.toLowerCase())).sort((a, b) => b.length - a.length);
  if (!found.length) return [text];
  const splitter = new RegExp(`(${found.map((tag) => tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.split(splitter).map((piece, index) =>
    index % 2 ? (
      <b className="w-at" key={`${key}-${index}`}>
        {piece}
      </b>
    ) : (
      piece
    )
  );
}

function inline(text: string, names: string[], key: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    const at = `${key}-${index}`;
    if (index % 2 === 0) return <Fragment key={at}>{mentionsIn(part, names, at)}</Fragment>;
    if (part.startsWith("`")) return <code key={at}>{part.slice(1, -1)}</code>;
    if (part.startsWith("**") || part.startsWith("__")) return <strong key={at}>{inline(part.slice(2, -2), names, at)}</strong>;
    if (part.startsWith("[")) {
      const [, label, href] = /^\[([^\]]+)\]\((.+)\)$/.exec(part) ?? [];
      return (
        <a key={at} className="w-link" href={href} target="_blank" rel="noreferrer noopener">
          {label}
        </a>
      );
    }
    if (part.startsWith("http")) {
      return (
        <a key={at} className="w-link" href={part} target="_blank" rel="noreferrer noopener">
          {part}
        </a>
      );
    }
    return <em key={at}>{inline(part.slice(1, -1), names, at)}</em>;
  });
}

type Item = { text: string; depth: number };
type Block = { kind: "p"; lines: string[] } | { kind: "h"; text: string } | { kind: "ul" | "ol"; items: Item[]; start: number } | { kind: "code"; text: string } | { kind: "quote"; lines: string[] } | { kind: "table"; rows: string[][] };

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (/^```/.test(line)) {
      const body: string[] = [];
      for (at++; at < lines.length && !/^```/.test(lines[at]!); at++) body.push(lines[at]!);
      out.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      out.push({ kind: "h", text: heading[1]! });
      continue;
    }
    if (/^\s*\|.*\|/.test(line)) {
      const last = out.at(-1);
      if (/^\s*\|?\s*:?-{2,}/.test(line)) continue;
      if (last?.kind === "table") last.rows.push(cells(line));
      else out.push({ kind: "table", rows: [cells(line)] });
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const number = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (bullet || number) {
      const kind = bullet ? "ul" : "ol";
      const last = out.at(-1);
      const item = { text: bullet ? bullet[2]! : number![3]!, depth: Math.min(3, Math.floor((bullet ?? number)![1]!.replace(/\t/g, "  ").length / 2)) };
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item], start: number ? Number(number[2]) : 1 });
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      const last = out.at(-1);
      if (last?.kind === "quote") last.lines.push(quote[1]!);
      else out.push({ kind: "quote", lines: [quote[1]!] });
      continue;
    }
    const last = out.at(-1);
    if (last?.kind === "p" && lines[at - 1]?.trim()) last.lines.push(line);
    else out.push({ kind: "p", lines: [line] });
  }
  return out;
}

export function Rich({ text, mentions = [] }: { text: string; mentions?: Who[] }) {
  const names = mentions.map((who) => who.name);
  return (
    <div className="w-rich">
      {blocks(text).map((block, index) => {
        const key = String(index);
        if (block.kind === "code") return <pre key={key}>{block.text}</pre>;
        if (block.kind === "h") return <p key={key} className="w-rich-h">{inline(block.text, names, key)}</p>;
        if (block.kind === "quote") return <blockquote key={key}>{inline(block.lines.join("\n"), names, key)}</blockquote>;
        if (block.kind === "table") {
          const [head, ...rows] = block.rows;
          return (
            <div key={key} className="w-rich-table">
              <table>
                <thead>
                  <tr>
                    {head!.map((cell, at) => (
                      <th key={at}>{inline(cell, names, `${key}-h${at}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, at) => (
                    <tr key={at}>
                      {row.map((cell, col) => (
                        <td key={col}>{inline(cell, names, `${key}-${at}-${col}`)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if ("items" in block) {
          const List = block.kind;
          return (
            <List key={key} {...(block.kind === "ol" && block.start !== 1 ? { start: block.start } : {})}>
              {block.items.map((item, at) => (
                <li key={at} style={item.depth ? { marginLeft: item.depth * 20 } : undefined}>
                  {inline(item.text, names, `${key}-${at}`)}
                </li>
              ))}
            </List>
          );
        }
        return <p key={key}>{inline(block.lines.join("\n"), names, key)}</p>;
      })}
    </div>
  );
}
