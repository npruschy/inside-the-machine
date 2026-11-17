// Source locations of each line of the textual stages and of each machine instruction, as the compiler
// recorded them: `!dbg` attachments in LLVM IR, `.loc` directives in assembly, the DWARF line table for the
// linked program. Nothing is guessed: a line without a recorded location maps to null, and so does line 0,
// which DWARF uses for code the compiler generated without a source line (for example a loop's back edge).
import type { LineEntry } from "@itm/trace";
import type { Loc } from "./source";

const MAIN_FILE = /(^|\/)main\.c$/;

/** Location of every line of an LLVM IR module (null for lines without `!dbg`, labels, declarations...). */
export function irLocations(ir: string): (Loc | null)[] {
  const lines = ir.split("\n");
  const metadata = new Map<number, Loc>();
  for (const line of lines) {
    const m = /^!(\d+) = !DILocation\(line: (\d+)(?:, column: (\d+))?/.exec(line);
    if (m && m[2] !== "0") metadata.set(Number(m[1]), { line: Number(m[2]), column: Number(m[3] ?? 0) });
  }
  return lines.map((line) => {
    if (line.startsWith("!")) return null;
    // Instructions end in `, !dbg !N`; debug records (`#dbg_declare(..., !N)`) carry the location last.
    const ref = /!dbg !(\d+)/.exec(line) ?? /^\s*#dbg_\w+\(.*, !(\d+)\)\s*$/.exec(line);
    if (!ref || /^define /.test(line)) return null;
    return metadata.get(Number(ref[1])) ?? null;
  });
}

/** Whether an assembly line is an instruction (not a directive, label, or comment). */
export function isAsmInstruction(line: string): boolean {
  const t = line.trim();
  return t !== "" && !t.startsWith(".") && !t.startsWith("#") && !/^[\w.$]+:/.test(t);
}

/**
 * Location of every line of a GNU assembly listing: each instruction takes the most recent `.loc` of the main
 * source file. `.loc` of other files (headers) and lines before the first `.loc` of a function map to null.
 */
export function asmLocations(asm: string): (Loc | null)[] {
  const mainFiles = new Set<number>();
  let current: Loc | null = null;
  return asm.split("\n").map((line) => {
    const file = /^\s*\.file\s+(\d+)\s+"([^"]*)"(?:\s+"([^"]*)")?/.exec(line);
    if (file) {
      const path = file[3] !== undefined ? `${file[2]}/${file[3]}` : file[2]!;
      if (MAIN_FILE.test(path)) mainFiles.add(Number(file[1]));
      return null;
    }
    const loc = /^\s*\.loc\s+(\d+)\s+(\d+)\s+(\d+)/.exec(line);
    if (loc) {
      current = mainFiles.has(Number(loc[1])) && loc[2] !== "0" ? { line: Number(loc[2]), column: Number(loc[3]) } : null;
      return null;
    }
    if (/^[A-Za-z_][\w$]*:/.test(line)) {
      // A function label: its first instructions have no location until its first `.loc`.
      current = null;
      return null;
    }
    return isAsmInstruction(line) ? current : null;
  });
}

/** Location of each instruction address of the linked program, from the DWARF line table. */
export function machineLocations(lineTable: LineEntry[]): Map<number, Loc> {
  const out = new Map<number, Loc>();
  for (let i = 0; i < lineTable.length - 1; i++) {
    const r = lineTable[i]!;
    if (r.endSequence || r.line === 0 || !MAIN_FILE.test(r.file)) continue;
    for (let a = r.address; a < lineTable[i + 1]!.address; a += 4) out.set(a, { line: r.line, column: r.column });
  }
  return out;
}
