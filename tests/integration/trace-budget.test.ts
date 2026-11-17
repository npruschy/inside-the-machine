// Section 7.2: a 50-million-step execution stays within the default 256 MB trace budget, and seeking still
// reproduces exact states after checkpoints were thinned.
import { describe, expect, it } from "vitest";
import { TraceSession, stateHash } from "../../packages/trace/src/index";
import { Machine } from "../../packages/emulator/src/index";
import { compile } from "./support";

const HOSTILE = `#include <stdlib.h>
static unsigned work(unsigned *buf, unsigned n, unsigned seed) {
  for (unsigned i = 0; i < n; i++) { seed = seed * 1664525u + 1013904223u; buf[(seed >> 8) % n] += seed; }
  return seed;
}
int main(void) {
  unsigned n = 256 * 1024;
  unsigned *buf = malloc(n * sizeof *buf);
  unsigned seed = 1;
  for (;;) seed = work(buf, n, seed);
}
`;
const mib = (b: number) => `${(b / 1048576).toFixed(1)} MiB`;

describe("trace memory budget", () => {
  it("50 million steps fit in 256 MB and every visited state is exact", { timeout: 600_000 }, async () => {
    const built = await compile(HOSTILE);
    const s = new TraceSession(built.elf!);
    const gc = (globalThis as { gc?: () => void }).gc;
    const real = () => { gc?.(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
    const before = real();
    const t0 = performance.now();
    const stop = s.extend();
    const ms = performance.now() - t0;
    const u = s.memoryUsage();
    console.log(`BUDGET recorded ${s.frontier.toLocaleString("en")} steps in ${(ms / 1000).toFixed(1)} s (${(s.frontier / ms / 1000).toFixed(1)} MIPS with recording)`);
    console.log(`BUDGET usage: total ${mib(u.total)} = checkpoints ${mib(u.checkpoints)} (${s.checkpointCount} kept) + flow index ${mib(u.flowIndex)} (${s.flow.count.toLocaleString("en")} jumps) + events ${mib(u.events)} + heap ${mib(u.heap)} + machine ${mib(u.machineMemory)}`);
    const measured = real() - before;
    console.log(`BUDGET measured with ${gc ? "a forced GC" : "NO forced GC (run with NODE_OPTIONS=--expose-gc)"}: JS heap + ArrayBuffers grew ${mib(measured)}`);
    expect(stop).toBe("step-limit");
    expect(s.frontier).toBe(50_000_000);
    expect(u.total).toBeLessThanOrEqual(256 * 1024 * 1024);
    expect(gc, "the real measurement needs --expose-gc").toBeDefined();
    expect(measured).toBeLessThanOrEqual(256 * 1024 * 1024);
    expect(s.checkpointCount).toBeLessThan(500); // thinning happened

    // Exactness after thinning: compare with a plain machine run straight to the same step.
    const reference = (k: number) => { const m = Machine.load(built.elf!); m.run(k); return stateHash(m); };
    const t1 = performance.now();
    for (const k of [49_999_999, 25_000_123, 1_234_567, 12, 40_000_000]) {
      expect(s.hashAt(k), `step ${k}`).toBe(reference(k));
    }
    console.log(`BUDGET 5 random seeks + reference runs: ${((performance.now() - t1) / 1000).toFixed(1)} s`);
    const t2 = performance.now();
    s.hashAt(30_000_000);
    console.log(`BUDGET one backward seek far from any anchor: ${(performance.now() - t2).toFixed(0)} ms`);
    expect(s.memoryUsage().total).toBeLessThanOrEqual(256 * 1024 * 1024);
  });
});
