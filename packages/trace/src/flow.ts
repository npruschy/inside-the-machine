const BLOCK_SHIFT = 14;
const BLOCK_SIZE = 1 << BLOCK_SHIFT;

/** Append-only index. Fixed-size pages avoid doubling the retained memory at a capacity boundary. */
export class GrowableU32 {
  private readonly blocks: Uint32Array[] = [];
  length = 0;
  push(v: number): void {
    const index = this.length++;
    const block = index >>> BLOCK_SHIFT;
    if (!this.blocks[block]) this.blocks.push(new Uint32Array(BLOCK_SIZE));
    this.blocks[block]![index & (BLOCK_SIZE - 1)] = v;
  }
  get(i: number): number { return this.blocks[i >>> BLOCK_SHIFT]![i & (BLOCK_SIZE - 1)]!; }
  get bytes(): number { return this.blocks.length * (BLOCK_SIZE * 4 + 128); }
}

/**
 * Lightweight index of the whole execution: only the control-flow discontinuities (taken branches, jumps,
 * calls, returns) are stored, as (step, target) pairs. Between two of them the pc advances by 4 per step,
 * so the pc of any step is reconstructed exactly with one binary search.
 */
export class FlowIndex {
  private readonly steps = new GrowableU32();
  private readonly targets = new GrowableU32();

  constructor(readonly entry: number) {}

  get count(): number { return this.steps.length; }
  get bytes(): number { return this.steps.bytes + this.targets.bytes; }

  /** The instruction executed at `step` sent control to `target`. */
  add(step: number, target: number): void {
    this.steps.push(step);
    this.targets.push(target);
  }

  /** Index of the last discontinuity with step < s, or -1. */
  private lastBefore(s: number): number {
    let lo = 0, hi = this.steps.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.steps.get(mid) < s) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  /** pc of the instruction executed at `step`. */
  pcAt(step: number): number {
    const i = this.lastBefore(step);
    if (i < 0) return (this.entry + 4 * step) >>> 0;
    return (this.targets.get(i) + 4 * (step - this.steps.get(i) - 1)) >>> 0;
  }

  /**
   * First step in [from, to) whose pc is in `pcs`, or -1. Works segment by segment (a segment is the run of
   * sequential steps ending with a discontinuity), not step by step.
   */
  findPc(from: number, to: number, pcs: ReadonlySet<number>): number {
    let i = this.lastBefore(from); // discontinuities strictly before `from`
    let segStart = from;
    while (segStart < to) {
      const next = i + 1;
      const segEnd = next < this.steps.length ? Math.min(this.steps.get(next) + 1, to) : to;
      const base = this.pcAt(segStart);
      let best = -1;
      for (const pc of pcs) {
        const delta = (pc - base) | 0;
        if (delta >= 0 && delta % 4 === 0) {
          const s = segStart + delta / 4;
          if (s < segEnd && (best < 0 || s < best)) best = s;
        }
      }
      if (best >= 0) return best;
      segStart = segEnd;
      i = next;
    }
    return -1;
  }

  /**
   * The runs of sequential steps covering [from, to): each yields its first step, its end (exclusive) and the
   * pc of its first step. Consumers walk pcs with `pc + 4 * (step - start)`.
   */
  *segments(from: number, to: number): Generator<[number, number, number]> {
    let i = this.lastBefore(from);
    let start = from;
    while (start < to) {
      const next = i + 1;
      const end = next < this.steps.length ? Math.min(this.steps.get(next) + 1, to) : to;
      yield [start, end, this.pcAt(start)];
      start = end;
      i = next;
    }
  }
}
