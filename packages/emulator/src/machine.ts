import { Cpu, type StopReason } from "./cpu";
import { PRIV_M } from "./csr";
import { LoadedElf, parseElf } from "./elf";
import { DEFAULT_LAYOUT_CONFIG, STACK_TOP_OFFSET, computeLayout, type LayoutConfig, type MemoryLayout } from "./layout";
import { Memory, PERM_R, PERM_W, PERM_X, PAGE_SIZE, type MisalignedPolicy } from "./memory";
import { installSyscalls } from "./syscalls";
import { Trap } from "./traps";
import { CsrFile } from "./csr";

export const DEFAULT_MAX_STEPS = 50_000_000;

export interface MachineConfig extends Partial<LayoutConfig> {
  maxSteps?: number;
  misaligned?: MisalignedPolicy;
}

export interface SyscallInfo {
  number: number;
  args: number[];
  result: number | null;
  io: { direction: "in" | "out"; fd: number; bytes: number[] } | null;
  unsupported: { name: string; wouldDo: string } | null;
  /** For brk: the break and the mapped heap end before and after, so the call can be undone exactly. */
  brk?: { before: number; after: number; mappedBefore: number; mappedAfter: number };
  /** Memory written by the kernel side of the call (read fills the user's buffer). */
  memWrite?: { addr: number; oldBytes: number[]; newBytes: number[] };
}

export interface InputByte { step: number; byte: number }

/** Checkpoint of the user-mode machine. Input bytes and their delivery are managed by the host. */
export interface MachineState {
  regs: Int32Array;
  pc: number;
  steps: number;
  privilege: number;
  stop: StopReason;
  trap: Trap | null;
  exitCode: number | null;
  brk: number;
  mappedHeapEnd: number;
  inputPos: number;
}

const alignUp = (v: number): number => Math.ceil(v / PAGE_SIZE) * PAGE_SIZE;

/**
 * A complete virtual computer: CPU + memory + the only door to the outside, the syscall whitelist.
 * Program code is only ever read as data and interpreted here.
 */
export class Machine {
  readonly cpu: Cpu;
  readonly mem: Memory;
  readonly layout: MemoryLayout | null;
  readonly elf: LoadedElf;
  readonly maxSteps: number;
  lastSyscall: SyscallInfo | null = null;
  onOutput: ((fd: number, bytes: Uint8Array) => void) | null = null;
  /** Every stdin byte the program consumed, with the step at which it was read (for deterministic replay). */
  readonly inputLog: InputByte[] = [];
  /** When false, consumed stdin bytes are not appended to `inputLog` (replaying already recorded steps). */
  recordInput = true;
  inputClosed = false;
  /** During replay, the trace supplies the original result of each completed read. */
  replayRead: ((step: number) => number | undefined) | null = null;
  get inputMemoryEstimate(): number { return this.input.length * 8 + this.inputLog.length * 48; }
  private input: number[] = [];
  private inputPos = 0;
  private brk = 0;
  private mappedHeapEnd = 0;

  private constructor(elf: LoadedElf, mem: Memory, layout: MemoryLayout | null, cpu: Cpu, maxSteps: number) {
    this.elf = elf; this.mem = mem; this.layout = layout; this.cpu = cpu; this.maxSteps = maxSteps;
  }

  /** Loads a student program under the 16 MiB layout (user mode, no CSRs). */
  static load(bytes: Uint8Array, cfg: MachineConfig = {}): Machine {
    const lcfg: LayoutConfig = { ...DEFAULT_LAYOUT_CONFIG, ...stripUndefined(cfg) };
    const elf = parseElf(bytes, lcfg.memorySize - lcfg.stackSize - lcfg.guardSize);
    const layout = computeLayout(elf.segments, lcfg);
    const mem = new Memory(cfg.misaligned ?? "trap", lcfg.memorySize);
    elf.segments.forEach((s, i) => {
      mem.map(s.vaddr, s.memsz, (s.readable ? PERM_R : 0) | (s.writable ? PERM_W : 0) | (s.executable ? PERM_X : 0));
      mem.poke(s.vaddr, elf.data[i]!);
    });
    mem.map(layout.stackBottom, lcfg.memorySize - layout.stackBottom, PERM_R | PERM_W);
    const cpu = new Cpu(mem, layout);
    const m = new Machine(elf, mem, layout, cpu, cfg.maxSteps ?? DEFAULT_MAX_STEPS);
    m.brk = layout.heapStart;
    m.mappedHeapEnd = layout.heapStart;
    cpu.pc = elf.entry;
    cpu.regs[2] = layout.memorySize - STACK_TOP_OFFSET;
    installSyscalls(m);
    return m;
  }

  /**
   * riscv-tests harness only: maps every segment RWX at its own address (they link at 0x80000000),
   * allows misaligned accesses, and enables the machine-mode subset. Not reachable from user programs.
   */
  static loadForRiscvTests(bytes: Uint8Array): Machine {
    const elf = parseElf(bytes);
    const mem = new Memory("allow");
    elf.segments.forEach((s, i) => {
      mem.map(s.vaddr, Math.max(s.memsz, 1), PERM_R | PERM_W | PERM_X);
      mem.poke(s.vaddr, elf.data[i]!);
    });
    const cpu = new Cpu(mem, null);
    cpu.csr = new CsrFile();
    cpu.privilege = PRIV_M;
    cpu.pc = elf.entry;
    return new Machine(elf, mem, null, cpu, DEFAULT_MAX_STEPS);
  }

  // ---- execution ------------------------------------------------------------------------------

  /** Runs until the program stops, waits for input, or `maxSteps` is reached. */
  run(maxInstructions: number = this.maxSteps): StopReason {
    const budget = Math.min(maxInstructions, this.maxSteps - this.cpu.steps);
    if (budget <= 0) return this.hitLimit();
    this.cpu.run(budget);
    if (this.cpu.stop === "running" && this.cpu.steps >= this.maxSteps) return this.hitLimit();
    return this.cpu.stop;
  }

  step(): StopReason {
    this.lastSyscall = null;
    return this.run(1);
  }

  private hitLimit(): StopReason {
    if (this.cpu.stop === "running") {
      this.cpu.trap = new Trap("step-limit", -1, 0,
        `The limit of ${this.maxSteps.toLocaleString("en")} instructions was reached. The program may be in an infinite loop; the limit protects your browser.`);
      this.cpu.stop = "step-limit";
    }
    return this.cpu.stop;
  }

  // ---- stdin / stdout -------------------------------------------------------------------------

  feedInput(bytes: Uint8Array | number[]): void {
    if (this.input.length + bytes.length > 512 * 1024) throw new Error("This session has reached its 512 KiB input limit.");
    if (this.inputClosed) throw new Error("Input has already been closed.");
    for (const b of bytes) this.input.push(b);
    this.cpu.resume();
  }

  closeInput(): void {
    this.inputClosed = true;
    this.cpu.resume();
  }

  inputAvailable(): number {
    return this.input.length - this.inputPos;
  }

  consumeInput(n: number, step: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = this.input[this.inputPos++]!;
      if (this.recordInput) this.inputLog.push({ step, byte: out[i]! });
    }
    return out;
  }

  emitOutput(fd: number, bytes: Uint8Array): void {
    this.onOutput?.(fd, bytes);
  }

  // ---- state capture --------------------------------------------------------------------------

  captureState(): MachineState {
    const c = this.cpu;
    return {
      regs: c.regs.slice(), pc: c.pc, steps: c.steps, privilege: c.privilege, stop: c.stop, trap: c.trap,
      exitCode: c.exitCode, brk: this.brk, mappedHeapEnd: this.mappedHeapEnd, inputPos: this.inputPos,
    };
  }

  /** Restores registers and machine scalars; memory pages are restored separately by the caller. */
  restoreState(s: MachineState): void {
    const c = this.cpu;
    c.regs.set(s.regs);
    c.pc = s.pc;
    c.steps = s.steps;
    c.privilege = s.privilege as typeof c.privilege;
    c.stop = s.stop;
    c.trap = s.trap;
    c.exitCode = s.exitCode;
    this.brk = s.brk;
    this.mappedHeapEnd = s.mappedHeapEnd;
    this.inputPos = s.inputPos;
    this.lastSyscall = null;
  }

  get inputPosition(): number {
    return this.inputPos;
  }

  get heapMappedEnd(): number {
    return this.mappedHeapEnd;
  }

  // ---- heap -----------------------------------------------------------------------------------

  get currentBreak(): number {
    return this.brk;
  }

  /** Linux brk semantics: returns the new break, or the unchanged one if the request is refused. */
  setBreak(want: number): number {
    const layout = this.layout;
    const before = this.brk, mappedBefore = this.mappedHeapEnd;
    const result = this.applyBreak(want, layout);
    if (this.lastSyscall) this.lastSyscall.brk = { before, after: this.brk, mappedBefore, mappedAfter: this.mappedHeapEnd };
    return result;
  }

  private applyBreak(want: number, layout: MemoryLayout | null): number {
    if (!layout || want < layout.heapStart || want > layout.heapLimit) return this.brk;
    if (want > this.mappedHeapEnd) {
      this.mem.map(this.mappedHeapEnd, alignUp(want) - this.mappedHeapEnd, PERM_R | PERM_W);
      this.mappedHeapEnd = alignUp(want);
    } else if (want < this.brk) {
      this.mem.poke(want, new Uint8Array(this.brk - want)); // released memory reads as zero if regrown
    }
    this.brk = want;
    return this.brk;
  }
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
