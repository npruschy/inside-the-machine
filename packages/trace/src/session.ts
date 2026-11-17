import { decodeUtf8 } from "@itm/binary";
import { Machine, Trap, type MachineConfig, type StopReason } from "@itm/emulator";
import { CheckpointStore } from "./checkpoints";
import { FlowIndex } from "./flow";
import { applyFrameEvent, type Frame, type FrameEvent } from "./frames";
import { stateHash } from "./hash";
import { HeapTracker, type HeapBlock, type HeapOp, type MemoryWarning } from "./heap";
import { controlKind, syscallRecord, type LineLookup, type StepFacts } from "./record";
import type { StepRecord, SyscallRecord, TrapRecord } from "./schema";
import { RecordWindow } from "./window";

export interface TraceConfig {
  /** Steps between checkpoints. */
  checkpointInterval: number;
  /** The detailed window covers ±radius steps around the requested ones. */
  windowRadius: number;
  /** Estimated memory budget for the machine and trace. History is thinned first; recording stops if it still will not fit. */
  memoryBudgetBytes: number;
  machine?: MachineConfig;
}

export const DEFAULT_TRACE_CONFIG: TraceConfig = { checkpointInterval: 100_000, windowRadius: 50_000, memoryBudgetBytes: 256 * 1024 * 1024 };

/** Information the session can use but does not own (it comes from DWARF, assembled by the host). */
export interface TraceHost {
  lineAt?: LineLookup;
  /** Start address of the function containing `pc`, if the debug information knows it. */
  functionStartAt?: (pc: number) => number | null;
  /** Extra heuristic for data accesses, e.g. DWARF-based array bounds. Return null when nothing is wrong. */
  /** `baseReg` is the register the address was computed from (x2/sp or x8/s0 for direct frame-slot accesses). */
  checkAccess?: (a: { step: number; pc: number; addr: number; size: number; write: boolean; baseReg: number; regs: Int32Array }) => Omit<MemoryWarning, "count"> | null;
}

export interface OutputEvent { step: number; fd: number; bytes: Uint8Array }
export interface SyscallEvent { step: number; pc: number; syscall: SyscallRecord }
export interface TrapEvent { step: number; pc: number; trap: TrapRecord }

export interface StateView {
  step: number;
  pc: number;
  regs: Uint32Array;
  stop: StopReason;
  exitCode: number | null;
  trap: TrapRecord | null;
  brk: number;
}

export interface MemoryUsage {
  checkpoints: number;
  flowIndex: number;
  events: number;
  window: number;
  heap: number;
  machineMemory: number;
  total: number;
}

interface CpExtra { frames: Frame[] }
interface PendingHeap { fn: HeapOp["fn"]; callStep: number; callPc: number; args: number[]; returnAddress: number; sp: number }

const ALLOCATORS = ["malloc", "calloc", "realloc", "free"] as const;
const ECALL = 0x00000073;
const SYS_READ = 63;
const MAX_OUTPUT = 1024 * 1024;
const MAX_FRAMES = 4096;
const HEADROOM = 3 * 1024 * 1024;

function syscallBytes(s: SyscallRecord): number {
  return 320 + ((s.io?.bytes.length ?? 0) + 2 * (s.memWrite?.newBytes.length ?? 0)) * 8;
}

export const trapRecord = (t: Trap): TrapRecord => ({ kind: t.kind, address: t.tval >>> 0, explanation: t.explanation });

/**
 * A recorded execution. The live run extends the recording ("frontier"); any recorded step can then be
 * revisited exactly, forwards or backwards, because the emulator is deterministic: state = checkpoint +
 * re-execution, with stdin bytes replayed from the input log.
 */
export class TraceSession {
  readonly machine: Machine;
  readonly config: TraceConfig;
  readonly flow: FlowIndex;
  readonly frameEvents: FrameEvent[] = [];
  readonly syscalls: SyscallEvent[] = [];
  readonly outputs: OutputEvent[] = [];
  readonly traps: TrapEvent[] = [];
  readonly heap: HeapTracker;
  readonly warnings: MemoryWarning[] = [];
  private readonly cps = new CheckpointStore<CpExtra>();
  private eventBytes = 0;
  private outputBytes = 0;
  private outputCut: number | null = null;
  private terminalTrap: Trap | null = null;
  private readonly reads = new Map<number, number>();
  private window: RecordWindow | null = null;
  private recorded = 0;
  private frontierWaiting = false;
  private stack: Frame[];
  private pendingHeap: PendingHeap | null = null;
  private readonly allocators = new Map<number, HeapOp["fn"]>();
  private readonly names = new Map<number, string>();
  private readonly warningKeys = new Map<string, MemoryWarning>();
  private readonly ecall: NonNullable<Machine["cpu"]["ecallHandler"]>;

  constructor(elf: Uint8Array, readonly host: TraceHost = {}, config: Partial<TraceConfig> = {}) {
    this.config = { ...DEFAULT_TRACE_CONFIG, ...config };
    if (!Number.isSafeInteger(this.config.checkpointInterval) || this.config.checkpointInterval < 1 ||
        !Number.isSafeInteger(this.config.windowRadius) || this.config.windowRadius < 1 || this.config.windowRadius > 50_000 ||
        !Number.isSafeInteger(this.config.memoryBudgetBytes) || this.config.memoryBudgetBytes < 1) {
      throw new RangeError("Invalid trace limits.");
    }
    const m = Machine.load(elf, this.config.machine);
    this.machine = m;
    this.flow = new FlowIndex(m.cpu.pc);
    this.heap = new HeapTracker(m.layout!.heapStart, m.layout!.heapLimit);
    for (const [name, addr] of m.elf.symbols) {
      if (name.startsWith(".L") || name.startsWith("$")) continue; // assembler-local labels, not functions
      if (!this.names.has(addr) || (this.names.get(addr)!.startsWith("_") && !name.startsWith("_"))) this.names.set(addr, name);
      if ((ALLOCATORS as readonly string[]).includes(name)) this.allocators.set(addr, name as HeapOp["fn"]);
    }
    this.stack = [this.rootFrame()];
    this.ecall = m.cpu.ecallHandler!;
    m.onOutput = null;
    this.cps.add(m, m.mem.takeDirty(), { frames: this.stack.map((f) => ({ ...f })) });
    // On a constrained host preserve room for both replay and additional history.
    const base = this.memoryUsage();
    const available = this.config.memoryBudgetBytes - HEADROOM - (base.total - base.window);
    if (available < 1536) throw new RangeError("Trace budget is smaller than its initial state.");
    this.config.windowRadius = Math.min(this.config.windowRadius, Math.floor(available / 1536));
  }

  /** Number of steps recorded so far: states 0..frontier can be visited. */
  get frontier(): number {
    return this.recorded;
  }

  get finished(): boolean {
    return this.frontierStop !== "running" && this.frontierStop !== "waiting-input";
  }

  /** Stop reason at the frontier. */
  frontierStop: StopReason = "running";

  get checkpointCount(): number {
    return this.cps.checkpoints.length;
  }

  /** Steps that currently have a checkpoint (the timeline marks them: going there is a restore, not a replay). */
  get checkpointSteps(): number[] {
    return this.cps.checkpoints.map((c) => c.step);
  }

  // ---- live recording -------------------------------------------------------------------------

  /** Extends the recording by at most `maxSteps` instructions; returns the stop reason at the new frontier. */
  extend(maxSteps = Number.MAX_SAFE_INTEGER): StopReason {
    const m = this.machine, cpu = m.cpu;
    this.seek(this.recorded);
    if (this.finished) return this.frontierStop;
    if (this.frontierStop === "running" && cpu.stop === "waiting-input") cpu.resume();
    this.window = null; // rebuild on demand; do not retain an additional replay window while recording
    this.installRecordingHooks();
    try {
      let remaining = maxSteps;
      while (remaining > 0 && cpu.stop === "running") {
        const interval = this.config.checkpointInterval;
        const nextCp = (Math.floor(cpu.steps / interval) + 1) * interval;
        const before = cpu.steps;
        if (this.overBudget()) { this.stopForBudget(); break; }
        m.run(Math.min(remaining, nextCp - cpu.steps, 4096));
        remaining -= cpu.steps - before;
        this.recorded = cpu.steps;
        if (cpu.steps === nextCp && cpu.stop === "running") this.checkpoint();
        if (cpu.steps === before) break;
      }
    } finally {
      this.removeHooks();
    }
    this.recorded = cpu.steps;
    this.frontierStop = cpu.stop;
    this.frontierWaiting = cpu.stop === "waiting-input";
    if ((cpu.stop === "trapped" || cpu.stop === "step-limit") && cpu.trap && !this.traps.some((t) => t.step === cpu.steps - 1)) {
      this.traps.push({ step: Math.max(0, cpu.steps - 1), pc: cpu.pc, trap: trapRecord(cpu.trap) });
    }
    return cpu.stop;
  }

  /** Supplies stdin bytes (interactive input); they are logged with the step at which they are consumed. */
  feedInput(bytes: Uint8Array | number[]): void {
    this.returnToWait();
    this.machine.feedInput(bytes);
    if (this.frontierStop === "waiting-input") this.frontierStop = "running";
    this.frontierWaiting = false;
  }

  closeInput(): void {
    this.returnToWait();
    this.machine.closeInput();
    if (this.frontierStop === "waiting-input") this.frontierStop = "running";
    this.frontierWaiting = false;
  }

  /**
   * The program is waiting for input at the frontier but the student has moved elsewhere on the timeline: put the
   * machine back at the wait first, so that the input is consumed by the pending read and not by a replay.
   */
  private returnToWait(): void {
    if (this.frontierWaiting && this.machine.cpu.steps !== this.recorded) this.seek(this.recorded);
  }

  private installRecordingHooks(): void {
    const m = this.machine, cpu = m.cpu;
    m.recordInput = true;
    m.replayRead = null;
    m.onOutput = (fd, bytes) => {
      const keep = Math.max(0, MAX_OUTPUT - this.outputBytes);
      if (bytes.length > keep) this.outputCut ??= cpu.steps - 1;
      if (keep && bytes.length) {
        const part = bytes.slice(0, keep);
        this.outputBytes += part.length;
        this.outputs.push({ step: cpu.steps - 1, fd, bytes: part });
        this.eventBytes += part.length + 96;
      }
    };
    cpu.ecallHandler = (c) => {
      m.lastSyscall = null;
      try {
        this.ecall(c);
      } finally {
        const info = m.lastSyscall as import("@itm/emulator").SyscallInfo | null;
        if (c.stop !== "waiting-input" && info) {
          const syscall = syscallRecord(info);
          const step = c.steps - 1;
          this.eventBytes += syscallBytes(syscall);
          if (syscall.number === SYS_READ && syscall.result !== null) {
            this.reads.set(step, syscall.result);
            this.eventBytes += 64;
          }
          this.syscalls.push({ step, pc: c.pc, syscall });
          if (c.stop === "running" && this.overBudget()) this.stopForBudget();
        }
      }
    };
    cpu.onJump = (pc, next, word) => this.onJump(pc, next, word);
    cpu.onAccess = (pc, addr, size, write, baseReg) => this.onAccess(pc, addr, size, write, baseReg);
  }

  private removeHooks(): void {
    const m = this.machine, cpu = m.cpu;
    m.recordInput = false;
    m.replayRead = (step) => this.reads.get(step);
    m.onOutput = null;
    cpu.ecallHandler = this.ecall;
    cpu.onJump = null;
    cpu.onAccess = null;
  }

  private overBudget(): boolean {
    const usage = this.memoryUsage();
    if (usage.total + HEADROOM < this.config.memoryBudgetBytes) return false;
    this.cps.thin(Math.max(0, this.config.memoryBudgetBytes - (usage.total - usage.checkpoints) - HEADROOM - (1 << 20)), [this.recorded, this.machine.cpu.steps]);
    return this.memoryUsage().total + HEADROOM >= this.config.memoryBudgetBytes;
  }

  private stopForBudget(): void {
    const cpu = this.machine.cpu;
    this.terminalTrap = new Trap("trace-limit", -1, 0, "The recording reached its memory limit. You can still explore the steps already recorded.");
    cpu.trap = this.terminalTrap;
    cpu.stop = "trapped";
  }

  private onJump(pc: number, next: number, word: number): void {
    const cpu = this.machine.cpu;
    const step = cpu.steps - 1;
    this.flow.add(step, next);
    const kind = controlKind(word, false);
    if (kind === "call") {
      const frame: Frame = {
        function: this.names.get(next) ?? `fn_${next.toString(16)}`, entry: next, callStep: step, callPc: pc,
        returnAddress: (pc + 4) >>> 0, spAtCall: cpu.regs[2]! >>> 0, verified: this.host.functionStartAt?.(next) === next,
      };
      this.frameEvents.push({ kind: "call", step, frame });
      this.stack.push(frame);
      if (this.stack.length >= MAX_FRAMES) this.stopForBudget();
      const fn = this.allocators.get(next);
      if (fn && !this.pendingHeap) {
        this.pendingHeap = { fn, callStep: step, callPc: pc, args: [cpu.regs[10]! >>> 0, cpu.regs[11]! >>> 0], returnAddress: frame.returnAddress, sp: frame.spAtCall };
        // Check the pointer before the allocator runs: a bad free may crash inside it.
        if (fn === "free" || fn === "realloc") {
          const w = this.heap.checkFree(cpu.regs[10]! >>> 0, step, pc);
          if (w) this.addWarning(w);
        }
      }
    } else if (kind === "return") {
      const e: FrameEvent = { kind: "return", step, pc, target: next };
      this.frameEvents.push(e);
      applyFrameEvent(this.stack, e);
    }
    const ph = this.pendingHeap;
    if (ph && next === ph.returnAddress && cpu.regs[2]! >>> 0 === ph.sp) {
      this.pendingHeap = null;
      const op: HeapOp = { fn: ph.fn, callStep: ph.callStep, returnStep: step, args: ph.args, result: ph.fn === "free" ? null : cpu.regs[10]! >>> 0 };
      this.heap.complete(op);
    }
  }

  private onAccess(pc: number, addr: number, size: number, write: boolean, baseReg: number): void {
    if (this.pendingHeap) return; // the allocator legitimately touches free memory and headers
    const m = this.machine;
    const step = m.cpu.steps - 1;
    let w: Omit<MemoryWarning, "count"> | null = this.heap.check(step, pc, addr, size, m.currentBreak);
    const sp = m.cpu.regs[2]! >>> 0;
    if (!w && !write && addr >= m.layout!.stackBottom && addr < sp) {
      w = { kind: "below-sp", step, pc, address: addr, size,
        message: `Possible read of already-released stack: ${hex(addr)} is below sp (${hex(sp)}).`,
        evidence: "Memory below sp belongs to frames of functions that have already returned; its content is not guaranteed." };
    }
    if (!w && this.host.checkAccess) w = this.host.checkAccess({ step, pc, addr, size, write, baseReg, regs: m.cpu.regs });
    if (w) this.addWarning({ ...w, count: 1 });
  }

  private addWarning(w: MemoryWarning): void {
    const key = `${w.kind}@${w.pc}`;
    const prev = this.warningKeys.get(key);
    if (prev) { prev.count++; return; }
    this.warningKeys.set(key, w);
    this.warnings.push(w);
  }

  private checkpoint(): void {
    const m = this.machine;
    const others = this.memoryUsage().total - this.cps.bytes;
    // Reserve a full replay window and a conservative upper bound for the new checkpoint.
    const allowance = this.config.memoryBudgetBytes - others - HEADROOM;
    const incoming = m.mem.dirtyPagesCount * 5000 + 4096 + this.stack.length * 128;
    this.cps.thin(Math.max(0, allowance - incoming), [this.recorded, m.cpu.steps]);
    if (this.cps.bytes + incoming <= allowance) {
      this.cps.add(m, m.mem.takeDirty(), { frames: this.stack.map((f) => ({ ...f })) }, this.stack.length * 128);
    }
  }

  private rootFrame(): Frame {
    const pc = this.machine.cpu.pc;
    return { function: this.names.get(pc) ?? "_start", entry: pc, callStep: -1, callPc: 0, returnAddress: 0, spAtCall: this.machine.cpu.regs[2]! >>> 0, verified: false };
  }

  // ---- positioning -------------------------------------------------------------------------------

  /** Puts the machine in the exact state reached after `step` instructions (0 <= step <= frontier). */
  seek(step: number): void {
    const m = this.machine, cpu = m.cpu;
    if (!Number.isInteger(step) || step < 0 || step > this.recorded) throw new RangeError(`step ${step} is outside the recording [0, ${this.recorded}]`);
    if (step === cpu.steps && !(step === this.recorded && this.frontierWaiting && cpu.stop !== "waiting-input")) return;
    // Leaving the frontier: store a checkpoint so that the pages modified since the last one are kept.
    const last = this.cps.checkpoints[this.cps.checkpoints.length - 1]!;
    if (cpu.steps === this.recorded && last.step < cpu.steps && step < cpu.steps) this.checkpoint();
    const cp = this.cps.nearest(step);
    if (!(step >= cpu.steps && cp.step <= cpu.steps)) this.cps.restore(m, cp, m.mem.takeDirty());
    this.replayTo(step);
  }

  private replayTo(step: number): void {
    const m = this.machine, cpu = m.cpu;
    this.removeHooks();
    if (step > cpu.steps) {
      // A checkpoint taken while the program waited for input: the input has arrived since, so the read can proceed.
      if (cpu.stop === "waiting-input") cpu.resume();
      m.run(step - cpu.steps);
    }
    if (cpu.steps !== step) throw new Error(`replay stopped at step ${cpu.steps} instead of ${step} (${cpu.stop})`);
    if (step === this.recorded) {
      if (this.frontierWaiting) cpu.waitForInput();
      if (this.terminalTrap) { cpu.trap = this.terminalTrap; cpu.stop = "trapped"; }
    }
  }

  /**
   * Moves backwards by undoing the recorded deltas of the detailed window (registers, memory, syscalls).
   * Returns false, without changing anything, when the window does not cover the range or contains a step
   * that cannot be undone exactly (a brk that shrank the heap). Must give the same state as `seek`.
   */
  seekByUndo(step: number): boolean {
    const m = this.machine, cpu = m.cpu, w = this.window;
    const cur = cpu.steps;
    if (!w || step > cur || step < w.start || cur > w.end) return false;
    if (step === cur) return true;
    for (let s = cur - 1; s >= step; s--) {
      const b = w.syscallAt(s)?.brk;
      if (b && b.after < b.before) return false;
    }
    for (let s = cur - 1; s >= step; s--) this.undoOne(w, s);
    // Keep dirty pages marked so the next restore can unmap pages absent from a checkpoint.
    return true;
  }

  private undoOne(w: RecordWindow, s: number): void {
    const m = this.machine, cpu = m.cpu, f = w.facts(s), sys = w.syscallAt(s);
    if (!f.trap) {
      if (f.rd !== 0 && (f.word === ECALL ? sys?.result !== null : WRITES.has(f.word & 0x7f))) cpu.regs[f.rd] = f.rdOld | 0;
      if (f.memWriteAddr !== -1) {
        const old = new Uint8Array(f.memWriteSize);
        for (let i = 0; i < f.memWriteSize; i++) old[i] = (f.memWriteOld >>> (8 * i)) & 0xff;
        m.mem.poke(f.memWriteAddr, old);
      }
    }
    if (sys?.memWrite) m.mem.poke(sys.memWrite.addr, Uint8Array.from(sys.memWrite.oldBytes));
    const st = m.captureState();
    if (sys?.io?.direction === "in") st.inputPos -= sys.io.bytes.length;
    if (sys?.brk) {
      for (let a = sys.brk.mappedBefore; a < sys.brk.mappedAfter; a += 4096) m.mem.writePage(a >>> 12, null, 0);
      st.brk = sys.brk.before;
      st.mappedHeapEnd = sys.brk.mappedBefore;
    }
    st.pc = f.pc;
    st.steps = s;
    st.stop = "running";
    st.trap = null;
    st.exitCode = null;
    m.restoreState(st);
  }

  // ---- detailed records ------------------------------------------------------------------------------

  /** Full StepRecords for [from, to); regenerates the detailed window by re-execution when needed. */
  getRecords(from: number, to: number): StepRecord[] {
    if (from < 0 || to > this.recorded || from > to) throw new RangeError(`[${from}, ${to}) is outside the recording [0, ${this.recorded}]`);
    if (to - from > 2 * this.config.windowRadius) throw new RangeError(`at most ${2 * this.config.windowRadius} records per request`);
    if (!this.window || from < this.window.start || to > this.window.end) this.window = this.buildWindow(from, to);
    const out: StepRecord[] = [];
    for (let s = from; s < to; s++) out.push(this.window.record(s, this.host.lineAt ?? null));
    return out;
  }

  /** Builds the window around [from, to) by replaying from the nearest checkpoint with full tracing. */
  buildWindow(from: number, to: number, startOverride?: number): RecordWindow {
    const r = this.config.windowRadius;
    const start = startOverride ?? Math.max(0, Math.min(from, to - 2 * r, from - Math.floor((2 * r - (to - from)) / 2)));
    const end = Math.min(this.recorded, Math.max(to, start + 2 * r));
    this.window = null;
    this.seek(start);
    const m = this.machine, cpu = m.cpu;
    const w = new RecordWindow(start, end - start);
    cpu.tracing = true;
    try {
      for (let s = start; s < end; s++) {
        const a0 = cpu.regs[10]! >>> 0;
        m.step();
        if (cpu.steps !== s + 1) break;
        const info = cpu.info;
        const facts: StepFacts = { ...info, trap: info.trap ? trapRecord(info.trap) : null };
        if ((info.word | 0) === ECALL) { facts.rd = 10; facts.rdOld = a0; facts.rdNew = cpu.regs[10]! >>> 0; }
        // Keep references to the compact record's immutable I/O payload rather than copying them again.
        const sys = m.lastSyscall;
        const logged = sys && this.syscallAt(s);
        if (sys && logged) { sys.io = logged.io; sys.memWrite = logged.memWrite ?? undefined; }
        w.push(facts, sys);
      }
    } finally {
      cpu.tracing = false;
    }
    this.window = w;
    return w;
  }

  // ---- queries ----------------------------------------------------------------------------------------

  stateAt(step: number): StateView {
    this.seek(step);
    const c = this.machine.cpu;
    return { step, pc: c.pc, regs: new Uint32Array(c.regs), stop: c.stop, exitCode: c.exitCode, trap: c.trap ? trapRecord(c.trap) : null, brk: this.machine.currentBreak };
  }

  readMemory(step: number, addr: number, length: number): Uint8Array {
    this.seek(step);
    return this.machine.mem.peek(addr, length);
  }

  hashAt(step: number): number {
    this.seek(step);
    return stateHash(this.machine);
  }

  pcAt(step: number): number {
    return this.flow.pcAt(step);
  }

  /** The call stack before executing `step` (outermost first). */
  framesAt(step: number): Frame[] {
    const cp = this.cps.nearest(step);
    const stack = cp.extra.frames.map((f) => ({ ...f }));
    let i = lowerBound(this.frameEvents, cp.step);
    for (; i < this.frameEvents.length && this.frameEvents[i]!.step < step; i++) applyFrameEvent(stack, this.frameEvents[i]!);
    return stack;
  }

  liveBlocksAt(step: number): HeapBlock[] {
    return this.heap.liveAt(step);
  }

  freedBlocksAt(step: number): HeapBlock[] {
    return this.heap.freedAt(step);
  }

  private syscallAt(step: number): SyscallRecord | undefined {
    let lo = 0, hi = this.syscalls.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.syscalls[mid]!.step < step) lo = mid + 1;
      else hi = mid;
    }
    const entry = this.syscalls[lo];
    return entry?.step === step ? entry.syscall : undefined;
  }

  /** What the program has written to `fd` before `step`. */
  outputAt(step: number, fd = 1): string {
    const parts = this.outputs.filter((o) => o.fd === fd && o.step < step).map((o) => o.bytes);
    const all = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of parts) { all.set(b, at); at += b.length; }
    return decodeUtf8(all) + (fd === 1 && this.outputCut !== null && this.outputCut < step ? "\n[Console output limited to 1 MiB.]\n" : "");
  }

  warningsBefore(step: number): MemoryWarning[] {
    return this.warnings.filter((w) => w.step < step);
  }

  /** First recorded step >= from whose pc is one of `pcs` (e.g. the addresses of a source line), or -1. */
  findNextPc(from: number, pcs: ReadonlySet<number>): number {
    return this.flow.findPc(from, this.recorded, pcs);
  }

  /** Last recorded step < before whose pc is one of `pcs`, or -1 (stepping backwards to a line). */
  findPrevPc(before: number, pcs: ReadonlySet<number>): number {
    let found = -1, from = 0;
    for (;;) {
      const s = this.flow.findPc(from, before, pcs);
      if (s < 0) return found;
      found = s;
      from = s + 1;
    }
  }

  /** First step >= from (scanning at most `limit` records) whose record satisfies `pred`, or -1. */
  findNext(from: number, pred: (r: StepRecord) => boolean, limit = 1_000_000): number {
    const chunk = Math.min(2 * this.config.windowRadius, 10_000);
    for (let s = from; s < Math.min(this.recorded, from + limit); s += chunk) {
      const recs = this.getRecords(s, Math.min(this.recorded, s + chunk, from + limit));
      const hit = recs.find(pred);
      if (hit) return hit.step;
    }
    return -1;
  }

  /** Extends the live run until a pc in `pcs` executes (or the program stops); returns that step or -1. */
  runUntilPc(pcs: ReadonlySet<number>, chunk = 1_000_000): number {
    for (;;) {
      const before = this.recorded;
      const hit = this.flow.findPc(before, this.recorded, pcs);
      if (hit >= 0) return hit;
      const stop = this.extend(chunk);
      const found = this.flow.findPc(before, this.recorded, pcs);
      if (found >= 0) return found;
      if (stop !== "running" || this.recorded === before) return -1;
    }
  }

  memoryUsage(): MemoryUsage {
    const events = this.eventBytes + this.frameEvents.length * 256 + this.traps.length * 256 +
      this.warnings.length * 1024 + this.machine.inputMemoryEstimate + this.stack.length * 128;
    const u = {
      checkpoints: this.cps.bytes, flowIndex: this.flow.bytes, events, window: this.config.windowRadius * 2 * (64 + 320),
      heap: this.heap.bytes, machineMemory: this.machine.mem.estimatedBytes, total: 0,
    };
    u.total = u.checkpoints + u.flowIndex + u.events + u.window + u.heap + u.machineMemory;
    return u;
  }
}

const WRITES = new Set([0x37, 0x17, 0x6f, 0x67, 0x03, 0x13, 0x33]);
const hex = (v: number) => `0x${(v >>> 0).toString(16)}`;

function lowerBound(events: FrameEvent[], step: number): number {
  let lo = 0, hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid]!.step < step) lo = mid + 1; else hi = mid;
  }
  return lo;
}
