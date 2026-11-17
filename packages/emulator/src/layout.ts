export type Permission = "r" | "rw" | "rx" | "unmapped";

export interface MemoryRegion {
  name: "null-page" | "text" | "rodata" | "data" | "bss" | "heap" | "guard" | "stack";
  start: number;
  /** Exclusive end. */
  end: number;
  permission: Permission;
}

/** Single source of truth for the address space; the emulator, the UI and the 3D view all read this. */
export interface MemoryLayout {
  memorySize: number;
  pageSize: 4096;
  regions: MemoryRegion[];
  heapStart: number;
  /** Highest address brk may reach (stack bottom minus the guard gap). */
  heapLimit: number;
  stackBottom: number;
  stackTop: number;
}

export interface LayoutConfig {
  memorySize: number;
  stackSize: number;
  guardSize: number;
}

export const DEFAULT_LAYOUT_CONFIG: LayoutConfig = {
  memorySize: 16 * 1024 * 1024,
  stackSize: 1024 * 1024,
  guardSize: 64 * 1024,
};

export const STACK_TOP_OFFSET = 16;
const alignUp = (v: number, a: number): number => Math.ceil(v / a) * a;

export interface Segment {
  vaddr: number;
  memsz: number;
  filesz: number;
  readable: boolean;
  writable: boolean;
  executable: boolean;
}

export class LayoutError extends Error {}

/** Builds the layout from the ELF's loadable segments and the configuration. */
export function computeLayout(segments: Segment[], cfg: LayoutConfig = DEFAULT_LAYOUT_CONFIG): MemoryLayout {
  const regions: MemoryRegion[] = [{ name: "null-page", start: 0, end: 0x1000, permission: "unmapped" }];
  let end = 0x1000;
  for (const s of [...segments].sort((a, b) => a.vaddr - b.vaddr)) {
    if (s.vaddr % 4096 !== 0) throw new LayoutError(`segment at 0x${s.vaddr.toString(16)} is not 4 KiB aligned`);
    if (s.vaddr + s.memsz > cfg.memorySize) throw new LayoutError(`segment at 0x${s.vaddr.toString(16)} does not fit in ${cfg.memorySize} bytes of memory`);
    if (s.writable && s.executable) throw new LayoutError(`segment at 0x${s.vaddr.toString(16)} is writable and executable (W+X)`);
    const fileEnd = s.vaddr + s.filesz;
    const memEnd = s.vaddr + s.memsz;
    if (s.executable) {
      regions.push({ name: "text", start: s.vaddr, end: alignUp(memEnd, 4096), permission: "rx" });
    } else if (!s.writable) {
      regions.push({ name: "rodata", start: s.vaddr, end: alignUp(memEnd, 4096), permission: "r" });
    } else {
      if (fileEnd > s.vaddr) regions.push({ name: "data", start: s.vaddr, end: fileEnd, permission: "rw" });
      if (memEnd > fileEnd) regions.push({ name: "bss", start: fileEnd, end: memEnd, permission: "rw" });
    }
    end = Math.max(end, alignUp(memEnd, 4096));
  }
  const stackTop = cfg.memorySize - STACK_TOP_OFFSET;
  const stackBottom = cfg.memorySize - cfg.stackSize;
  const heapLimit = stackBottom - cfg.guardSize;
  if (end > heapLimit) throw new LayoutError("program does not fit: no room left for heap, guard and stack");
  regions.push({ name: "heap", start: end, end, permission: "rw" });
  regions.push({ name: "guard", start: heapLimit, end: stackBottom, permission: "unmapped" });
  regions.push({ name: "stack", start: stackBottom, end: cfg.memorySize, permission: "rw" });
  return { memorySize: cfg.memorySize, pageSize: 4096, regions, heapStart: end, heapLimit, stackBottom, stackTop };
}

/** Plain-language reason for an access fault at `addr`, using the layout to say what was hit. */
export function explainFault(layout: MemoryLayout, addr: number, access: "read" | "write" | "fetch", reason: "unmapped" | "permission"): string {
  const hex = `0x${addr.toString(16)}`;
  const verb = access === "read" ? "read" : access === "write" ? "write" : "execute";
  if (addr < 0x1000) {
    return `Null pointer dereference: tried to ${verb} at ${hex}. The first page of memory (0x0–0xfff) is never mapped, ` +
      `so using a NULL pointer (or a small offset from it) always fails.`;
  }
  if (addr >= layout.heapLimit && addr < layout.stackBottom) {
    return `Possible stack or heap overflow: tried to ${verb} at ${hex}, inside the guard zone (${layout.heapLimit.toString(16)}–${layout.stackBottom.toString(16)}) ` +
      `that separates the heap from the stack and is not mapped.`;
  }
  if (addr >= layout.memorySize) {
    return `Address outside memory: ${hex} is above the ${layout.memorySize / 1048576} MiB available.`;
  }
  if (reason === "permission") {
    if (access === "write") return `Write to read-only memory: ${hex} belongs to code or constant data, which cannot be modified.`;
    if (access === "fetch") return `Attempt to execute data: ${hex} is in a page without execute permission (the CPU only runs code from .text).`;
    return `Read without permission at ${hex}.`;
  }
  return `Access to unmapped memory: tried to ${verb} at ${hex}, an address the program has not been given.`;
}
