// The control unit of the didactic single-cycle datapath (Patterson & Hennessy, RISC-V edition, extended with
// jal/jalr/lui/auipc and the M extension). Like the hardware, it looks only at opcode, funct3 and funct7:
// the main control decodes the opcode, and the ALU control combines ALUOp with funct3/funct7.
import type { DecodedInstr } from "@itm/trace";

export type AluOp =
  | "add" | "sub" | "sll" | "slt" | "sltu" | "xor" | "srl" | "sra" | "or" | "and"
  | "mul" | "mulh" | "mulhsu" | "mulhu" | "div" | "divu" | "rem" | "remu";

export type ImmType = "I" | "S" | "B" | "U" | "J";

/** Instruction class decoded by the main control from the opcode. */
export type InstrClass = "R" | "I-alu" | "load" | "store" | "branch" | "jal" | "jalr" | "lui" | "auipc" | "system" | "fence";

export interface ControlSignals {
  instrClass: InstrClass;
  /** The register file writes rd at the end of the cycle. */
  regWrite: boolean;
  /** First ALU operand: rs1, the pc (auipc) or zero (lui). */
  aluSrcA: "rs1" | "pc" | "zero";
  /** Second ALU operand: rs2 or the immediate. */
  aluSrcB: "rs2" | "imm";
  /** Two-bit ALUOp sent to the ALU control (P&H): 00 add, 01 branch compare, 10 R-type, 11 I-type arithmetic. */
  aluOp: "00" | "01" | "10" | "11";
  memRead: boolean;
  memWrite: boolean;
  /** What is written back to rd. */
  memToReg: "alu" | "mem" | "pc+4";
  branch: boolean;
  jump: "none" | "jal" | "jalr";
  immType: ImmType | null;
  /** Load/store width in bytes and whether a load sign-extends. */
  memSize: 1 | 2 | 4 | null;
  memSigned: boolean;
}

const OPCODE: Record<number, InstrClass> = {
  0x33: "R", 0x13: "I-alu", 0x03: "load", 0x23: "store", 0x63: "branch",
  0x6f: "jal", 0x67: "jalr", 0x37: "lui", 0x17: "auipc", 0x73: "system", 0x0f: "fence",
};

const NONE: Omit<ControlSignals, "instrClass"> = {
  regWrite: false, aluSrcA: "rs1", aluSrcB: "rs2", aluOp: "00", memRead: false, memWrite: false, memToReg: "alu",
  branch: false, jump: "none", immType: null, memSize: null, memSigned: false,
};

/** Main control: opcode (and funct3 for the memory width) → control signals. Null for an unknown opcode. */
export function controlSignals(d: Pick<DecodedInstr, "opcode" | "funct3">): ControlSignals | null {
  const instrClass = OPCODE[d.opcode];
  if (!instrClass) return null;
  const f3 = d.funct3 ?? 0;
  const width = ([1, 2, 4] as const)[f3 & 3] ?? null;
  switch (instrClass) {
    case "R": return { ...NONE, instrClass, regWrite: true, aluOp: "10" };
    case "I-alu": return { ...NONE, instrClass, regWrite: true, aluSrcB: "imm", aluOp: "11", immType: "I" };
    case "load": return { ...NONE, instrClass, regWrite: true, aluSrcB: "imm", memRead: true, memToReg: "mem", immType: "I", memSize: width, memSigned: (f3 & 4) === 0 };
    case "store": return { ...NONE, instrClass, aluSrcB: "imm", memWrite: true, immType: "S", memSize: width };
    case "branch": return { ...NONE, instrClass, aluOp: "01", branch: true, immType: "B" };
    case "jal": return { ...NONE, instrClass, regWrite: true, memToReg: "pc+4", jump: "jal", immType: "J" };
    case "jalr": return { ...NONE, instrClass, regWrite: true, aluSrcB: "imm", memToReg: "pc+4", jump: "jalr", immType: "I" };
    case "lui": return { ...NONE, instrClass, regWrite: true, aluSrcA: "zero", aluSrcB: "imm", immType: "U" };
    case "auipc": return { ...NONE, instrClass, regWrite: true, aluSrcA: "pc", aluSrcB: "imm", immType: "U" };
    case "system": case "fence": return { ...NONE, instrClass };
  }
}

const R_OPS: AluOp[] = ["add", "sll", "slt", "sltu", "xor", "srl", "or", "and"];
const M_OPS: AluOp[] = ["mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"];
/** Branches compare with sub (beq/bne: zero flag) or set-less-than (blt/bge: slt, bltu/bgeu: sltu). */
const BRANCH_OPS: (AluOp | null)[] = ["sub", "sub", null, null, "slt", "slt", "sltu", "sltu"];

/** ALU control: ALUOp + funct3 + funct7 → the operation the ALU performs. */
export function aluControl(aluOp: ControlSignals["aluOp"], funct3: number, funct7: number | null): AluOp | null {
  if (aluOp === "00") return "add";
  if (aluOp === "01") return BRANCH_OPS[funct3] ?? null;
  if (aluOp === "10" && funct7 === 0x01) return M_OPS[funct3]!;
  if (funct3 === 0 && aluOp === "10" && funct7 === 0x20) return "sub";
  if (funct3 === 5 && funct7 === 0x20) return "sra"; // srai keeps funct7 in imm[11:5]
  return R_OPS[funct3]!;
}

/** Condition tested by a branch, from funct3. */
export const BRANCH_CONDITIONS = ["==", "!=", null, null, "<", ">=", "<u", ">=u"] as const;
