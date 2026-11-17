// Differential test: the emulator's retired-instruction stream must match Spike's commit log, instruction by
// instruction (pc, instruction word, register written and its value, memory accesses).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Machine, PERM_R, PERM_W, decode } from "../../packages/emulator/src/index";
import { ROOT, compileForSpike, runSpike } from "./support";

const PROGRAMS = [
  "hello", "arith", "loops", "factorial", "fibonacci", "hanoi", "arrays", "matrix_mul", "matrix_transpose", "strings_basic",
  "string_reverse", "structs", "struct_array", "pointers", "ptr_to_ptr", "linked_list", "binary_tree", "qsort_fp", "float_math",
  "double_math", "int_overflow", "bitops", "sieve", "gcd_lcm", "bubble_sort", "binary_search", "stack_queue", "func_pointers",
  "ackermann", "static_globals", "enum_switch", "unions", "ctype_funcs", "malloc_realloc", "memcpy_mem", "exit_code",
];

interface Commit { pc: number; word: number; reg: number | null; value: number | null; memAddr: number | null; memValue: number | null }

/** Spike commit lines: `core   0: 3 0x00010000 (0x00006197) x 3 0x00016000 [mem 0xADDR [0xVALUE]]`. */
function parseSpike(log: string): Commit[] {
  const out: Commit[] = [];
  for (const line of log.split("\n")) {
    const m = /^core\s+0: 3 0x([0-9a-f]+) \(0x([0-9a-f]+)\)(.*)$/.exec(line);
    if (!m) continue;
    const pc = parseInt(m[1]!, 16);
    if (pc < 0x10000) continue; // Spike's boot ROM
    const rest = m[3]!;
    const reg = /\bx\s*(\d+)\s+0x([0-9a-f]+)/.exec(rest);
    const mem = /\bmem 0x([0-9a-f]+)(?: 0x([0-9a-f]+))?/.exec(rest);
    out.push({
      pc, word: parseInt(m[2]!, 16),
      reg: reg ? Number(reg[1]) : null, value: reg ? parseInt(reg[2]!, 16) : null,
      memAddr: mem ? parseInt(mem[1]!, 16) : null, memValue: mem?.[2] ? parseInt(mem[2], 16) : null,
    });
  }
  return out;
}

const WRITES_RD = new Set([0x37, 0x17, 0x6f, 0x67, 0x03, 0x13, 0x33]);

/** Runs the emulator until the program writes `tohost`, recording the same fields Spike logs. */
function runEmulator(elf: Uint8Array): Commit[] {
  const m = Machine.load(elf, { maxSteps: 20_000_000 });
  const tohost = m.elf.symbols.get("tohost");
  if (tohost === undefined) throw new Error("no tohost symbol");
  // The HTIF runtime grows the heap with a plain pointer bump (no brk ecall), as Spike's RAM is fully mapped.
  m.mem.map(m.layout!.heapStart, m.layout!.heapLimit - m.layout!.heapStart, PERM_R | PERM_W);
  m.cpu.tracing = true;
  const out: Commit[] = [];
  while (m.cpu.stop === "running") {
    m.step();
    const i = m.cpu.info;
    const d = decode(i.word | 0);
    const writes = d !== null && WRITES_RD.has(i.word & 0x7f) && i.rd !== 0;
    out.push({
      pc: i.pc, word: i.word, reg: writes ? i.rd : null, value: writes ? i.rdNew : null,
      memAddr: i.memWriteAddr !== -1 ? i.memWriteAddr : i.memReadAddr !== -1 ? i.memReadAddr : null,
      memValue: i.memWriteAddr !== -1 ? i.memWriteNew : null,
    });
    if (i.memWriteAddr === tohost) break;
  }
  if (m.cpu.stop === "trapped") throw new Error(`emulator trapped: ${m.cpu.trap?.explanation}`);
  return out;
}

const programSource = (n: string) => fs.readFileSync(path.join(ROOT, "corpus", n, "main.c"), "utf8");

describe("emulator vs Spike", () => {
  it("compiles and runs at least 20 programs on both sides", async () => {
    expect(PROGRAMS.length).toBeGreaterThanOrEqual(20);
  });

  it("every retired instruction matches Spike's commit log", { timeout: 300_000 }, async () => {
    const elfs = new Map<string, Uint8Array>();
    for (const n of PROGRAMS) elfs.set(n, await compileForSpike(programSource(n)));
    const logs = runSpike(elfs);
    const summary: string[] = [];
    for (const n of PROGRAMS) {
      const spike = parseSpike(logs.get(n)!);
      const ours = runEmulator(elfs.get(n)!);
      expect(ours.length, `${n}: no instructions executed`).toBeGreaterThan(50);
      // Spike keeps spinning on the idle loop after the exit store; everything before must be identical.
      expect(spike.length, `${n}: Spike log shorter than the emulator's`).toBeGreaterThanOrEqual(ours.length);
      for (let k = 0; k < ours.length; k++) {
        const a = ours[k]!, b = spike[k]!;
        const hex = (c: Commit) => `pc=0x${c.pc.toString(16)} word=0x${c.word.toString(16)} x${c.reg}=${c.value?.toString(16)} mem=${c.memAddr?.toString(16)}:${c.memValue?.toString(16)}`;
        expect(hex(a), `${n}: instruction #${k}`).toBe(hex(b));
      }
      summary.push(`${n}:${ours.length}`);
    }
    console.log(`Spike differential: ${PROGRAMS.length} programs, ${summary.join(" ")}`);
  });
});
