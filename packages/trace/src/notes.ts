// Educational notes derived from a single StepRecord: facts about RISC-V that are easy to miss.
// Every note is computed from the values in the record; nothing is assumed about the program.
import type { StepRecord } from "./schema";

export interface DidacticNote { kind: string; text: string }

const reg = (r: StepRecord, n: number | null) => (n === null ? undefined : r.regReads.find((x) => x.reg === n)?.value);
const s32 = (v: number) => v | 0;

export function didacticNotes(r: StepRecord): DidacticNote[] {
  const m = r.instr.mnemonic;
  const a = reg(r, r.instr.rs1), b = reg(r, r.instr.rs2);
  const out: DidacticNote[] = [];
  if ((m === "div" || m === "divu" || m === "rem" || m === "remu") && b === 0) {
    out.push({
      kind: "division-by-zero",
      text: m.startsWith("div")
        ? `Division by zero: RISC-V raises no exception; ${m} returns all bits set to 1 (${m === "div" ? "-1" : "0xffffffff"}). In C this is undefined behaviour.`
        : `Remainder of a division by zero: RISC-V raises no exception; ${m} returns the dividend (${m === "rem" ? s32(a ?? 0) : (a ?? 0) >>> 0}).`,
    });
  }
  if ((m === "div" || m === "rem") && a !== undefined && s32(a) === -2147483648 && b !== undefined && s32(b) === -1) {
    out.push({ kind: "division-overflow", text: `INT_MIN / -1 overflows: the result does not fit in 32 bits. RISC-V raises no exception: ${m === "div" ? "div returns INT_MIN" : "rem returns 0"}.` });
  }
  if ((m === "sll" || m === "srl" || m === "sra") && b !== undefined && b >>> 0 > 31) {
    out.push({ kind: "shift-masking", text: `The shift amount uses only the low 5 bits: ${b >>> 0} becomes ${b & 31}. In C, shifting by 32 or more bits is undefined behaviour.` });
  }
  if ((m === "add" || m === "addi" || m === "sub") && r.regWrites[0] && a !== undefined) {
    const x = s32(a), y = m === "addi" ? (r.instr.imm ?? 0) : s32(b ?? 0);
    const exact = m === "sub" ? x - y : x + y;
    if (exact !== s32(r.regWrites[0].new) && r.regWrites[0].reg !== 0) {
      out.push({ kind: "wraparound", text: `The exact result (${exact}) does not fit in 32 signed bits: the hardware keeps the low 32 bits (${s32(r.regWrites[0].new)}). In C, signed integer overflow is undefined behaviour.` });
    }
  }
  if (r.instr.mnemonic === "jal" && r.instr.rd === 0 && r.nextPc === r.pc) {
    out.push({ kind: "self-loop", text: "Jump to itself: the CPU will repeat this instruction forever (an infinite loop)." });
  }
  return out;
}
