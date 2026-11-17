// Optimised code has incomplete debug information. The parser must not fail, and every variable whose
// location cannot be resolved must say why (the UI shows "value not available" plus that reason).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDebugInfo } from "../../packages/debuginfo/src/index";
import { ROOT, compile } from "./support";

const programs = ["binary_tree", "qsort_fp", "matrix_mul", "printf_formats", "stack_queue", "bubble_sort", "string_reverse"];

describe("DWARF of optimised builds", () => {
  it.each(programs)("%s at -O2 parses, and unresolved locations carry a reason", async (name) => {
    const built = await compile(fs.readFileSync(path.join(ROOT, "corpus", name, "main.c"), "utf8"), { optLevel: "2" });
    expect(built.ok, built.rawLog).toBe(true);
    const info = parseDebugInfo(built.elf!);
    expect(info.functions.length).toBeGreaterThan(0);
    expect(info.lineTable.length).toBeGreaterThan(0);
    for (const f of info.functions) {
      for (const v of f.variables) {
        if (v.location.kind === "unsupported") expect(v.location.reason.length, `${f.name}.${v.name}`).toBeGreaterThan(10);
      }
      expect(f.frameSize, f.name).toBeDefined();
    }
  });

  it("-O2 produces at least one location the parser reports as unsupported (location lists / optimised out)", async () => {
    let unsupported = 0;
    for (const name of programs) {
      const built = await compile(fs.readFileSync(path.join(ROOT, "corpus", name, "main.c"), "utf8"), { optLevel: "2" });
      const info = parseDebugInfo(built.elf!);
      unsupported += info.functions.flatMap((f) => f.variables).filter((v) => v.location.kind === "unsupported").length;
    }
    expect(unsupported).toBeGreaterThan(0);
  });

  it("an ELF built without -g has no debug info and says so", async () => {
    const built = await compile("int main(void) { return 0; }\n", { debugInfo: false });
    expect(built.ok).toBe(true);
    expect(() => parseDebugInfo(built.elf!)).toThrow(/compile with -g/);
  });
});
