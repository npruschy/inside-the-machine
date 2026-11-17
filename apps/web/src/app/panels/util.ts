import type { MemoryRegion } from "@itm/trace";
import type { Program } from "../store";

const REGION_NAMES: Record<MemoryRegion["name"], string> = {
  "null-page": "null page", text: "code (.text)", rodata: "constants (.rodata)", data: "data (.data)",
  bss: "zero-initialized data (.bss)", heap: "heap", guard: "guard zone", stack: "stack",
};

export function regionOf(program: Program, addr: number): MemoryRegion | null {
  const a = addr >>> 0;
  return program.bundle.memoryLayout.regions.find((r) => a >= r.start && a < r.end) ?? null;
}

export const regionName = (r: MemoryRegion | null) => (r ? REGION_NAMES[r.name] : "outside the memory map");

/** True for values that point into readable data (not code, not the null page): worth a "view in memory" link. */
export function isMemoryAddress(program: Program, v: number): boolean {
  const r = regionOf(program, v);
  return r !== null && (r.name === "data" || r.name === "bss" || r.name === "rodata" || r.name === "heap" || r.name === "stack");
}

/** The function range containing `pc`, if any. */
export function functionAt(program: Program, pc: number) {
  return program.functions.find((f) => pc >= f.start && pc < f.end) ?? null;
}

/** Scrolls `el` into view inside its scroll container only (never the page, which scrollIntoView would move). */
export function revealInContainer(el: HTMLElement | null, container: HTMLElement | null): void {
  if (!el || !container) return;
  const c = container.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (r.top < c.top + 24) container.scrollTop -= c.top + 24 - r.top + c.height / 3;
  else if (r.bottom > c.bottom) container.scrollTop += r.bottom - c.bottom + c.height / 3;
}
