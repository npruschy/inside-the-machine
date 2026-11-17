// Bit fields of an RV32 instruction word, for the machine-code panel: which bits are the opcode, the
// registers, funct3/funct7 and the (scrambled) immediate pieces of each format.
import type { InstrFormat } from "@itm/trace";

export type FieldKind = "opcode" | "rd" | "rs1" | "rs2" | "funct3" | "funct7" | "imm";

export interface BitField {
  kind: FieldKind;
  /** Label shown above the bits, e.g. "imm[11:5]". */
  label: string;
  /** Bit range in the word, inclusive. */
  hi: number;
  lo: number;
  bits: string;
  value: number;
}

const bitsOf = (word: number, hi: number, lo: number) => ((word >>> lo) & ((1 << (hi - lo + 1)) - 1)) >>> 0;

function field(word: number, kind: FieldKind, hi: number, lo: number, label: string = kind): BitField {
  const value = bitsOf(word, hi, lo);
  return { kind, label, hi, lo, value, bits: value.toString(2).padStart(hi - lo + 1, "0") };
}

const LAYOUT: Record<InstrFormat, [FieldKind, number, number, string?][]> = {
  R: [["funct7", 31, 25], ["rs2", 24, 20], ["rs1", 19, 15], ["funct3", 14, 12], ["rd", 11, 7], ["opcode", 6, 0]],
  I: [["imm", 31, 20, "imm[11:0]"], ["rs1", 19, 15], ["funct3", 14, 12], ["rd", 11, 7], ["opcode", 6, 0]],
  S: [["imm", 31, 25, "imm[11:5]"], ["rs2", 24, 20], ["rs1", 19, 15], ["funct3", 14, 12], ["imm", 11, 7, "imm[4:0]"], ["opcode", 6, 0]],
  B: [["imm", 31, 25, "imm[12|10:5]"], ["rs2", 24, 20], ["rs1", 19, 15], ["funct3", 14, 12], ["imm", 11, 7, "imm[4:1|11]"], ["opcode", 6, 0]],
  U: [["imm", 31, 12, "imm[31:12]"], ["rd", 11, 7], ["opcode", 6, 0]],
  J: [["imm", 31, 12, "imm[20|10:1|11|19:12]"], ["rd", 11, 7], ["opcode", 6, 0]],
};

/** The fields of `word` in its encoding format, from bit 31 down to bit 0 (they cover all 32 bits). */
export function encodingFields(word: number, format: InstrFormat): BitField[] {
  return LAYOUT[format].map(([kind, hi, lo, label]) => field(word >>> 0, kind, hi, lo, label));
}
