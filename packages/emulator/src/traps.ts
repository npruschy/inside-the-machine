/** RISC-V privileged-spec exception causes (mcause values for synchronous exceptions). */
export const Cause = {
  InstructionAddressMisaligned: 0,
  InstructionAccessFault: 1,
  IllegalInstruction: 2,
  Breakpoint: 3,
  LoadAddressMisaligned: 4,
  LoadAccessFault: 5,
  StoreAddressMisaligned: 6,
  StoreAccessFault: 7,
  UserEcall: 8,
  MachineEcall: 11,
} as const;

export type TrapKind =
  | "instruction-address-misaligned"
  | "instruction-access-fault"
  | "illegal-instruction"
  | "breakpoint"
  | "load-address-misaligned"
  | "load-access-fault"
  | "store-address-misaligned"
  | "store-access-fault"
  | "ecall"
  | "unsupported-syscall"
  | "step-limit"
  | "trace-limit";

/**
 * A synchronous exception. `explanation` is always present and written for a student, not for a
 * hardware engineer: what happened, where and why.
 */
export class Trap extends Error {
  constructor(
    readonly kind: TrapKind,
    /** mcause value; -1 for conditions that are not RISC-V exceptions (step limit, unsupported syscall). */
    readonly mcause: number,
    /** mtval: faulting address, or the instruction word for illegal instructions. */
    readonly tval: number,
    readonly explanation: string,
  ) {
    super(explanation);
    this.name = "Trap";
  }
}
