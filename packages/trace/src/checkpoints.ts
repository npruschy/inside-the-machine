import type { Machine, MachineState } from "@itm/emulator";
import { compressPage, decompressPage } from "./compress";

const VERSION_OVERHEAD = 640;
const CHECKPOINT_OVERHEAD = 4096;

/** One stored version of a page: `data === null` means the page was not mapped at that point. */
interface PageVersion { step: number; data: Uint8Array | null; perm: number }

export interface Checkpoint<Extra> {
  step: number;
  state: MachineState;
  /** Derived trace state at this step (frame stack, heap map...), supplied by the session. */
  extra: Extra;
  /** Pages that have a version stored at this checkpoint. */
  pages: number[];
  extraBytes: number;
}

/**
 * Copy-on-write checkpoints. Checkpoint 0 (step 0) stores every page; each later checkpoint stores only the
 * pages modified since the previous one, compressed. Restoring checkpoint `c` sets every page that has ever
 * been stored to its latest version at or before `c` (unmapping pages that did not exist yet).
 */
export class CheckpointStore<Extra> {
  readonly checkpoints: Checkpoint<Extra>[] = [];
  private readonly history = new Map<number, PageVersion[]>();
  private compressedBytes = 0;
  private versionCount = 0;
  private extraBytes = 0;

  /**
   * Estimated real memory: compressed bytes plus the JavaScript cost of each stored version (the version
   * object and its typed-array header) and of each checkpoint (registers, frame stack copy). The constants
   * were calibrated against measured heap growth in tests/integration/trace-budget.test.ts.
   */
  get bytes(): number {
    return this.compressedBytes + this.versionCount * VERSION_OVERHEAD + this.checkpoints.length * CHECKPOINT_OVERHEAD + this.extraBytes;
  }

  /** Stores a checkpoint at the machine's current step with the pages in `dirty`. */
  add(m: Machine, dirty: number[], extra: Extra, extraBytes = 0): Checkpoint<Extra> {
    const step = m.cpu.steps;
    const last = this.checkpoints[this.checkpoints.length - 1];
    if (last && step <= last.step) throw new Error(`checkpoint at step ${step} is not after the last one (${last.step})`);
    const pages: number[] = [];
    for (const p of new Set(dirty)) {
      const view = m.mem.pageView(p);
      const v: PageVersion = { step, data: view ? compressPage(view) : null, perm: view ? m.mem.pagePermission(p) : 0 };
      const versions = this.history.get(p);
      const prev = versions?.[versions.length - 1];
      if (prev && prev.perm === v.perm && sameBytes(prev.data, v.data)) continue; // unchanged: no new version
      if (versions) versions.push(v); else this.history.set(p, [v]);
      this.compressedBytes += v.data?.length ?? 0;
      this.versionCount++;
      pages.push(p);
    }
    const cp: Checkpoint<Extra> = { step, state: m.captureState(), extra, pages, extraBytes };
    this.extraBytes += extraBytes;
    this.checkpoints.push(cp);
    return cp;
  }

  /** The last checkpoint at or before `step`. */
  nearest(step: number): Checkpoint<Extra> {
    let lo = 0, hi = this.checkpoints.length - 1;
    if (hi < 0 || this.checkpoints[0]!.step > step) throw new Error(`no checkpoint at or before step ${step}`);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.checkpoints[mid]!.step <= step) lo = mid; else hi = mid - 1;
    }
    return this.checkpoints[lo]!;
  }

  /** Puts the machine exactly in the state of `cp`. `touched` are pages modified since the last restore/checkpoint. */
  restore(m: Machine, cp: Checkpoint<Extra>, touched: number[]): void {
    const pages = new Set<number>([...this.history.keys(), ...touched]);
    for (const p of pages) {
      const v = this.versionAt(p, cp.step);
      if (!v || v.data === null) {
        if (m.mem.pageView(p)) m.mem.writePage(p, null, 0);
      } else {
        m.mem.writePage(p, decompressPage(v.data), v.perm);
      }
    }
    m.restoreState(cp.state);
    m.mem.takeDirty();
  }

  private versionAt(p: number, step: number): PageVersion | undefined {
    const versions = this.history.get(p);
    if (!versions) return undefined;
    let lo = 0, hi = versions.length - 1, found: PageVersion | undefined;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (versions[mid]!.step <= step) { found = versions[mid]; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  }

  /**
   * Removes checkpoints until the store fits in `budget` bytes. Checkpoints are kept densest near the
   * anchors (the cursor and the end of the recording) and sparser further away. The first checkpoint is
   * never removed. Page versions of a removed checkpoint move to the next one when that one lacks them.
   */
  thin(budget: number, anchors: number[]): number {
    let removed = 0;
    while (this.bytes > budget && this.checkpoints.length > 2) {
      let victim = -1, best = Infinity;
      for (let i = 1; i < this.checkpoints.length - 1; i++) {
        const s = this.checkpoints[i]!.step;
        const gap = this.checkpoints[i + 1]!.step - this.checkpoints[i - 1]!.step;
        const dist = Math.min(...anchors.map((a) => Math.abs(a - s))) + 1;
        const score = gap / dist; // small gap far from any anchor => cheapest to drop
        if (score < best) { best = score; victim = i; }
      }
      if (victim < 0) break;
      this.remove(victim);
      removed++;
    }
    return removed;
  }

  private remove(index: number): void {
    const cp = this.checkpoints[index]!;
    const next = this.checkpoints[index + 1]!;
    const nextPages = new Set(next.pages);
    for (const p of cp.pages) {
      const versions = this.history.get(p)!;
      const i = versions.findIndex((v) => v.step === cp.step);
      const v = versions[i]!;
      if (nextPages.has(p)) {
        versions.splice(i, 1);
        this.compressedBytes -= v.data?.length ?? 0;
        this.versionCount--;
      } else {
        v.step = next.step; // still needed to reconstruct `next`
        next.pages.push(p);
      }
    }
    this.extraBytes -= cp.extraBytes;
    this.checkpoints.splice(index, 1);
  }
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
