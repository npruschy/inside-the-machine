export type InstrFormat = "R" | "I" | "S" | "B" | "U" | "J";

/** Instruction word split into the fields of its encoding format. */
export interface Decoded {
  word: number;
  mnemonic: string;
  format: InstrFormat;
  opcode: number;
  rd: number | null;
  rs1: number | null;
  rs2: number | null;
  funct3: number | null;
  funct7: number | null;
  /** Sign-extended immediate, or null when the format has none. */
  imm: number | null;
}

const BRANCH = ["beq", "bne", "", "", "blt", "bge", "bltu", "bgeu"];
const LOAD = ["lb", "lh", "lw", "", "lbu", "lhu", "", ""];
const STORE = ["sb", "sh", "sw"];
const OP_IMM = ["addi", "slli", "slti", "sltiu", "xori", "", "ori", "andi"];
const OP = ["add", "sll", "slt", "sltu", "xor", "srl", "or", "and"];
const MULDIV = ["mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"];

export const immI = (w: number): number => w >> 20;
export const immS = (w: number): number => ((w >> 25) << 5) | ((w >>> 7) & 0x1f);
export const immB = (w: number): number =>
  ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 0x3f) << 5) | (((w >>> 8) & 0xf) << 1);
export const immU = (w: number): number => w & 0xfffff000;
export const immJ = (w: number): number =>
  ((w >> 31) << 20) | (w & 0xff000) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 0x3ff) << 1);

function mk(word: number, mnemonic: string, format: InstrFormat, imm: number | null): Decoded {
  const opcode = word & 0x7f;
  const hasRd = format === "R" || format === "I" || format === "U" || format === "J";
  const hasRs1 = format === "R" || format === "I" || format === "S" || format === "B";
  const hasRs2 = format === "R" || format === "S" || format === "B";
  const hasF3 = format !== "U" && format !== "J";
  return {
    word, mnemonic, format, opcode,
    rd: hasRd ? (word >>> 7) & 31 : null,
    rs1: hasRs1 ? (word >>> 15) & 31 : null,
    rs2: hasRs2 ? (word >>> 20) & 31 : null,
    funct3: hasF3 ? (word >>> 12) & 7 : null,
    funct7: format === "R" ? word >>> 25 : null,
    imm,
  };
}

/**
 * Decodes one 32-bit word as RV32I/M plus the machine-mode subset (CSR, mret, fence.i) used only by
 * the test harness. Returns null for anything else, including compressed encodings.
 */
export function decode(word: number): Decoded | null {
  word |= 0;
  if ((word & 3) !== 3) return null;
  const f3 = (word >>> 12) & 7;
  const f7 = word >>> 25;
  switch (word & 0x7f) {
    case 0x37: return mk(word, "lui", "U", immU(word));
    case 0x17: return mk(word, "auipc", "U", immU(word));
    case 0x6f: return mk(word, "jal", "J", immJ(word));
    case 0x67: return f3 === 0 ? mk(word, "jalr", "I", immI(word)) : null;
    case 0x63: return BRANCH[f3] ? mk(word, BRANCH[f3]!, "B", immB(word)) : null;
    case 0x03: return LOAD[f3] ? mk(word, LOAD[f3]!, "I", immI(word)) : null;
    case 0x23: return STORE[f3] ? mk(word, STORE[f3]!, "S", immS(word)) : null;
    case 0x13: return decodeOpImm(word, f3, f7);
    case 0x33: return decodeOp(word, f3, f7);
    case 0x0f: return f3 === 0 ? mk(word, "fence", "I", immI(word)) : f3 === 1 ? mk(word, "fence.i", "I", immI(word)) : null;
    case 0x73: return decodeSystem(word, f3);
    default: return null;
  }
}

function decodeOpImm(word: number, f3: number, f7: number): Decoded | null {
  if (f3 === 1) return f7 === 0 ? mk(word, "slli", "I", (word >>> 20) & 31) : null;
  if (f3 === 5) {
    if (f7 === 0) return mk(word, "srli", "I", (word >>> 20) & 31);
    if (f7 === 0x20) return mk(word, "srai", "I", (word >>> 20) & 31);
    return null;
  }
  return mk(word, OP_IMM[f3]!, "I", immI(word));
}

function decodeOp(word: number, f3: number, f7: number): Decoded | null {
  if (f7 === 1) return mk(word, MULDIV[f3]!, "R", null);
  if (f7 === 0) return mk(word, OP[f3]!, "R", null);
  if (f7 === 0x20 && f3 === 0) return mk(word, "sub", "R", null);
  if (f7 === 0x20 && f3 === 5) return mk(word, "sra", "R", null);
  return null;
}

const CSR_OPS = ["", "csrrw", "csrrs", "csrrc", "", "csrrwi", "csrrsi", "csrrci"];

function decodeSystem(word: number, f3: number): Decoded | null {
  if (f3 === 0) {
    if (word === 0x00000073) return mk(word, "ecall", "I", 0);
    if (word === 0x00100073) return mk(word, "ebreak", "I", 1);
    if (word === 0x30200073) return mk(word, "mret", "I", 0x302);
    return null;
  }
  return CSR_OPS[f3] ? mk(word, CSR_OPS[f3]!, "I", (word >>> 20) & 0xfff) : null;
}

const ABI = ["zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7",
  "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"];
export const regName = (i: number): string => ABI[i]!;
