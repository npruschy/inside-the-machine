/** One block handed out by the allocator, from the call that created it until the call that freed it. */
export interface HeapBlock {
  id: number;
  address: number;
  size: number;
  allocFn: "malloc" | "calloc" | "realloc";
  /** Step at which the allocating call returned. */
  allocStep: number;
  freeStep: number | null;
  freeFn: "free" | "realloc" | null;
}

export interface HeapOp {
  fn: "malloc" | "calloc" | "realloc" | "free";
  callStep: number;
  returnStep: number;
  args: number[];
  result: number | null;
}

export type WarningKind = "use-after-free" | "heap-out-of-bounds" | "double-free" | "invalid-free" | "below-sp" | "stack-out-of-bounds";

/** A heuristic finding: execution continues; `evidence` says what the guess is based on. */
export interface MemoryWarning {
  kind: WarningKind;
  step: number;
  pc: number;
  address: number;
  size: number;
  message: string;
  evidence: string;
  /** How many times the same kind of problem happened at the same pc (only the first is stored). */
  count: number;
}

const enum Shadow { None = 0, Live = 1, Freed = 2 }

const hex = (v: number) => `0x${(v >>> 0).toString(16)}`;

/** Live/freed state of every heap byte, maintained from allocator calls; drives the mini-ASan checks. */
export class HeapTracker {
  readonly blocks: HeapBlock[] = [];
  readonly ops: HeapOp[] = [];
  private readonly live = new Map<number, HeapBlock>();
  private readonly shadow: Uint8Array;

  constructor(readonly heapStart: number, heapLimit: number) {
    this.shadow = new Uint8Array(Math.max(0, heapLimit - heapStart));
  }

  get bytes(): number {
    return this.shadow.byteLength + this.blocks.length * 64 + this.ops.length * 64;
  }

  private mark(addr: number, size: number, v: Shadow): void {
    const a = addr - this.heapStart;
    if (a < 0 || a + size > this.shadow.length) return;
    this.shadow.fill(v, a, a + size);
  }

  /** Applies a completed allocator call to the block map. */
  complete(op: HeapOp): void {
    this.ops.push(op);
    const step = op.returnStep;
    if (op.fn === "malloc" || op.fn === "calloc") {
      const size = op.fn === "calloc" ? op.args[0]! * op.args[1]! : op.args[0]!;
      if (op.result) this.alloc(op.result, size, op.fn, step);
      return;
    }
    if (op.fn === "free") { if (op.args[0]) this.release(op.args[0], step, "free"); return; }
    // realloc(p, n)
    const [p, n] = [op.args[0]!, op.args[1]!];
    if (!p) { if (op.result) this.alloc(op.result, n, "realloc", step); return; }
    if (!op.result) return; // failed: the old block is untouched
    this.release(p, step, "realloc");
    this.alloc(op.result, n, "realloc", step);
  }

  private alloc(address: number, size: number, fn: HeapBlock["allocFn"], step: number): void {
    const b: HeapBlock = { id: this.blocks.length, address, size, allocFn: fn, allocStep: step, freeStep: null, freeFn: null };
    this.blocks.push(b);
    this.live.set(address, b);
    this.mark(address, size, Shadow.Live);
  }

  private release(p: number, step: number, fn: "free" | "realloc"): void {
    const b = this.live.get(p);
    if (!b) return;
    b.freeStep = step;
    b.freeFn = fn;
    this.live.delete(p);
    this.mark(b.address, b.size, Shadow.Freed);
  }

  private latestFreed(matches: (block: HeapBlock) => boolean): HeapBlock | undefined {
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const block = this.blocks[i]!;
      if (block.freeStep !== null && matches(block)) return block;
    }
    return undefined;
  }

  /** Called when free/realloc is entered: is `p` a pointer the allocator handed out and that is still live? */
  checkFree(p: number, callStep: number, pc: number): MemoryWarning | null {
    if (p === 0 || this.live.has(p)) return null;
    const old = this.latestFreed((x) => x.address === p);
    if (old) {
      return { kind: "double-free", step: callStep, pc, address: p, size: 0, count: 1,
        message: `Possible double free: block ${hex(p)} was already freed at step ${old.freeStep}.`,
        evidence: `${old.allocFn} returned it at step ${old.allocStep} and ${old.freeFn} freed it at step ${old.freeStep}.` };
    }
    return { kind: "invalid-free", step: callStep, pc, address: p, size: 0, count: 1,
      message: `Possible invalid free: ${hex(p)} is not the address of any block returned by malloc/calloc/realloc.`,
      evidence: "No call to the allocator returned that address." };
  }

  /** Checks one data access by user code (not by the allocator itself). */
  check(step: number, pc: number, addr: number, size: number, brk: number): MemoryWarning | null {
    if (addr < this.heapStart || addr >= brk) return null;
    let freed = false, outside = false;
    for (let i = 0; i < size; i++) {
      const s = this.shadow[addr + i - this.heapStart];
      if (s === Shadow.Freed) freed = true;
      else if (s === Shadow.None) outside = true;
    }
    if (freed) {
      const b = this.latestFreed((x) => addr >= x.address && addr < x.address + x.size);
      return { kind: "use-after-free", step, pc, address: addr, size, count: 1,
        message: `Possible use after free: access to ${hex(addr)}, inside a block that was already freed.`,
        evidence: b ? `Block ${hex(b.address)} of ${b.size} bytes, freed at step ${b.freeStep}.` : "The memory belonged to a freed block." };
    }
    if (outside) {
      let near: HeapBlock | undefined;
      for (const block of this.live.values()) if (block.address <= addr && (!near || near.address < block.address)) near = block;
      return { kind: "heap-out-of-bounds", step, pc, address: addr, size, count: 1,
        message: `Possible access outside a heap block at ${hex(addr)}.`,
        evidence: near ? `The nearest live block below starts at ${hex(near.address)} and is ${near.size} bytes long (it ends at ${hex(near.address + near.size)}).` : "There is no live block below that address." };
    }
    return null;
  }

  /** Blocks allocated (allocating call returned) before `step` and not freed before it. */
  liveAt(step: number): HeapBlock[] {
    return this.blocks.filter((b) => b.allocStep < step && (b.freeStep === null || b.freeStep >= step));
  }

  freedAt(step: number): HeapBlock[] {
    return this.blocks.filter((b) => b.freeStep !== null && b.freeStep < step);
  }
}
