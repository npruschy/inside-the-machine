import { useRef } from "react";
import { useController } from "../context";
import { useApp } from "../store";
import { Empty } from "../panels/Panel";
import { useRevealFirst } from "./labels";

/** Lexer kinds in plain English (the rest keep clang's name). */
const KIND: Record<string, string> = {
  identifier: "identifier", numeric_constant: "number", string_literal: "string", char_constant: "character",
  l_paren: "parenthesis", r_paren: "parenthesis", l_brace: "brace", r_brace: "brace", l_square: "bracket", r_square: "bracket",
  semi: "semicolon", comma: "comma",
};
const kindOf = (k: string) => KIND[k] ?? (k.startsWith("kw_") ? "keyword" : k);
const category = (k: string) =>
  k.startsWith("kw_") ? "kw" : k === "identifier" ? "id" : k.endsWith("_constant") || k === "string_literal" ? "lit" : "punct";

export function TokensStage() {
  const controller = useController();
  const index = useApp((s) => s.compilerIndex)!;
  const linked = useApp((s) => s.linked);
  const box = useRef<HTMLDivElement>(null);
  useRevealFirst(box, linked);
  if (!index.tokens) return <Empty>Tokens are not available for this program.</Empty>;
  const hits = new Set(linked?.tokens ?? []);
  const lineOf = (t: { range: { start: number } }) => index.src.lineAt(t.range.start);
  return (
    <>
      <p className="muted small">{index.tokens.length} tokens. Those from header files (#include) are not shown.</p>
      <div className="tokens" ref={box}>
        {index.tokens.map((t, i) => (
          <span key={i}>
            {i > 0 && lineOf(t) !== lineOf(index.tokens![i - 1]!) && <br />}
            <button type="button" className={`token t-${category(t.kind)}${hits.has(i) ? " hit" : ""}`} data-token={i}
              title={`${kindOf(t.kind)} (${t.kind}), bytes ${t.range.start}–${t.range.end}`} onClick={() => controller.selectSource(t.range)}>
              <span className="mono">{t.text}</span>
              <small>{kindOf(t.kind)}</small>
            </button>
          </span>
        ))}
      </div>
      {linked && hits.size === 0 && <p className="muted">The selection contains no token (a comment or whitespace).</p>}
    </>
  );
}
