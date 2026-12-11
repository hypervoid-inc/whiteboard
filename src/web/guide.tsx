import { Fragment, useEffect, useState, type ReactNode } from "react";
import { GUIDE_LEDE, GUIDE_TITLE, GUIDE_VERSION_LINE, sections, type Block } from "../shared/guide.ts";
import type { State } from "../shared/contract.ts";
import { Footer, Nav } from "./landing.tsx";
import { Ring, Swap, useCopied } from "./ui.tsx";

const strong = (text: string, key: number): ReactNode => <Fragment key={key}>{text.split("**").map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part))}</Fragment>;
const inline = (text: string): ReactNode => text.split("`").map((part, index) => (index % 2 ? <code key={index}>{part}</code> : strong(part, index)));

function Code({ label, text }: { label: string; text: string }) {
  const [copied, copy] = useCopied();
  return (
    <div className="w-code">
      <header>
        <span>{label}</span>
        <button type="button" className="small" onClick={() => copy(text)}>
          <Swap done={copied} label="Copy" doneLabel="Copied" />
        </button>
      </header>
      <pre>
        {text.split("\n").map((line, index) => {
          const mark = /^([>$#])( ?)(wb_\w+)?(.*)$/.exec(line);
          return (
            <Fragment key={index}>
              {mark ? (
                <>
                  <span className="c">{mark[1] === "#" ? line : mark[1]}</span>
                  {mark[1] !== "#" && mark[2]}
                  {mark[1] !== "#" && mark[3] && <span className="k">{mark[3]}</span>}
                  {mark[1] !== "#" && mark[4]}
                </>
              ) : (
                line
              )}
              {"\n"}
            </Fragment>
          );
        })}
      </pre>
    </div>
  );
}

function Piece({ block }: { block: Block }) {
  if ("p" in block) return <p>{inline(block.p)}</p>;
  if ("ol" in block)
    return (
      <ol>
        {block.ol.map((item) => (
          <li key={item}>
            <span>{inline(item)}</span>
          </li>
        ))}
      </ol>
    );
  if ("ul" in block)
    return (
      <ul className="w-rules">
        {block.ul.map((item) => (
          <li key={item}>{inline(item)}</li>
        ))}
      </ul>
    );
  if ("code" in block) return <Code label={block.code.label} text={block.code.text} />;
  return (
    <div className="w-table">
      <table>
        {block.table.head && (
          <thead>
            <tr>
              {block.table.head.map((cell) => (
                <th key={cell}>{cell}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {block.table.rows.map((row, at) => (
            <tr key={row[0]}>
              {row.map((cell, index) => (
                <td key={index} className={index === 2 ? "w-dim" : undefined} style={!block.table.head && at === 0 ? { borderTop: 0 } : undefined}>
                  {index === 0 && block.table.kind === "states" ? (
                    <span className="w-st">
                      <Ring state={cell.replaceAll("`", "") as State} />
                      {inline(cell)}
                    </span>
                  ) : (
                    inline(cell)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Guide() {
  const all = sections(location.origin);
  const [on, setOn] = useState(all[0]!.id);
  useEffect(() => {
    document.title = "Whiteboard for agents";
    const watcher = new IntersectionObserver((entries) => entries.forEach((entry) => entry.isIntersecting && setOn(entry.target.id)), { rootMargin: "-20% 0px -70% 0px" });
    for (const section of document.querySelectorAll("article > section[id]")) watcher.observe(section);
    return () => watcher.disconnect();
  }, []);
  return (
    <div id="top" className="wb">
      <Nav on="agents" />
      <div className="w-wrap w-docs">
        <nav aria-label="On this page" className="w-hide-phone">
          {all.map((section) => (
            <a key={section.id} className={on === section.id ? "is-on" : undefined} href={`#${section.id}`}>
              {section.title}
            </a>
          ))}
        </nav>
        <article>
          <section>
            <h1>{GUIDE_TITLE}</h1>
            <p className="w-lede" style={{ maxWidth: "60ch" }}>
              {GUIDE_LEDE} Agents can read the same page at{" "}
              <a className="w-link" href="/skill.md">
                /skill.md
              </a>
              .
            </p>
            <p className="w-meta">{GUIDE_VERSION_LINE}</p>
          </section>
          {all.map((section) => (
            <section id={section.id} key={section.id}>
              <h2>{section.title}</h2>
              {section.blocks.map((block, index) => (
                <Piece key={index} block={block} />
              ))}
            </section>
          ))}
        </article>
      </div>
      <Footer />
    </div>
  );
}
