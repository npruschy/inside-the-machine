// Phase 5: every compiler stage is linked to the source through the locations the real compiler recorded.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isUnavailable, type ElfBundle } from "../../packages/trace/src/index";
import { runLlvm, treeFromFiles } from "../../packages/toolchain/src/llvm-runner";
import { buildIndex, elfLayout, link, rangeOfLoc, segmentOf, type CompilerIndex } from "../../packages/viz/src/index";
import { buildElfBundle } from "../../apps/web/src/bundle";
import { ROOT, toolchain } from "./support";

async function bundleOf(source: string): Promise<ElfBundle> {
  const { llvm, sysroot } = await toolchain();
  const out = await buildElfBundle(llvm, sysroot, source);
  if (!out.ok) throw new Error(out.compile.rawLog);
  return out.bundle;
}

function indexOf(source: string, b: ElfBundle): CompilerIndex {
  const ok = <T>(v: T | { available: false; reason: string }) => (isUnavailable(v as never) ? null : (v as T));
  const debug = ok(b.debugInfo);
  return buildIndex({
    source, tokens: ok(b.stages.tokens), ast: ok(b.stages.ast), llvmIr: ok(b.stages.llvmIr), assembly: ok(b.stages.assembly),
    instructions: ok(b.stages.disassembly), lineTable: debug?.lineTable ?? null, functions: debug?.functions ?? null,
  });
}

const SRC = [
  "#include <stdio.h>",
  "// a comment: ñandú",
  "int sq(int x) {",
  "    int y = x * x + 1;",
  "    return y;",
  "}",
  "int main(void) { printf(\"%d\\n\", sq(3)); return 0; }",
  "",
].join("\n");

const rangeOf = (src: string, text: string) => {
  const enc = new TextEncoder();
  const start = enc.encode(src.slice(0, src.indexOf(text))).length;
  return { start, end: start + enc.encode(text).length };
};

describe("compiler stages linked to the source", () => {
  it("selecting `x * x` highlights its tokens, its AST node, and its IR, assembly and machine instructions", async () => {
    const b = await bundleOf(SRC);
    const idx = indexOf(SRC, b);
    const l = link(idx, rangeOf(SRC, "x * x"));
    const node = l.path.at(-1)!;
    expect(node.kind).toBe("BinaryOperator");
    expect(node.attrs["opcode"]).toBe("*");
    expect(l.path.map((n) => n.kind)).toContain("FunctionDecl");
    expect(l.tokens.map((i) => idx.tokens![i]!.text)).toEqual(["x", "*", "x"]);
    const rows = (lines: string[] | null, m: { rows: number[] }) => m.rows.map((i) => lines![i]!.trim());
    expect(rows(idx.irLines, l.ir).some((t) => /= mul nsw i32/.test(t))).toBe(true);
    expect(rows(idx.irLines, l.ir).some((t) => /= add nsw/.test(t))).toBe(false); // `+ 1` is outside the selection
    expect(rows(idx.irLines, l.ir).filter((t) => /= load i32/.test(t))).toHaveLength(2);
    expect(rows(idx.asmLines, l.asm).some((t) => t.startsWith("mul"))).toBe(true);
    expect(l.machine.rows.map((i) => idx.machine![i]!.text).some((t) => t.startsWith("mul"))).toBe(true);
    for (const m of [l.ir, l.asm, l.machine]) { expect(m.reason).toBeNull(); expect(m.approximate).toBe(false); }
  });

  it("a caret selects the innermost node; a click on an instruction selects the node at its location", async () => {
    const b = await bundleOf(SRC);
    const idx = indexOf(SRC, b);
    const caret = rangeOf(SRC, "y;").start; // the `y` of `return y;`
    expect(link(idx, { start: caret, end: caret }).path.at(-1)!.kind).toBe("DeclRefExpr");
    const addRow = idx.irLines!.findIndex((t) => /= add nsw/.test(t));
    const back = link(idx, rangeOfLoc(idx, idx.irLocs[addRow]!));
    expect(back.path.at(-1)!.attrs["opcode"]).toBe("+");
    expect(back.ir.rows).toContain(addRow);
  });

  it("text without code says why nothing is linked", async () => {
    const b = await bundleOf(SRC);
    const idx = indexOf(SRC, b);
    const l = link(idx, rangeOf(SRC, "comment: ñandú"));
    expect(l.path).toEqual([]);
    expect(l.tokens).toEqual([]);
    for (const m of [l.ir, l.asm, l.machine]) { expect(m.rows).toEqual([]); expect(m.reason).toMatch(/generated no code/); }
  });

  for (const name of ["factorial", "linked_list", "structs", "matrix_mul", "string_reverse", "func_pointers", "unions", "double_math"]) {
    it(`${name}: assembly and machine code carry the same source locations, each inside an AST node`, async () => {
      const src = fs.readFileSync(path.join(ROOT, "corpus", name, "main.c"), "utf8");
      const idx = indexOf(src, await bundleOf(src));
      const key = (l: { line: number; column: number }) => `${l.line}:${l.column}`;
      const asm = new Set(idx.asmLocs.filter((l) => l !== null).map(key));
      const machine = new Set(idx.machine!.flatMap((m) => (m.loc ? [key(m.loc)] : [])));
      expect(machine.size).toBeGreaterThan(5);
      expect([...machine].sort()).toEqual([...asm].sort());
      for (const m of idx.machine!) {
        if (!m.loc || m.loc.column === 0) continue; // compiler-generated code, or a function entry without column
        const l = link(idx, rangeOfLoc(idx, m.loc));
        expect(l.path.length, `no AST node at ${key(m.loc)}`).toBeGreaterThan(0);
        expect(l.machine.rows.length).toBeGreaterThan(0);
      }
    });
  }
});

describe("ELF layout for the loading view", () => {
  for (const name of ["hello", "static_globals", "linked_list"]) {
    it(`${name}: sections and segments match llvm-readelf`, async () => {
      const { llvm } = await toolchain();
      const b = await bundleOf(fs.readFileSync(path.join(ROOT, "corpus", name, "main.c"), "utf8"));
      const r = await runLlvm(llvm, ["llvm-readelf", "-S", "-l", "-W", "/w/a.elf"], { "/w": treeFromFiles({ "a.elf": b.elf }) });
      expect(r.exitCode).toBe(0);
      const ref = [...r.stdout.matchAll(/^\s*\[\s*\d+\]\s+(\S+)\s+\S+\s+([0-9a-f]{8}) ([0-9a-f]{6}) ([0-9a-f]{6}) \S+\s+(\S*)\s+\d+/gm)]
        .map((m) => ({ name: m[1], addr: parseInt(m[2]!, 16), offset: parseInt(m[3]!, 16), size: parseInt(m[4]!, 16), flags: m[5]! }));
      const layout = elfLayout(b.elf);
      expect(layout.sections.map((s) => ({ name: s.name, addr: s.addr, offset: s.offset, size: s.size })))
        .toEqual(ref.map(({ name, addr, offset, size }) => ({ name, addr, offset, size })));
      layout.sections.forEach((s, i) => {
        expect(s.alloc).toBe(ref[i]!.flags.includes("A"));
        expect(s.write).toBe(ref[i]!.flags.includes("W"));
        expect(s.exec).toBe(ref[i]!.flags.includes("X"));
      });
      const loads = [...r.stdout.matchAll(/^\s*LOAD\s+0x([0-9a-f]+) 0x([0-9a-f]+) 0x[0-9a-f]+ 0x([0-9a-f]+) 0x([0-9a-f]+)/gm)]
        .map((m) => ({ offset: parseInt(m[1]!, 16), vaddr: parseInt(m[2]!, 16), filesz: parseInt(m[3]!, 16), memsz: parseInt(m[4]!, 16) }));
      expect(layout.segments.map(({ offset, vaddr, filesz, memsz }) => ({ offset, vaddr, filesz, memsz }))).toEqual(loads);
      const bss = layout.sections.find((s) => s.name === ".bss");
      if (bss && bss.size > 0) { expect(bss.nobits).toBe(true); expect(segmentOf(layout, bss)?.w).toBe(true); }
      expect(segmentOf(layout, layout.sections.find((s) => s.name === ".text")!)?.x).toBe(true);
      expect(layout.entry).toBe(0x10000);
    });
  }
});
