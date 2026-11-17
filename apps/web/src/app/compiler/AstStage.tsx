import type { AstNode } from "@itm/trace";
import { useRef, useState } from "react";
import { useController } from "../context";
import { useApp } from "../store";
import { Empty } from "../panels/Panel";
import { nodeLabel, useRevealFirst } from "./labels";

/** Beginners do not see the compiler's implicit conversions: their children take their place. */
function visibleChildren(n: AstNode, hideImplicit: boolean): AstNode[] {
  if (!hideImplicit) return n.children;
  return n.children.flatMap((c) => (c.kind === "ImplicitCastExpr" ? visibleChildren(c, true) : [c]));
}

function Node({ n, depth, path, expanded, toggle, hideImplicit }: {
  n: AstNode; depth: number; path: AstNode[]; expanded: Map<AstNode, boolean>; toggle: (n: AstNode, open: boolean) => void; hideImplicit: boolean;
}) {
  const controller = useController();
  const kids = visibleChildren(n, hideImplicit);
  const onPath = path.includes(n);
  const selected = path.at(-1) === n;
  // Open by default: the top level and the path to the selected node; the user's own choice wins.
  const open = expanded.get(n) ?? ((onPath && !selected) || depth < 1);
  return (
    <li role="treeitem" aria-expanded={kids.length ? open : undefined} aria-selected={selected}>
      <div className={`ast-row${selected ? " on-node" : onPath ? " on-path" : ""}`} data-kind={n.kind}>
        {kids.length > 0
          ? <button type="button" className="twisty" aria-label={open ? "Collapse" : "Expand"} onClick={() => toggle(n, !open)}>{open ? "▾" : "▸"}</button>
          : <span className="twisty" />}
        <button type="button" className="ast-label mono" disabled={!n.range} onClick={() => n.range && controller.selectSource(n.range)}
          title={n.range ? "Select this node in the code" : "Node without a position in the code"}>
          {nodeLabel(n)}
        </button>
      </div>
      {open && kids.length > 0 && (
        <ul role="group">
          {kids.map((c, i) => <Node key={i} n={c} depth={depth + 1} path={path} expanded={expanded} toggle={toggle} hideImplicit={hideImplicit} />)}
        </ul>
      )}
    </li>
  );
}

export function AstStage() {
  const index = useApp((s) => s.compilerIndex)!;
  const linked = useApp((s) => s.linked);
  const mode = useApp((s) => s.mode);
  const [expanded, setExpanded] = useState(() => new Map<AstNode, boolean>());
  const box = useRef<HTMLDivElement>(null);
  useRevealFirst(box, linked);
  if (!index.ast) return <Empty>The syntax tree is not available for this program.</Empty>;
  const toggle = (n: AstNode, open: boolean) => setExpanded((prev) => new Map(prev).set(n, open));
  return (
    <>
      <p className="muted small">
        Declarations of your file (those from #include are left out).{mode === "beginner" ? " The compiler's implicit conversions are hidden at the beginner level." : ""}
      </p>
      <div className="ast" ref={box}>
        <ul role="tree" aria-label="Syntax tree">
          {index.ast.children.map((c, i) => (
            <Node key={i} n={c} depth={0} path={linked?.path ?? []} expanded={expanded} toggle={toggle} hideImplicit={mode === "beginner"} />
          ))}
        </ul>
      </div>
    </>
  );
}
