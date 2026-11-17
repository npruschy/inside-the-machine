import { describe, expect, it } from "vitest";
import type { DatapathEvent } from "@itm/datapath-model";
import type { MemoryRegion } from "@itm/trace";
import { MAX_TILES, UNIT_POS, forbiddenAt, registerCell, aggregate, isAnimated, memoryScene, planStep, semanticOf, tileOf } from "../src/index";

const ev = (kind: DatapathEvent["kind"], unit: DatapathEvent["unit"], extra: object = {}) =>
  ({ kind, unit, stage: "execute", flows: [], text: kind, ...extra }) as unknown as DatapathEvent;

const EVENTS = [
  ev("fetch", "imem"), ev("pcIncrement", "pcAdder"), ev("decode", "control"), ev("regRead", "regfile"), ev("immGen", "immGen"),
  ev("alu", "alu"), ev("writeback", "regfile", { reg: 10 }), ev("pcUpdate", "pcMux"),
];

describe("animation planning", () => {
  it("animates more detail as the mode advances, always keeping the source event index", () => {
    const counts = (["beginner", "intermediate", "advanced"] as const).map((mode) => planStep(7, EVENTS, "none", { mode, stepMs: 900 }).length);
    expect(counts).toEqual([4, 6, 8]);
    const plan = planStep(7, EVENTS, "none", { mode: "beginner", stepMs: 900 });
    expect(plan.map((a) => a.eventIndex)).toEqual([0, 3, 5, 6]);
    expect(plan.map((a) => a.kind)).toEqual(["fetch", "regRead", "alu", "writeback"]);
    expect(plan.every((a) => a.step === 7)).toBe(true);
    expect(plan[3]!.startMs + plan[3]!.durationMs).toBeCloseTo(900);
  });

  it("with no time (reduced motion or a jump) every animation is instantaneous but none is dropped", () => {
    const plan = planStep(0, EVENTS, "none", { mode: "advanced", stepMs: 0 });
    expect(plan).toHaveLength(EVENTS.length);
    expect(plan.every((a) => a.durationMs === 0 && a.startMs === 0)).toBe(true);
  });

  it("colours follow the semantics: reads, writes, calls, errors", () => {
    expect(semanticOf(ev("regRead", "regfile"), "none")).toBe("read");
    expect(semanticOf(ev("writeback", "regfile", { reg: 5 }), "none")).toBe("write");
    expect(semanticOf(ev("pcUpdate", "pcMux"), "call")).toBe("stack");
    expect(semanticOf(ev("trap", "dmem"), "trap")).toBe("error");
    expect(isAnimated(ev("decode", "control"), "beginner")).toBe(false);
  });

  it("aggregation counts every animated event once, per unit", () => {
    const a = aggregate([EVENTS, EVENTS], "intermediate");
    expect(a.steps).toBe(2);
    expect(a.events).toBe(12);
    expect([...a.perUnit.values()].reduce((x, y) => x + y, 0)).toBe(12);
    expect(a.perUnit.get("regfile")).toBe(4);
  });
});

describe("spatial layout", () => {
  const regions: MemoryRegion[] = [
    { name: "null-page", start: 0, end: 0x1000, permission: "unmapped" },
    { name: "text", start: 0x10000, end: 0x13000, permission: "rx" },
    { name: "rodata", start: 0x13000, end: 0x14000, permission: "r" },
    { name: "data", start: 0x14000, end: 0x1403c, permission: "rw" },
    { name: "bss", start: 0x1403c, end: 0x14148, permission: "rw" },
    { name: "heap", start: 0x15000, end: 0x15000, permission: "rw" },
    { name: "guard", start: 0xef0000, end: 0xf00000, permission: "unmapped" },
    { name: "stack", start: 0xf00000, end: 0x1000000, permission: "rw" },
  ];

  it("draws the program's pages, the heap up to brk and the stack in use, each address on its page", () => {
    const s = memoryScene(regions, 0x17010, 0xffffd0);
    const area = (a: string) => s.tiles.filter((t) => t.area === a);
    expect(area("program").map((t) => t.page)).toEqual([0x10, 0x11, 0x12, 0x13, 0x14]); // data and bss share page 0x14
    expect(area("heap").map((t) => t.page)).toEqual([0x15, 0x16, 0x17]);
    expect(area("stack").map((t) => t.page)).toEqual([0xfff]);
    expect(tileOf(s, 0x14040)!.region).toBe("data");
    expect(tileOf(s, 0xffffc0)!.area).toBe("stack");
    expect(tileOf(s, 0x0)).toBeNull();
  });

  it("lists the zones nobody may access, and finds the one containing an address", () => {
    const s = memoryScene(regions, 0x15000, 0xffffd0);
    expect(s.forbidden.map((z) => z.name)).toEqual(["null-page", "guard"]);
    expect(forbiddenAt(s, 0x10)?.name).toBe("null-page");
    expect(forbiddenAt(s, 0xef0000)?.name).toBe("guard");
    expect(forbiddenAt(s, 0xeffffc)?.name).toBe("guard");
    expect(forbiddenAt(s, 0xf00000)).toBeNull();
    expect(forbiddenAt(s, 0x10000)).toBeNull();
  });

  it("caps each area and reports how many pages are summarised", () => {
    const s = memoryScene(regions, 0x15000 + 100 * 4096, 0xf00000);
    expect(s.tiles.filter((t) => t.area === "heap")).toHaveLength(MAX_TILES);
    expect(s.hidden.heap).toBe(100 - MAX_TILES);
    // The stack keeps its top pages.
    expect(s.tiles.filter((t) => t.area === "stack").at(-1)!.page).toBe(0xfff);
    expect(s.hidden.stack).toBe(256 - MAX_TILES);
  });

  it("lays the 32 register cells on a grid over the register file, none overlapping", () => {
    const cells = Array.from({ length: 32 }, (_, i) => registerCell(i));
    for (let i = 0; i < 32; i++) for (let j = i + 1; j < 32; j++) expect(Math.hypot(cells[i]!.x - cells[j]!.x, cells[i]!.z - cells[j]!.z)).toBeGreaterThan(0.25);
    expect(new Set(cells.map((c) => c.y)).size).toBe(1);
  });

  it("places every datapath unit on the CPU's top face without overlaps", () => {
    const ps = Object.values(UNIT_POS);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      expect(Math.hypot(ps[i]!.x - ps[j]!.x, ps[i]!.z - ps[j]!.z)).toBeGreaterThan(1.5);
    }
  });
});

describe("backward plan", () => {
  it("reverses the order and the direction of the data, with the same events", () => {
    const evs = [
      ev("regRead", "regfile", { flows: [{ from: "regfile", to: "alu", value: 5, label: "x11" }] }),
      ev("alu", "alu", { flows: [{ from: "alu", to: "wbMux", value: 8, label: "resultado" }] }),
      ev("writeback", "regfile", { reg: 10, flows: [{ from: "wbMux", to: "regfile", value: 8, label: "x10" }] }),
    ];
    const fwd = planStep(1, evs, "none", { mode: "intermediate", stepMs: 900 });
    const back = planStep(1, evs, "none", { mode: "intermediate", stepMs: 900, direction: "backward" });
    expect(back.map((a) => a.eventIndex)).toEqual(fwd.map((a) => a.eventIndex).reverse());
    expect(back.every((a) => a.backward) && fwd.every((a) => !a.backward)).toBe(true);
    expect(back[0]!.flows[0]).toMatchObject({ from: "regfile", to: "wbMux", value: 8 });
    expect(back[0]!.startMs).toBe(0);
    expect(back.at(-1)!.startMs + back.at(-1)!.durationMs).toBeCloseTo(900);
  });
});

import type { Unit } from "@itm/datapath-model";
import { REGFILE_SIZE, UNIT_GROUP, UNIT_SIZE, sizeOf, pointAt, wireRoute, WIRE_EDGES, CPU } from "../src/index";

describe("datapath wires", () => {
  const units = Object.keys(UNIT_POS) as Unit[];
  const rect = (u: Unit) => { const p = UNIT_POS[u], s = sizeOf(u); return { x0: p.x - s.x / 2, x1: p.x + s.x / 2, z0: p.z - s.z / 2, z1: p.z + s.z / 2 }; };
  /** Length of an axis-aligned segment's part that lies strictly inside a unit's footprint. */
  const inside = (a: { x: number; z: number }, b: { x: number; z: number }, u: Unit) => {
    const r = rect(u);
    if (a.z === b.z) return a.z > r.z0 && a.z < r.z1 ? Math.max(0, Math.min(Math.max(a.x, b.x), r.x1) - Math.max(Math.min(a.x, b.x), r.x0)) : 0;
    return a.x > r.x0 && a.x < r.x1 ? Math.max(0, Math.min(Math.max(a.z, b.z), r.z1) - Math.max(Math.min(a.z, b.z), r.z0)) : 0;
  };

  it("every unit fits on the board and no two units overlap", () => {
    for (const u of units) { const r = rect(u); expect(r.x0).toBeGreaterThan(-CPU.size.x / 2); expect(r.x1).toBeLessThan(CPU.size.x / 2); expect(r.z0).toBeGreaterThan(CPU.center.z - CPU.size.z / 2); expect(r.z1).toBeLessThan(CPU.center.z + CPU.size.z / 2); }
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      const a = rect(units[i]!), b = rect(units[j]!);
      expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.z1 <= b.z0 || b.z1 <= a.z0, `${units[i]} overlaps ${units[j]}`).toBe(true);
    }
    expect(UNIT_SIZE.x).toBeLessThan(REGFILE_SIZE.x);
  });

  it("every wire starts and ends at its two units and never runs through another unit", () => {
    for (const [a, b] of WIRE_EDGES) {
      for (const [from, to] of [[a, b], [b, a]] as [Unit, Unit][]) {
        const r = wireRoute(from, to);
        expect(r.points[0]).toMatchObject({ x: UNIT_POS[from].x, z: UNIT_POS[from].z });
        expect(r.points.at(-1)).toMatchObject({ x: UNIT_POS[to].x, z: UNIT_POS[to].z });
        for (let i = 1; i < r.points.length; i++) {
          const p = r.points[i - 1]!, q = r.points[i]!;
          expect(p.x === q.x || p.z === q.z, `${from}>${to} has a diagonal segment`).toBe(true); // orthogonal only
          for (const u of units) if (u !== from && u !== to) expect(inside(p, q, u), `${from}>${to} crosses ${u}`).toBeLessThan(1e-6);
        }
      }
    }
  });

  it("the reverse route is the same wire and positions along it are continuous", () => {
    const f = wireRoute("alu", "wbMux"), r = wireRoute("wbMux", "alu");
    expect(r.length).toBeCloseTo(f.length);
    expect(pointAt(f, 0)).toMatchObject({ x: UNIT_POS.alu.x, z: UNIT_POS.alu.z });
    expect(pointAt(f, 1)).toMatchObject({ x: UNIT_POS.wbMux.x, z: UNIT_POS.wbMux.z });
    let last = pointAt(f, 0);
    for (let k = 1; k <= 100; k++) { const p = pointAt(f, k / 100); expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(f.length / 20); last = p; }
  });

  it("every unit belongs to a group, and the groups follow the datapath stages", () => {
    expect(new Set(units.map((u) => UNIT_GROUP[u]))).toEqual(new Set(["fetch", "decode", "regs", "exec", "mem", "system"]));
    expect(UNIT_GROUP.alu).toBe("exec");
    expect(UNIT_GROUP.imem).toBe("fetch");
    expect(UNIT_GROUP.dmem).toBe("mem");
  });

  it("routes between any two units exist (a flow the model emits is never unroutable)", () => {
    for (const a of units) for (const b of units) if (a !== b) expect(wireRoute(a, b).length).toBeGreaterThan(0);
  });
});
