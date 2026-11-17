import { Trap } from "./traps";

export const PAGE_SIZE = 4096;
export const PAGE_SHIFT = 12;
const PAGE_COUNT = 1 << 20; // 4 GiB of address space, pages created lazily

export const PERM_R = 1;
export const PERM_W = 2;
export const PERM_X = 4;

export type Access = "read" | "write" | "fetch";
export type MisalignedPolicy = "trap" | "allow";

/** Raised by Memory; the CPU turns it into a Trap with an explanation that knows the memory layout. */
export class MemFault extends Error {
  constructor(
    readonly addr: number,
    readonly access: Access,
    readonly reason: "unmapped" | "permission",
  ) {
    super(`${access} fault at 0x${addr.toString(16)} (${reason})`);
  }
}

/**
 * Paged, permission-checked, little-endian memory. Each 4 KiB page is either unmapped or has
 * R/W/X permissions. All state lives in typed arrays owned by this object.
 */
export class Memory {
  private readonly u8: (Uint8Array | undefined)[];
  private readonly u16: (Uint16Array | undefined)[];
  private readonly u32: (Uint32Array | undefined)[];
  private readonly perms: Uint8Array;
  /** Pages written or (re)mapped since the last `takeDirty()`: the copy-on-write set of a checkpoint. */
  private readonly dirtyFlag: Uint8Array;
  private dirtyList: number[] = [];
  private readonly mapped = new Set<number>();
  misaligned: MisalignedPolicy;

  constructor(misaligned: MisalignedPolicy = "trap", memorySize = PAGE_COUNT * PAGE_SIZE) {
    const count = Math.ceil(memorySize / PAGE_SIZE);
    if (!Number.isSafeInteger(count) || count < 1 || count > PAGE_COUNT) throw new RangeError("Invalid memory size.");
    this.u8 = new Array(count);
    this.u16 = new Array(count);
    this.u32 = new Array(count);
    this.perms = new Uint8Array(count);
    this.dirtyFlag = new Uint8Array(count);
    // Pages are accessed through Uint16Array/Uint32Array views, which use the host byte order.
    if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
      throw new Error("This emulator requires a little-endian host (typed-array views assume it).");
    }
    this.misaligned = misaligned;
  }

  /** Maps every page overlapping [addr, addr+size) with `perm`, keeping existing contents. */
  map(addr: number, size: number, perm: number): void {
    if (size <= 0) return;
    if (addr < 0 || addr + size > this.perms.length * PAGE_SIZE) throw new RangeError("Mapping is outside guest memory.");
    const first = addr >>> PAGE_SHIFT;
    const last = (addr + size - 1) >>> PAGE_SHIFT;
    for (let p = first; p <= last; p++) {
      if (!this.u8[p]) this.allocate(p);
      this.perms[p] = perm;
      this.markDirty(p);
    }
  }

  private allocate(p: number): void {
    const buf = new ArrayBuffer(PAGE_SIZE);
    this.u8[p] = new Uint8Array(buf);
    this.u16[p] = new Uint16Array(buf);
    this.u32[p] = new Uint32Array(buf);
    this.mapped.add(p);
  }

  private markDirty(p: number): void {
    if (this.dirtyFlag[p]) return;
    this.dirtyFlag[p] = 1;
    this.dirtyList.push(p);
  }

  get dirtyPagesCount(): number { return this.dirtyList.length; }
  get estimatedBytes(): number {
    return this.perms.length * (3 * 8 + 2) + this.mapped.size * (PAGE_SIZE + 512);
  }

  /** Returns the pages modified since the previous call and starts a new modification set. */
  takeDirty(): number[] {
    const list = this.dirtyList;
    for (const p of list) this.dirtyFlag[p] = 0;
    this.dirtyList = [];
    return list;
  }

  /** Indices of the currently mapped pages, ascending. */
  mappedPages(): number[] {
    return [...this.mapped].sort((a, b) => a - b);
  }

  /** The page's bytes without copying (do not modify), or undefined if unmapped. */
  pageView(p: number): Uint8Array | undefined {
    return this.u8[p];
  }

  pagePermission(p: number): number {
    return this.perms[p] ?? 0;
  }

  /** Replaces a whole page (restoring a checkpoint). `data === null` unmaps it. */
  writePage(p: number, data: Uint8Array | null, perm: number): void {
    if (data === null) {
      this.u8[p] = undefined;
      this.u16[p] = undefined;
      this.u32[p] = undefined;
      this.perms[p] = 0;
      this.mapped.delete(p);
    } else {
      if (!this.u8[p]) this.allocate(p);
      this.u8[p]!.set(data);
      this.perms[p] = perm;
    }
    this.markDirty(p);
  }

  setPermission(addr: number, size: number, perm: number): void {
    const first = addr >>> PAGE_SHIFT;
    const last = (addr + size - 1) >>> PAGE_SHIFT;
    for (let p = first; p <= last; p++) if (this.u8[p]) this.perms[p] = perm;
  }

  permissionAt(addr: number): number {
    return this.perms[addr >>> PAGE_SHIFT] ?? 0;
  }

  isMapped(addr: number): boolean {
    return this.u8[addr >>> PAGE_SHIFT] !== undefined;
  }

  /** Copies bytes into already-mapped memory, ignoring permissions (used by the loader only). */
  poke(addr: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      const a = (addr + i) >>> 0;
      const page = this.u8[a >>> PAGE_SHIFT];
      if (!page) throw new Error(`poke into unmapped page at 0x${a.toString(16)}`);
      page[a & (PAGE_SIZE - 1)] = bytes[i]!;
      if (!this.dirtyFlag[a >>> PAGE_SHIFT]) this.markDirty(a >>> PAGE_SHIFT);
    }
  }

  /** Reads bytes ignoring permissions; unmapped bytes read as 0 (debugger / UI access only). */
  peek(addr: number, length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      const a = (addr + i) >>> 0;
      const page = this.u8[a >>> PAGE_SHIFT];
      out[i] = page ? page[a & (PAGE_SIZE - 1)]! : 0;
    }
    return out;
  }

  private check(addr: number, access: Access, need: number): number {
    const p = addr >>> PAGE_SHIFT;
    if (!this.u8[p]) throw new MemFault(addr, access, "unmapped");
    if ((this.perms[p]! & need) === 0) throw new MemFault(addr, access, "permission");
    return p;
  }

  /** Instruction fetch: 4-byte aligned, executable page. */
  fetch32(addr: number): number {
    const p = this.check(addr, "fetch", PERM_X);
    return this.u32[p]![(addr & (PAGE_SIZE - 1)) >>> 2]!;
  }

  load8(addr: number): number {
    const p = this.check(addr, "read", PERM_R);
    return this.u8[p]![addr & (PAGE_SIZE - 1)]!;
  }

  load16(addr: number): number {
    if (addr & 1) return this.slowLoad(addr, 2);
    const p = this.check(addr, "read", PERM_R);
    return this.u16[p]![(addr & (PAGE_SIZE - 1)) >>> 1]!;
  }

  load32(addr: number): number {
    if (addr & 3) return this.slowLoad(addr, 4);
    const p = this.check(addr, "read", PERM_R);
    return this.u32[p]![(addr & (PAGE_SIZE - 1)) >>> 2]!;
  }

  store8(addr: number, value: number): void {
    const p = this.check(addr, "write", PERM_W);
    if (!this.dirtyFlag[p]) this.markDirty(p);
    this.u8[p]![addr & (PAGE_SIZE - 1)] = value;
  }

  store16(addr: number, value: number): void {
    if (addr & 1) return this.slowStore(addr, value, 2);
    const p = this.check(addr, "write", PERM_W);
    if (!this.dirtyFlag[p]) this.markDirty(p);
    this.u16[p]![(addr & (PAGE_SIZE - 1)) >>> 1] = value;
  }

  store32(addr: number, value: number): void {
    if (addr & 3) return this.slowStore(addr, value, 4);
    const p = this.check(addr, "write", PERM_W);
    if (!this.dirtyFlag[p]) this.markDirty(p);
    this.u32[p]![(addr & (PAGE_SIZE - 1)) >>> 2] = value;
  }

  private slowLoad(addr: number, size: 2 | 4): number {
    if (this.misaligned === "trap") throw misaligned(addr, "read");
    let v = 0;
    for (let i = size - 1; i >= 0; i--) v = ((v << 8) | this.load8((addr + i) >>> 0)) >>> 0;
    return v;
  }

  private slowStore(addr: number, value: number, size: 2 | 4): void {
    if (this.misaligned === "trap") throw misaligned(addr, "write");
    for (let i = 0; i < size; i++) this.store8((addr + i) >>> 0, (value >>> (8 * i)) & 0xff);
  }
}

function misaligned(addr: number, access: "read" | "write"): Trap {
  const hex = `0x${addr.toString(16)}`;
  return new Trap(
    access === "read" ? "load-address-misaligned" : "store-address-misaligned",
    access === "read" ? 4 : 6,
    addr,
    `Misaligned access: tried to ${access === "read" ? "read" : "write"} at ${hex}, which is not a multiple of the data size. ` +
      `This CPU requires natural alignment (like the default Spike configuration); ` +
      `a 4-byte word must be at an address that is a multiple of 4.`,
  );
}
