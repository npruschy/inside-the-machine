import type { SyscallInfo } from "@itm/emulator";
import { buildRecord, type LineLookup, type StepFacts } from "./record";
import type { StepRecord, TrapRecord } from "./schema";

const FIELDS = ["pc", "word", "nextPc", "rs1Value", "rs2Value", "rd", "rdOld", "rdNew", "memReadAddr", "memReadSize", "memReadValue",
  "memWriteAddr", "memWriteSize", "memWriteOld", "memWriteNew", "branchTaken"] as const;
type Field = (typeof FIELDS)[number];

/**
 * Detailed records for a contiguous range of steps, stored by column in typed arrays (64 bytes per step)
 * plus sparse maps for the rare syscalls and traps. Full StepRecord objects are built on demand.
 */
export class RecordWindow {
  readonly start: number;
  length = 0;
  private readonly cols: Record<Field, Int32Array>;
  private readonly syscalls = new Map<number, SyscallInfo>();
  private readonly traps = new Map<number, TrapRecord>();

  constructor(start: number, capacity: number) {
    this.start = start;
    this.cols = Object.fromEntries(FIELDS.map((f) => [f, new Int32Array(capacity)])) as Record<Field, Int32Array>;
  }

  get end(): number {
    return this.start + this.length;
  }

  get capacity(): number {
    return this.cols.pc.length;
  }

  get bytes(): number {
    return FIELDS.length * 4 * this.capacity + this.syscalls.size * 256;
  }

  push(f: StepFacts, syscall: SyscallInfo | null): void {
    const i = this.length++;
    for (const k of FIELDS) this.cols[k][i] = f[k] as number;
    if (syscall) this.syscalls.set(i, syscall);
    if (f.trap) this.traps.set(i, f.trap);
  }

  has(step: number): boolean {
    return step >= this.start && step < this.end;
  }

  facts(step: number): StepFacts {
    const i = step - this.start;
    const o = Object.fromEntries(FIELDS.map((k) => [k, k === "pc" || k === "word" || k === "nextPc" || k === "rdOld" || k === "rdNew" || k === "rs1Value" || k === "rs2Value" || k === "memReadValue" || k === "memWriteOld" || k === "memWriteNew" ? this.cols[k][i]! >>> 0 : this.cols[k][i]!])) as unknown as StepFacts;
    o.trap = this.traps.get(i) ?? null;
    return o;
  }

  syscallAt(step: number): SyscallInfo | null {
    return this.syscalls.get(step - this.start) ?? null;
  }

  record(step: number, lines: LineLookup | null): StepRecord {
    if (!this.has(step)) throw new Error(`step ${step} is outside the window [${this.start}, ${this.end})`);
    return buildRecord(step, this.facts(step), this.syscallAt(step), lines);
  }
}
