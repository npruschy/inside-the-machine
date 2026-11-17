// Measurements recorded in PROGRESS.md: compile time and peak memory of the compiler module for a small program
// and for a ~500-line program, at -O0 and -O2. The assertions are generous guards, not benchmarks.
import { describe, expect, it } from "vitest";
import { compile, execute } from "./support";

function bigProgram(functions: number): string {
  const out: string[] = ["#include <stdio.h>", "#include <stdlib.h>", "#include <string.h>", ""];
  out.push("struct rec { int id; int score; char name[12]; };");
  for (let i = 0; i < functions; i++) {
    out.push(
      `static int g${i}[4] = { ${i}, ${i + 1}, ${i + 2}, ${i + 3} };`,
      `static int f${i}(int x) {`,
      "  int a[8];",
      "  struct rec r;",
      `  for (int k = 0; k < 8; k++) a[k] = x * ${i + 1} + k;`,
      "  int s = 0;",
      "  for (int k = 0; k < 8; k++) {",
      `    s += a[k] * (k + 1) + g${i}[k & 3];`,
      "    if (s % 2) s /= 3; else s += 7;",
      "  }",
      `  r.id = s; r.score = s ^ ${i}; strcpy(r.name, "rec${i}");`,
      "  return r.id + r.score + (int)strlen(r.name);",
      "}",
      "",
    );
  }
  out.push("int main(void) {", "  long total = 0;");
  for (let i = 0; i < functions; i++) out.push(`  total += f${i}(${i + 3});`);
  out.push('  printf("total=%ld\\n", total);', "  return 0;", "}");
  return out.join("\n") + "\n";
}

const SMALL = '#include <stdio.h>\nint main(void) { printf("hi\\n"); return 0; }\n';
const mib = (b: number) => (b / 1048576).toFixed(0);

describe("measurements", () => {
  const big = bigProgram(36);
  it("the generated program really has about 500 lines", () => {
    const lines = big.split("\n").length;
    expect(lines).toBeGreaterThanOrEqual(500);
    console.log(`MEASURE big program: ${lines} lines, ${big.length} bytes`);
  });

  it.each([["small", SMALL, "0"], ["small", SMALL, "2"], ["~500 lines", big, "0"], ["~500 lines", big, "2"]] as const)(
    "%s at -O%s: time and peak memory",
    async (label, source, opt) => {
      const r = await compile(source, { optLevel: opt });
      expect(r.ok, r.rawLog).toBe(true);
      const total = r.timingsMs.compile + r.timingsMs.link + r.timingsMs.verify + r.timingsMs.objdump;
      console.log(`MEASURE ${label} -O${opt}: compile ${r.timingsMs.compile.toFixed(0)} ms, link ${r.timingsMs.link.toFixed(0)} ms, objdump ${r.timingsMs.objdump.toFixed(0)} ms, total ${total.toFixed(0)} ms, peak wasm memory ${mib(r.peakMemoryBytes)} MiB, ELF ${r.elf!.length} bytes`);
      expect(r.peakMemoryBytes).toBeGreaterThan(0);
      expect(r.peakMemoryBytes).toBeLessThan(1024 * 1024 * 1024);
      if (label !== "small") {
        const run = execute(r.elf!);
        expect(run.stop).toBe("exited");
        expect(run.stdout).toMatch(/^total=-?\d+\n$/);
      }
    },
  );

  it("optimised and unoptimised builds of the same program print the same result", async () => {
    const a = execute((await compile(big, { optLevel: "0" })).elf!);
    const b = execute((await compile(big, { optLevel: "2" })).elf!);
    expect(a.stdout).toBe(b.stdout);
    expect(b.machine.cpu.steps).toBeLessThan(a.machine.cpu.steps);
  });
});
