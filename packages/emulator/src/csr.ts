import { Cause } from "./traps";

export const MSTATUS_MIE = 1 << 3;
export const MSTATUS_MPIE = 1 << 7;
export const MSTATUS_MPP_SHIFT = 11;
const MSTATUS_MPP_MASK = 3 << MSTATUS_MPP_SHIFT;

export const PRIV_U = 0;
export const PRIV_M = 3;
export type Privilege = typeof PRIV_U | typeof PRIV_M;

/** Raised for accesses to CSRs the machine does not implement or may not touch from the current mode. */
export class CsrAccessError extends Error {}

/**
 * Minimal machine-mode CSR file, used ONLY by the riscv-tests harness. User programs run without
 * any CSR (the verifier rejects them), so none of this is reachable from a student's ELF.
 */
export class CsrFile {
  mstatus = 0;
  mtvec = 0;
  mepc = 0;
  mcause = 0;
  mtval = 0;
  mscratch = 0;

  read(addr: number, priv: Privilege): number {
    this.requireMachine(addr, priv);
    switch (addr) {
      case 0x300: return this.mstatus;
      case 0x301: return 0x40001100; // misa: RV32 + I + M
      case 0x305: return this.mtvec;
      case 0x340: return this.mscratch;
      case 0x341: return this.mepc;
      case 0x342: return this.mcause;
      case 0x343: return this.mtval;
      case 0xf14: return 0; // mhartid
      case 0x180: case 0x302: case 0x303: case 0x304: case 0x3a0: case 0x3b0: case 0x744:
        return 0; // satp, medeleg, mideleg, mie, pmpcfg0, pmpaddr0, mnstatus: read as zero, writes ignored
      default: throw new CsrAccessError(`CSR 0x${addr.toString(16)} is not implemented`);
    }
  }

  write(addr: number, value: number, priv: Privilege): void {
    this.requireMachine(addr, priv);
    switch (addr) {
      case 0x300: this.writeMstatus(value); return;
      case 0x305: this.mtvec = value & ~2; return;
      case 0x340: this.mscratch = value; return;
      case 0x341: this.mepc = value & ~3; return; // IALIGN=32: mepc[1:0] are always zero
      case 0x342: this.mcause = value; return;
      case 0x343: this.mtval = value; return;
      case 0x301: case 0xf14: return; // read-only in practice: writes ignored
      case 0x180: case 0x302: case 0x303: case 0x304: case 0x3a0: case 0x3b0: case 0x744: return;
      default: throw new CsrAccessError(`CSR 0x${addr.toString(16)} is not implemented`);
    }
  }

  private requireMachine(addr: number, priv: Privilege): void {
    if (priv !== PRIV_M) throw new CsrAccessError(`CSR 0x${addr.toString(16)} requires machine mode`);
  }

  private writeMstatus(value: number): void {
    let v = value & (MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP_MASK);
    // WARL: only U (0) and M (3) exist; anything else keeps the previous MPP.
    const mpp = (v >>> MSTATUS_MPP_SHIFT) & 3;
    if (mpp === 1 || mpp === 2) v = (v & ~MSTATUS_MPP_MASK) | (this.mstatus & MSTATUS_MPP_MASK);
    this.mstatus = v;
  }

  /** Architectural trap entry: save state, switch to machine mode, return the handler address. */
  enterTrap(cause: number, tval: number, pc: number, priv: Privilege): number {
    this.mepc = pc & ~3;
    this.mcause = cause;
    this.mtval = tval;
    const mie = this.mstatus & MSTATUS_MIE;
    this.mstatus = (this.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP_MASK))
      | (mie ? MSTATUS_MPIE : 0) | (priv << MSTATUS_MPP_SHIFT);
    return this.mtvec & ~3;
  }

  /** mret: restore privilege and interrupt enable; returns [new privilege, target pc]. */
  leaveTrap(): [Privilege, number] {
    const mpp = ((this.mstatus >>> MSTATUS_MPP_SHIFT) & 3) as Privilege;
    const mpie = this.mstatus & MSTATUS_MPIE;
    this.mstatus = (this.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP_MASK)) | (mpie ? MSTATUS_MIE : 0) | MSTATUS_MPIE;
    return [mpp, this.mepc];
  }
}

export const ecallCause = (priv: Privilege): number => (priv === PRIV_U ? Cause.UserEcall : Cause.MachineEcall);
