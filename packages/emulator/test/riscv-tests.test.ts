// Runs the official riscv-tests (rv32ui-p-*, rv32um-p-*) on the emulator's test mode.
// The ELFs are built by tools/riscv-tests/build.sh into build-out/riscv-tests (or RISCV_TESTS_DIR).
// This test FAILS, it does not skip, when they are missing.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Machine } from "../src/machine";

const dir = process.env.RISCV_TESTS_DIR ?? path.resolve(import.meta.dirname, "../../../build-out/riscv-tests");
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^rv32u[im]-p-/.test(f)).sort() : [];

/** The test environment reports through `tohost`: 1 = pass, (testnum << 1) | 1 = test `testnum` failed. */
function runTest(file: string): { result: "pass" | "fail" | "timeout"; tohost: number; steps: number; detail: string } {
  const m = Machine.loadForRiscvTests(new Uint8Array(fs.readFileSync(path.join(dir, file))));
  const tohostAddr = m.elf.symbols.get("tohost");
  if (tohostAddr === undefined) throw new Error(`${file}: no tohost symbol`);
  const limit = 1_000_000;
  for (let i = 0; i < limit; i++) {
    m.step();
    const v = m.mem.load32(tohostAddr);
    if (v !== 0) {
      return { result: v === 1 ? "pass" : "fail", tohost: v, steps: m.cpu.steps, detail: v === 1 ? "" : `failed subtest ${v >>> 1}` };
    }
    if (m.cpu.stop !== "running") return { result: "fail", tohost: 0, steps: m.cpu.steps, detail: `stopped: ${m.cpu.stop} ${m.cpu.trap?.explanation ?? ""}` };
  }
  return { result: "timeout", tohost: 0, steps: limit, detail: "no tohost write within the step limit" };
}

describe("riscv-tests", () => {
  it("the compiled test ELFs are present", () => {
    expect(files.length, `no riscv-tests ELFs in ${dir}; run tools/riscv-tests/build.sh`).toBeGreaterThanOrEqual(50);
    expect(files).toContain("rv32ui-p-add");
    expect(files).toContain("rv32ui-p-fence_i");
    expect(files).toContain("rv32ui-p-ma_data");
    expect(files).toContain("rv32um-p-divu");
  });

  it.each(files)("%s", (file) => {
    const r = runTest(file);
    expect(r.detail).toBe("");
    expect(r.result).toBe("pass");
    expect(r.tohost).toBe(1);
  });
});
