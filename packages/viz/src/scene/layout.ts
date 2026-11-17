// Spatial layout of the 3D world (Y up, metres-like units). A didactic arrangement, not a physical floor plan:
// the CPU in the centre with the datapath units on its top face, and below it the memory as three areas
// (program memory: text/rodata/data/bss; heap; stack). Memory is aggregated by 4 KiB pages, capped per area.
import type { Unit } from "@itm/datapath-model";
import type { MemoryRegion } from "@itm/trace";

export interface Vec3 { x: number; y: number; z: number }

/** The CPU board: a flat slab the datapath is laid out on, like the diagram of a textbook. */
export const CPU = { center: { x: 0, y: 0, z: -4.55 }, size: { x: 23.2, y: 0.5, z: 10.4 } } as const;
const TOP = CPU.center.y + CPU.size.y / 2;

/** Column centres (left to right = the way data flows) and row centres (top to bottom) of the unit grid. */
export const COL_X = [-9, -5.4, -1.8, 1.8, 5.4, 9] as const;
export const ROW_Z = [-8.2, -4.6, -1.0] as const;
/** Free corridors between columns (x) and between rows (z) where wires run without crossing a unit. */
export const CORRIDOR_X = [-7.2, -3.85, 0.25, 3.6, 7.2] as const;
export const LANE_Z = [-6.4, -2.8] as const;

const at = (col: number, row: number): Vec3 => ({ x: COL_X[col]!, y: TOP, z: ROW_Z[row]! });

/** Where each datapath unit sits: (column, row) of the grid. */
export const UNIT_GRID: Record<Unit, [number, number]> = {
  pcAdder: [1, 0], control: [2, 0], branchAdder: [3, 0], branchUnit: [4, 0],
  pc: [0, 1], imem: [1, 1], regfile: [2, 1], alu: [3, 1], dmem: [4, 1], wbMux: [5, 1],
  pcMux: [0, 2], immGen: [2, 2], system: [3, 2],
};

export const UNIT_POS: Record<Unit, Vec3> = Object.fromEntries(
  (Object.entries(UNIT_GRID) as [Unit, [number, number]][]).map(([u, [c, r]]) => [u, at(c, r)]),
) as Record<Unit, Vec3>;

/** The part of the datapath a unit belongs to: it decides the colour of its chip. */
export type UnitGroup = "fetch" | "decode" | "regs" | "exec" | "mem" | "system";
export const UNIT_GROUP: Record<Unit, UnitGroup> = {
  pc: "fetch", pcAdder: "fetch", pcMux: "fetch", imem: "fetch", control: "decode", immGen: "decode", regfile: "regs",
  alu: "exec", branchAdder: "exec", branchUnit: "exec", dmem: "mem", wbMux: "mem", system: "system",
};

/** Footprint of a unit (the register file is larger: it holds the 32 register cells). */
export const UNIT_SIZE = { x: 2.8, y: 0.45, z: 1.8 } as const;
export const REGFILE_SIZE = { x: 3.4, z: 2.3 } as const;
export const sizeOf = (u: Unit): { x: number; z: number } => (u === "regfile" ? REGFILE_SIZE : UNIT_SIZE);

/** Register cell pitch on the register file: 8 columns by 4 rows. */
export const CELL = 0.4;

/** Centre of the top face of register cell `i` (0..31). */
export function registerCell(i: number): Vec3 {
  const p = UNIT_POS.regfile;
  return { x: p.x - 3.5 * CELL + (i % 8) * CELL, y: p.y + UNIT_SIZE.y + 0.02, z: p.z - 1.5 * CELL + Math.floor(i / 8) * CELL };
}

/** Short names for the labels written on the units (the full names are in the inspector). */
export const UNIT_SHORT: Record<Unit, string> = {
  pc: "PC", pcAdder: "PC + 4", imem: "Instr. mem.", pcMux: "PC mux", control: "Control", regfile: "Registers",
  immGen: "Immediate", branchAdder: "Branch target", alu: "ALU", system: "System", branchUnit: "Branch?", dmem: "Data mem.", wbMux: "Write-back mux",
};

export const UNIT_NAME: Record<Unit, string> = {
  pc: "PC", pcAdder: "PC + 4", imem: "Instruction memory", pcMux: "PC selection", control: "Control unit",
  regfile: "Register file", immGen: "Immediate generator", branchAdder: "Branch adder", alu: "ALU",
  system: "System calls", branchUnit: "Branch decision", dmem: "Data memory access", wbMux: "Write-back selection",
};

export type Area = "program" | "heap" | "stack";
export const AREA_ORIGIN: Record<Area, Vec3> = {
  program: { x: -7.8, y: 0, z: 3.4 },
  heap: { x: 0, y: 0, z: 3.4 },
  stack: { x: 7.8, y: 0, z: 3.4 },
};
export const AREA_NAME: Record<Area, string> = { program: "Program memory", heap: "Heap", stack: "Stack" };
const COLS = 6, PITCH = 0.7;
/** Most pages drawn per area; more are summarised ("+N pages"). */
export const MAX_TILES = 48;

export interface MemTile {
  area: Area;
  region: MemoryRegion["name"];
  /** Page number (address >>> 12). */
  page: number;
  pos: Vec3;
}

/** A part of the address space no access may touch (the null page, the guard zone between heap and stack). */
export interface ForbiddenZone { name: "null-page" | "guard"; start: number; end: number; pos: Vec3 }

export interface MemoryScene { tiles: MemTile[]; hidden: Record<Area, number>; forbidden: ForbiddenZone[] }

const areaOf = (r: MemoryRegion["name"]): Area | null =>
  r === "text" || r === "rodata" || r === "data" || r === "bss" ? "program" : r === "heap" ? "heap" : r === "stack" ? "stack" : null;

/**
 * Pages to draw: every page of the program's sections, the heap up to the current break, and the stack from the
 * page of sp up to its top (the part in use). Each area is a grid of up to MAX_TILES pages.
 */
export function memoryScene(regions: MemoryRegion[], brk: number, sp: number): MemoryScene {
  const pagesByArea: Record<Area, { page: number; region: MemoryRegion["name"] }[]> = { program: [], heap: [], stack: [] };
  for (const r of regions) {
    const area = areaOf(r.name);
    if (!area) continue;
    let start = r.start, end = r.end;
    if (r.name === "heap") end = Math.max(r.start, brk);
    if (r.name === "stack") start = Math.max(r.start, Math.min(sp >>> 0, r.end - 1));
    for (let p = start >>> 12; end > start && p <= (end - 1) >>> 12; p++) {
      if (!pagesByArea[area].some((x) => x.page === p)) pagesByArea[area].push({ page: p, region: r.name });
    }
  }
  const tiles: MemTile[] = [];
  const hidden = { program: 0, heap: 0, stack: 0 };
  for (const area of ["program", "heap", "stack"] as Area[]) {
    // The stack grows down: its top pages (in use for longest) are kept when there are too many.
    const pages = area === "stack" ? pagesByArea[area].slice(-MAX_TILES) : pagesByArea[area].slice(0, MAX_TILES);
    hidden[area] = pagesByArea[area].length - pages.length;
    const o = AREA_ORIGIN[area];
    pages.forEach(({ page, region }, i) => {
      const col = i % COLS, row = Math.floor(i / COLS);
      tiles.push({ area, region, page, pos: { x: o.x + (col - (COLS - 1) / 2) * PITCH, y: o.y, z: o.z + row * PITCH } });
    });
  }
  const forbidden: ForbiddenZone[] = [];
  for (const r of regions) {
    if (r.name === "null-page") forbidden.push({ name: "null-page", start: r.start, end: r.end, pos: { x: AREA_ORIGIN.program.x, y: 0, z: AREA_ORIGIN.program.z + 5.6 } });
    if (r.name === "guard") forbidden.push({ name: "guard", start: r.start, end: r.end, pos: { x: (AREA_ORIGIN.heap.x + AREA_ORIGIN.stack.x) / 2, y: 0, z: AREA_ORIGIN.heap.z + 5.6 } });
  }
  return { tiles, hidden, forbidden };
}

/** The forbidden zone containing `addr`, if any. */
export function forbiddenAt(scene: MemoryScene, addr: number): ForbiddenZone | null {
  const a = addr >>> 0;
  return scene.forbidden.find((z) => a >= z.start && a < z.end) ?? null;
}

/** The drawn page holding `addr`, or null when that page is not part of the scene. */
export function tileOf(scene: MemoryScene, addr: number): MemTile | null {
  const page = (addr >>> 0) >>> 12;
  return scene.tiles.find((t) => t.page === page) ?? null;
}

/** Height of each stack frame block and the gap between them, above the stack area. */
export const FRAME = { height: 0.42, gap: 0.1, width: 3.4, depth: 1.0 } as const;
export function framePosition(index: number): Vec3 {
  const o = AREA_ORIGIN.stack;
  return { x: o.x, y: 0.55 + index * (FRAME.height + FRAME.gap), z: o.z - 1.25 };
}
