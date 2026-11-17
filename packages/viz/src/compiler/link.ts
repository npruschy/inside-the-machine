// Links a selection in the C source with every compiler stage: tokens and AST nodes by byte range, IR lines,
// assembly lines and machine instructions by the source location the compiler attached to them.
import type { AstNode, LineEntry, Token } from "@itm/trace";
import { asmLocations, irLocations, machineLocations } from "./locations";
import { SourceText, locInRange, type Loc, type SourceRange } from "./source";

export interface StageInput {
  source: string;
  tokens: Token[] | null;
  ast: AstNode | null;
  llvmIr: string | null;
  assembly: string | null;
  /** Disassembled instructions of the linked program. */
  instructions: { address: number; word: number; text: string }[] | null;
  lineTable: LineEntry[] | null;
  /** Code ranges of the user's functions (from the debug information). */
  functions: { name: string; lowPc: number; highPc: number }[] | null;
}

export interface MachineRow { address: number; word: number; text: string; loc: Loc | null; function: string }

export interface CompilerIndex {
  src: SourceText;
  tokens: Token[] | null;
  ast: AstNode | null;
  irLines: string[] | null;
  irLocs: (Loc | null)[];
  asmLines: string[] | null;
  asmLocs: (Loc | null)[];
  /** The instructions of the user's functions, in address order. */
  machine: MachineRow[] | null;
}

export function buildIndex(input: StageInput): CompilerIndex {
  const locs = input.lineTable ? machineLocations(input.lineTable) : null;
  return {
    src: new SourceText(input.source),
    tokens: input.tokens,
    ast: input.ast,
    irLines: input.llvmIr?.split("\n") ?? null,
    irLocs: input.llvmIr ? irLocations(input.llvmIr) : [],
    asmLines: input.assembly?.split("\n") ?? null,
    asmLocs: input.assembly ? asmLocations(input.assembly) : [],
    machine: input.instructions && locs && input.functions
      ? input.instructions.flatMap((i) => {
        const f = input.functions!.find((fn) => i.address >= fn.lowPc && i.address < fn.highPc);
        return f ? [{ address: i.address, word: i.word, text: i.text, loc: locs.get(i.address) ?? null, function: f.name }] : [];
      })
      : null,
  };
}

/** What a stage shows for the selection: matching rows, or why there are none. */
export interface StageMatch {
  rows: number[];
  /** Some rows matched only by line (the compiler recorded no column for them). */
  approximate: boolean;
  /** Set when `rows` is empty: why nothing is highlighted. */
  reason: string | null;
}

export interface Linked {
  /** The range everything is matched against: the AST node's range, or the raw selection without a node. */
  range: SourceRange;
  /** Innermost AST node containing the selection, and its ancestors from the root. */
  path: AstNode[];
  tokens: number[];
  ir: StageMatch;
  asm: StageMatch;
  machine: StageMatch;
}

/** A range covers a selection; a caret (empty selection) must be on one of its characters. */
const covers = (c: SourceRange, r: SourceRange) =>
  r.start === r.end ? c.start <= r.start && r.start < c.end : c.start <= r.start && r.end <= c.end;
const overlaps = (c: SourceRange, r: SourceRange) => (r.start === r.end ? covers(c, r) : c.start < r.end && r.start < c.end);

/** Path from the root to the innermost node containing `r` (empty when no node does). */
export function nodePath(ast: AstNode | null, r: SourceRange): AstNode[] {
  if (!ast) return [];
  const path: AstNode[] = [];
  let level: AstNode[] = ast.children;
  for (;;) {
    const next = level.find((c) => c.range !== null && covers(c.range, r));
    if (!next) return path;
    path.push(next);
    level = next.children;
  }
}

function match(locs: (Loc | null)[], src: SourceText, r: SourceRange, available: string | null, what: string): StageMatch {
  if (available !== null) return { rows: [], approximate: false, reason: available };
  const rows: number[] = [];
  let approximate = false;
  locs.forEach((l, i) => {
    if (!l) return;
    const m = locInRange(src, l, r);
    if (m) { rows.push(i); if (m === "line") approximate = true; }
  });
  return {
    rows, approximate,
    reason: rows.length > 0 ? null
      : `No ${what} has a position inside this selection: the compiler generated no code for it ` +
        `(for example a declaration without an initial value, a type, or a constant computed at compile time).`,
  };
}

export function link(index: CompilerIndex, selection: SourceRange): Linked {
  const path = nodePath(index.ast, selection);
  const node = path.at(-1);
  // A real selection (a token, a tree node, dragged text) is matched as it is; only a caret takes the range of the node it is in.
  const range = selection.start !== selection.end ? selection : node?.range ?? selection;
  const tokens = (index.tokens ?? []).flatMap((t, i) => (overlaps(t.range, range) ? [i] : []));
  const machineLocs = index.machine?.map((m) => m.loc) ?? [];
  return {
    range, path, tokens,
    ir: match(index.irLocs, index.src, range, index.irLines ? null : "The LLVM IR is not available for this program.", "IR instruction"),
    asm: match(index.asmLocs, index.src, range, index.asmLines ? null : "The assembly is not available for this program.", "assembly instruction"),
    machine: match(machineLocs, index.src, range, index.machine ? null : "Machine code or its line table is not available.", "machine instruction"),
  };
}

/** The selection that corresponds to a compiler location (clicking an IR, assembly or machine row). */
export function rangeOfLoc(index: CompilerIndex, loc: Loc): SourceRange {
  if (loc.column === 0) return { start: index.src.lineStarts[loc.line - 1] ?? 0, end: index.src.lineEnd(loc.line) };
  const o = index.src.offsetOf(loc);
  return { start: o, end: o };
}
