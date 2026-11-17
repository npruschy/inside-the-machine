import * as alu from "./alu";
import { CsrAccessError, CsrFile, PRIV_M, PRIV_U, ecallCause, type Privilege } from "./csr";
import { decode, immB, immI, immJ, immS, immU } from "./decode";
import { explainFault, type MemoryLayout } from "./layout";
import { MemFault, Memory } from "./memory";
import { Cause, Trap } from "./traps";

/** Reusable, allocation-free description of the last executed instruction (filled when `tracing`). */
export interface StepInfo {
  pc: number;
  word: number;
  nextPc: number;
  rs1Value: number;
  rs2Value: number;
  rd: number;
  rdOld: number;
  rdNew: number;
  /** -1 when the instruction did not read memory. */
  memReadAddr: number;
  memReadSize: number;
  memReadValue: number;
  /** -1 when the instruction did not write memory. */
  memWriteAddr: number;
  memWriteSize: number;
  memWriteOld: number;
  memWriteNew: number;
  /** -1 not a branch, 0 not taken, 1 taken. */
  branchTaken: number;
  trap: Trap | null;
}

export type StopReason = "running" | "exited" | "trapped" | "waiting-input" | "step-limit";

/** Called for `ecall` in user mode. It may call `cpu.exit`, `cpu.waitForInput`, or throw a Trap. */
export type EcallHandler = (cpu: Cpu) => void;

export class Cpu {
  readonly regs = new Int32Array(32);
  pc = 0;
  /** Instructions attempted so far, including a final one that trapped. */
  steps = 0;
  privilege: Privilege = PRIV_U;
  stop: StopReason = "running";
  trap: Trap | null = null;
  exitCode: number | null = null;
  tracing = false;
  readonly info: StepInfo = {
    pc: 0, word: 0, nextPc: 0, rs1Value: 0, rs2Value: 0, rd: 0, rdOld: 0, rdNew: 0,
    memReadAddr: -1, memReadSize: 0, memReadValue: 0, memWriteAddr: -1, memWriteSize: 0, memWriteOld: 0, memWriteNew: 0,
    branchTaken: -1, trap: null,
  };
  /** Present only in the riscv-tests harness: enables CSRs, mret and architectural trap handling. */
  csr: CsrFile | null = null;
  ecallHandler: EcallHandler | null = null;
  /** Called after an instruction whose next pc is not pc + 4 (taken branches, jumps, calls, returns). */
  onJump: ((pc: number, next: number, word: number) => void) | null = null;
  /** Called after every successful data access (for heuristic checks such as use-after-free). */
  onAccess: ((pc: number, addr: number, size: number, write: boolean, baseReg: number) => void) | null = null;

  constructor(readonly mem: Memory, readonly layout: MemoryLayout | null) {}

  /** Runs at most `max` instructions; returns how many were attempted. */
  run(max: number): number {
    const start = this.steps;
    const limit = start + max;
    while (this.stop === "running" && this.steps < limit) {
      try {
        if (this.tracing) while (this.stop === "running" && this.steps < limit) this.stepTraced();
        else while (this.stop === "running" && this.steps < limit) this.stepFast();
      } catch (e) {
        this.raise(this.toTrap(e));
      }
    }
    return this.steps - start;
  }

  step(): void {
    this.run(1);
  }

  /** Ends execution normally (exit syscall). */
  exit(code: number): void {
    this.exitCode = code | 0;
    this.stop = "exited";
  }

  /** Called by a blocking syscall: the instruction will be retried once more input is available. */
  waitForInput(): void {
    this.stop = "waiting-input";
  }

  /** Resumes after `waiting-input`; the pending ecall executes again. */
  resume(): void {
    if (this.stop === "waiting-input") this.stop = "running";
  }

  // ---------------------------------------------------------------------------------------------

  private stepFast(): void {
    const pc = this.pc;
    this.steps++;
    if (pc & 3) throw this.misalignedFetch(pc);
    this.exec(this.mem.fetch32(pc) | 0, pc);
  }

  private stepTraced(): void {
    const pc = this.pc;
    const info = this.info;
    info.pc = pc; info.word = 0; info.nextPc = pc; info.rdNew = 0; info.rdOld = 0; info.rd = 0;
    info.memReadAddr = -1; info.memWriteAddr = -1; info.branchTaken = -1; info.trap = null;
    this.steps++;
    if (pc & 3) throw this.misalignedFetch(pc);
    const w = this.mem.fetch32(pc) | 0;
    const rd = (w >>> 7) & 31;
    info.word = w >>> 0;
    info.rd = rd;
    info.rdOld = this.regs[rd]! >>> 0;
    info.rs1Value = this.regs[(w >>> 15) & 31]! >>> 0;
    info.rs2Value = this.regs[(w >>> 20) & 31]! >>> 0;
    this.exec(w, pc);
    info.rdNew = this.regs[rd]! >>> 0;
  }

  private exec(w: number, pc: number): void {
    let next = (pc + 4) >>> 0;
    switch (w & 0x7f) {
      case 0x33: this.execOp(w); break;
      case 0x13: this.execOpImm(w); break;
      case 0x03: this.execLoad(w); break;
      case 0x23: this.execStore(w); break;
      case 0x63: next = this.execBranch(w, pc, next); break;
      case 0x6f: next = this.jump(w, pc + immJ(w), next); break;
      case 0x67: next = this.execJalr(w, next); break;
      case 0x37: this.setReg(w, immU(w)); break;
      case 0x17: this.setReg(w, (pc + immU(w)) | 0); break;
      case 0x0f: if (((w >>> 12) & 7) !== 0 && !(this.csr && ((w >>> 12) & 7) === 1)) throw this.illegal(w); break;
      case 0x73: next = this.execSystem(w, pc, next); break;
      default: throw this.illegal(w);
    }
    this.pc = next;
    if (this.tracing) this.info.nextPc = next;
    if (this.onJump !== null && next !== ((pc + 4) >>> 0) && this.stop === "running") this.onJump(pc, next, w);
  }

  private setReg(w: number, value: number): void {
    const rd = (w >>> 7) & 31;
    if (rd !== 0) this.regs[rd] = value;
  }

  private execOp(w: number): void {
    const regs = this.regs;
    const a = regs[(w >>> 15) & 31]!;
    const b = regs[(w >>> 20) & 31]!;
    const f3 = (w >>> 12) & 7;
    const f7 = w >>> 25;
    let v: number;
    if (f7 === 1) {
      switch (f3) {
        case 0: v = Math.imul(a, b); break;
        case 1: v = alu.mulh(a, b); break;
        case 2: v = alu.mulhsu(a, b); break;
        case 3: v = alu.mulhu(a, b); break;
        case 4: v = alu.div(a, b); break;
        case 5: v = alu.divu(a, b); break;
        case 6: v = alu.rem(a, b); break;
        default: v = alu.remu(a, b); break;
      }
    } else if (f7 === 0) {
      switch (f3) {
        case 0: v = (a + b) | 0; break;
        case 1: v = a << (b & 31); break;
        case 2: v = a < b ? 1 : 0; break;
        case 3: v = a >>> 0 < b >>> 0 ? 1 : 0; break;
        case 4: v = a ^ b; break;
        case 5: v = a >>> (b & 31); break;
        case 6: v = a | b; break;
        default: v = a & b; break;
      }
    } else if (f7 === 0x20 && f3 === 0) v = (a - b) | 0;
    else if (f7 === 0x20 && f3 === 5) v = a >> (b & 31);
    else throw this.illegal(w);
    this.setReg(w, v);
  }

  private execOpImm(w: number): void {
    const a = this.regs[(w >>> 15) & 31]!;
    const imm = immI(w);
    const f3 = (w >>> 12) & 7;
    let v: number;
    switch (f3) {
      case 0: v = (a + imm) | 0; break;
      case 1: if (w >>> 25 !== 0) throw this.illegal(w); v = a << ((w >>> 20) & 31); break;
      case 2: v = a < imm ? 1 : 0; break;
      case 3: v = a >>> 0 < imm >>> 0 ? 1 : 0; break;
      case 4: v = a ^ imm; break;
      case 5: {
        const f7 = w >>> 25;
        if (f7 === 0) v = a >>> ((w >>> 20) & 31);
        else if (f7 === 0x20) v = a >> ((w >>> 20) & 31);
        else throw this.illegal(w);
        break;
      }
      case 6: v = a | imm; break;
      default: v = a & imm; break;
    }
    this.setReg(w, v);
  }

  private execLoad(w: number): void {
    const addr = (this.regs[(w >>> 15) & 31]! + immI(w)) >>> 0;
    const mem = this.mem;
    let v: number;
    let size: number;
    switch ((w >>> 12) & 7) {
      case 0: v = (mem.load8(addr) << 24) >> 24; size = 1; break;
      case 1: v = (mem.load16(addr) << 16) >> 16; size = 2; break;
      case 2: v = mem.load32(addr) | 0; size = 4; break;
      case 4: v = mem.load8(addr); size = 1; break;
      case 5: v = mem.load16(addr); size = 2; break;
      default: throw this.illegal(w);
    }
    if (this.onAccess !== null) this.onAccess(this.pc, addr, size, false, (w >>> 15) & 31);
    if (this.tracing) {
      const info = this.info;
      info.memReadAddr = addr; info.memReadSize = size;
      info.memReadValue = size === 4 ? v >>> 0 : size === 2 ? v & 0xffff : v & 0xff;
    }
    this.setReg(w, v);
  }

  private execStore(w: number): void {
    const addr = (this.regs[(w >>> 15) & 31]! + immS(w)) >>> 0;
    const value = this.regs[(w >>> 20) & 31]!;
    const mem = this.mem;
    const f3 = (w >>> 12) & 7;
    if (f3 > 2) throw this.illegal(w);
    const size = f3 === 0 ? 1 : f3 === 1 ? 2 : 4;
    let old = 0;
    if (this.tracing) old = this.peekAligned(addr, size);
    if (size === 1) mem.store8(addr, value & 0xff);
    else if (size === 2) mem.store16(addr, value & 0xffff);
    else mem.store32(addr, value >>> 0);
    if (this.onAccess !== null) this.onAccess(this.pc, addr, size, true, (w >>> 15) & 31);
    if (this.tracing) {
      const info = this.info;
      info.memWriteAddr = addr; info.memWriteSize = size; info.memWriteOld = old;
      info.memWriteNew = size === 4 ? value >>> 0 : size === 2 ? value & 0xffff : value & 0xff;
    }
  }

  private peekAligned(addr: number, size: number): number {
    const b = this.mem.peek(addr, size);
    let v = 0;
    for (let i = size - 1; i >= 0; i--) v = ((v << 8) | b[i]!) >>> 0;
    return v;
  }

  private execBranch(w: number, pc: number, fallthrough: number): number {
    const a = this.regs[(w >>> 15) & 31]!;
    const b = this.regs[(w >>> 20) & 31]!;
    let taken: boolean;
    switch ((w >>> 12) & 7) {
      case 0: taken = a === b; break;
      case 1: taken = a !== b; break;
      case 4: taken = a < b; break;
      case 5: taken = a >= b; break;
      case 6: taken = a >>> 0 < b >>> 0; break;
      case 7: taken = a >>> 0 >= b >>> 0; break;
      default: throw this.illegal(w);
    }
    if (this.tracing) this.info.branchTaken = taken ? 1 : 0;
    if (!taken) return fallthrough;
    const target = (pc + immB(w)) >>> 0;
    if (target & 3) throw this.misalignedFetch(target);
    return target;
  }

  private jump(w: number, target: number, link: number): number {
    target >>>= 0;
    if (target & 3) throw this.misalignedFetch(target);
    this.setReg(w, link | 0);
    return target;
  }

  private execJalr(w: number, link: number): number {
    if (((w >>> 12) & 7) !== 0) throw this.illegal(w);
    const target = ((this.regs[(w >>> 15) & 31]! + immI(w)) & ~1) >>> 0;
    if (target & 3) throw this.misalignedFetch(target);
    this.setReg(w, link | 0);
    return target;
  }

  private execSystem(w: number, pc: number, next: number): number {
    const f3 = (w >>> 12) & 7;
    if (f3 !== 0) return this.execCsr(w, f3, next);
    if (w === 0x00000073) return this.doEcall(pc, next);
    if (w === 0x00100073) throw new Trap("breakpoint", Cause.Breakpoint, pc, `ebreak executed at 0x${pc.toString(16)}: an explicit breakpoint.`);
    if (w === 0x30200073 && this.csr && this.privilege === PRIV_M) {
      const [priv, target] = this.csr.leaveTrap();
      this.privilege = priv;
      return target;
    }
    throw this.illegal(w);
  }

  private doEcall(pc: number, next: number): number {
    if (this.csr) throw new Trap("ecall", ecallCause(this.privilege), 0, `ecall from ${this.privilege === PRIV_U ? "user" : "machine"} mode.`);
    if (!this.ecallHandler) throw this.illegal(0x00000073);
    this.ecallHandler(this);
    if (this.stop === "waiting-input") {
      this.steps--; // the ecall will run again once input arrives; it must not count twice
      return pc;
    }
    return next;
  }

  private execCsr(w: number, f3: number, next: number): number {
    if (!this.csr) throw this.illegal(w);
    const addr = w >>> 20;
    const rd = (w >>> 7) & 31;
    const src = f3 >= 5 ? (w >>> 15) & 31 : this.regs[(w >>> 15) & 31]!;
    const op = f3 & 3;
    if (op === 0) throw this.illegal(w);
    try {
      const old = this.csr.read(addr, this.privilege);
      const writes = op === 1 || ((w >>> 15) & 31) !== 0;
      if (writes) this.csr.write(addr, op === 1 ? src : op === 2 ? old | src : old & ~src, this.privilege);
      if (rd !== 0) this.regs[rd] = old;
    } catch (e) {
      if (e instanceof CsrAccessError) throw this.illegal(w);
      throw e;
    }
    return next;
  }

  // ---------------------------------------------------------------------------------------------
  // Traps

  private raise(trap: Trap): void {
    if (this.tracing) this.info.trap = trap;
    if (this.csr && trap.mcause >= 0 && trap.kind !== "step-limit") {
      this.pc = this.csr.enterTrap(trap.mcause, trap.tval, this.pc, this.privilege);
      this.privilege = PRIV_M;
      if (this.tracing) this.info.nextPc = this.pc;
      return;
    }
    this.trap = trap;
    this.stop = "trapped";
  }

  private toTrap(e: unknown): Trap {
    if (e instanceof Trap) return e;
    if (e instanceof MemFault) return this.faultToTrap(e);
    throw e;
  }

  private faultToTrap(f: MemFault): Trap {
    const kind = f.access === "read" ? "load-access-fault" : f.access === "write" ? "store-access-fault" : "instruction-access-fault";
    const cause = f.access === "read" ? Cause.LoadAccessFault : f.access === "write" ? Cause.StoreAccessFault : Cause.InstructionAccessFault;
    const text = this.layout
      ? explainFault(this.layout, f.addr, f.access, f.reason)
      : `Access fault (${f.access}) at 0x${f.addr.toString(16)}: ${f.reason === "unmapped" ? "unmapped address" : "no permission"}.`;
    return new Trap(kind, cause, f.addr, text);
  }

  private misalignedFetch(target: number): Trap {
    return new Trap("instruction-address-misaligned", Cause.InstructionAddressMisaligned, target,
      `Jump to a misaligned address (0x${target.toString(16)}): without the C extension, every instruction must start at an address that is a multiple of 4.`);
  }

  private illegal(w: number): Trap {
    w >>>= 0;
    const hex = `0x${w.toString(16).padStart(8, "0")}`;
    const where = `at 0x${this.pc.toString(16)}`;
    let why: string;
    const opcode = w & 0x7f;
    if (w === 0) why = "The word is 0x00000000: empty memory or data is probably being executed instead of code.";
    else if ((w & 3) !== 3) why = "It is a compressed instruction (C extension), which this processor does not implement.";
    else if (opcode === 0x2f) why = "It is an atomic instruction (A extension), which this processor does not implement.";
    else if ([0x07, 0x27, 0x43, 0x47, 0x4b, 0x4f, 0x53].includes(opcode)) why = "It is a floating-point instruction (F/D). This processor is RV32IM: floating point is done in software by calling routines such as __adddf3.";
    else if (opcode === 0x73 && decode(w)) why = "It is a system instruction (CSR or mret) reserved for machine mode; user programs cannot use it.";
    else why = "It is not a valid RV32IM instruction.";
    return new Trap("illegal-instruction", Cause.IllegalInstruction, w, `Illegal instruction ${hex} ${where}. ${why}`);
  }
}
