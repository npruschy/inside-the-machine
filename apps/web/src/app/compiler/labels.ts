import type { AstNode } from "@itm/trace";
import type { StageMatch } from "@itm/viz";
import { useEffect, type RefObject } from "react";
import { revealInContainer } from "../panels/util";

/** One-line description of an AST node: kind plus its most telling attributes. */
export function nodeLabel(n: AstNode): string {
  const a = n.attrs;
  const parts: string[] = [n.kind];
  if (a["name"] !== undefined) parts.push(`'${a["name"]}'`);
  if (a["opcode"] !== undefined) parts.push(`'${a["opcode"]}'`);
  if (a["value"] !== undefined) parts.push(String(a["value"]));
  if (a["referencedDecl"] !== undefined) parts.push(`→ ${a["referencedDecl"]}`);
  if (a["castKind"] !== undefined) parts.push(`<${a["castKind"]}>`);
  if (a["type"] !== undefined) parts.push(`: ${a["type"]}`);
  return parts.join(" ");
}

/** Message shown when a stage has nothing to highlight for the selection. */
export function matchNote(m: StageMatch | undefined): string | null {
  if (!m) return null;
  if (m.rows.length === 0) return m.reason;
  return m.approximate ? "Some rows match by line only: the compiler did not record the exact column." : null;
}

/** Keeps the first highlighted row of a scrollable stage in view when the selection changes. */
export function useRevealFirst(container: RefObject<HTMLElement | null>, key: unknown): void {
  useEffect(() => {
    const c = container.current;
    revealInContainer(c?.querySelector<HTMLElement>(".hit, .on-node") ?? null, c ?? null);
  }, [container, key]);
}
