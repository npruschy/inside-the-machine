// Measures emulator throughput (instructions per second) without and with tracing.
// usage: tsx tools/bench/emulator-bench.mts <assets dir>
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { compileC, unpackSysroot } from "../../packages/toolchain/src/index";
import { Machine } from "../../packages/emulator/src/index";

const assets = process.argv[2]!;
const src = fs.readFileSync(path.join(import.meta.dirname, "bench.c"), "utf8");
const llvm = await WebAssembly.compile(fs.readFileSync(path.join(assets, "llvm.wasm")));
const sysroot = unpackSysroot(new Uint8Array(fs.readFileSync(path.join(assets, "sysroot.bin"))));

fs.mkdirSync("/tmp/itm-bench", { recursive: true });
fs.writeFileSync("/tmp/itm-bench/b.c", src);
execFileSync("clang", ["-O0", "-w", "/tmp/itm-bench/b.c", "-o", "/tmp/itm-bench/b"]);
const expected = execFileSync("/tmp/itm-bench/b").toString();

for (const opt of ["0", "2"] as const) {
  const r = await compileC(llvm, sysroot, src, { optLevel: opt });
  if (!r.ok || !r.elf) throw new Error(`compile -O${opt} failed: ${r.rawLog}`);
  const modes: [string, (m: Machine) => void][] = [
    ["no trace", (m) => void m.run()],
    ["trace enabled (info filled, run())", (m) => { m.cpu.tracing = true; m.run(); }],
    ["trace + per-step consumer (step())", (m) => {
      m.cpu.tracing = true;
      let sink = 0;
      while (m.step() === "running") sink += m.cpu.info.nextPc ^ m.cpu.info.rdNew;
      if (sink === 0.5) console.log(sink);
    }],
  ];
  for (const [label, go] of modes) {
    const m = Machine.load(r.elf, { maxSteps: 1_000_000_000 });
    let out = "";
    m.onOutput = (_fd, b) => (out += new TextDecoder().decode(b));
    const t0 = performance.now();
    go(m);
    const ms = performance.now() - t0;
    const ok = out === expected && m.cpu.stop === "exited";
    console.log(`-O${opt} ${label.padEnd(36)} ${m.cpu.steps.toLocaleString("en")} instr  ${ms.toFixed(0).padStart(6)} ms  ${(m.cpu.steps / ms / 1000).toFixed(1).padStart(6)} MIPS  output ${ok ? "OK" : `MISMATCH (${JSON.stringify(out)} vs ${JSON.stringify(expected)})`}`);
  }
}
