// Phase 7 acceptance: over whole traces, the number of animations emitted equals the number of events that the
// current mode animates (none invented, none silently dropped), and every memory access lands on drawn memory.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TraceSession } from "../../packages/trace/src/index";
import { datapathEvents } from "../../packages/datapath-model/src/index";
import { aggregate, isAnimated, memoryScene, planStep, tileOf, type Mode } from "../../packages/viz/src/index";
import { parseElf, computeLayout } from "../../packages/emulator/src/index";
import { ROOT, compile } from "./support";

const MODES: Mode[] = ["beginner", "intermediate", "advanced"];
const PROGRAMS = ["factorial", "linked_list", "structs", "bubble_sort", "hanoi", "malloc_realloc", "scanf_ints", "null_deref"];

describe.each(PROGRAMS)("3D animation plan: %s", (name) => {
  it("emits exactly one animation per animated event in every mode, and memory accesses land on drawn pages", async () => {
    const dir = path.join(ROOT, "corpus", name);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")) as { stdin?: string };
    const built = await compile(fs.readFileSync(path.join(dir, "main.c"), "utf8"));
    const s = new TraceSession(built.elf!, {}, { checkpointInterval: 20_000, windowRadius: 20_000 });
    if (meta.stdin) s.feedInput(new TextEncoder().encode(fs.readFileSync(path.join(dir, meta.stdin), "utf8")));
    s.closeInput();
    s.extend();

    const totals = Object.fromEntries(MODES.map((m) => [m, { planned: 0, expected: 0, aggregated: 0 }]));
    let minSp = s.stateAt(0).regs[2]!;
    const accesses: number[] = [];
    for (let from = 0; from < s.frontier; from += 5_000) {
      const batch = s.getRecords(from, Math.min(s.frontier, from + 5_000));
      const events = batch.map((r) => datapathEvents(r));
      batch.forEach((r, i) => {
        for (const w of r.regWrites) if (w.reg === 2) minSp = Math.min(minSp, w.new);
        for (const m of r.memReads) accesses.push(m.addr);
        for (const m of r.memWrites) accesses.push(m.addr);
        for (const mode of MODES) {
          const plan = planStep(r.step, events[i]!, r.control, { mode, stepMs: 900 });
          const expected = events[i]!.filter((e) => isAnimated(e, mode)).length;
          totals[mode]!.planned += plan.length;
          totals[mode]!.expected += expected;
          // Each animation points at its own source event, of the same kind, in order.
          const idx = plan.map((a) => a.eventIndex);
          expect(new Set(idx).size).toBe(idx.length);
          for (const a of plan) expect(events[i]![a.eventIndex]!.kind).toBe(a.kind);
        }
      });
      for (const mode of MODES) totals[mode]!.aggregated += aggregate(events, mode).events;
    }
    for (const mode of MODES) {
      expect(totals[mode]!.planned).toBe(totals[mode]!.expected);
      expect(totals[mode]!.aggregated).toBe(totals[mode]!.expected);
      expect(totals[mode]!.expected).toBeGreaterThan(0);
    }
    expect(totals.beginner!.expected).toBeLessThan(totals.advanced!.expected);

    // Memory: with the final break and the lowest sp, every recorded access is on a drawn page.
    const layout = computeLayout(parseElf(built.elf!).segments);
    const scene = memoryScene(layout.regions, s.stateAt(s.frontier).brk, minSp);
    const off = accesses.filter((a) => !tileOf(scene, a)).map((a) => `0x${a.toString(16)}`);
    expect(new Set(off)).toEqual(new Set());
    expect(accesses.length).toBeGreaterThan(0);
  });
});
