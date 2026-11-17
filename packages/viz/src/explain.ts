// Plain-language explanation of one executed instruction, generated from its StepRecord (the real operands, values,
// addresses and outcome), at the detail of the educational mode. Nothing here is canned text about "an" add: the
// numbers are the ones the emulator recorded.
import { aluControl, controlSignals, num, type AluOp } from "@itm/datapath-model";
import type { StepRecord } from "@itm/trace";
import { ABI_NAMES } from "./twod/registers";

export type ExplainMode = "beginner" | "intermediate" | "advanced";

export interface Explanation {
  /** One sentence: what the instruction does. */
  summary: string;
  /** Extra lines for the advanced mode (encoding, ALU operation, memory details). */
  details: string[];
}

const reg = (n: number | null) => (n === null ? "?" : ABI_NAMES[n] ?? `x${n}`);
const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`;

const VERB: Record<AluOp, { verb: string; sym: string; generic: string }> = {
  add: { verb: "adds", sym: "+", generic: "adds" },
  sub: { verb: "subtracts", sym: "−", generic: "subtracts" },
  sll: { verb: "shifts left", sym: "<<", generic: "shifts the bits left in" },
  srl: { verb: "shifts right (filling with zeros)", sym: ">>", generic: "shifts the bits right in" },
  sra: { verb: "shifts right (keeping the sign)", sym: ">>", generic: "shifts the bits right in" },
  slt: { verb: "compares (signed)", sym: "<", generic: "compares" },
  sltu: { verb: "compares (unsigned)", sym: "<", generic: "compares" },
  xor: { verb: "XORs bit by bit", sym: "^", generic: "combines bit by bit (XOR) in" },
  or: { verb: "ORs bit by bit", sym: "|", generic: "combines bit by bit (OR) in" },
  and: { verb: "ANDs bit by bit", sym: "&", generic: "combines bit by bit (AND) in" },
  mul: { verb: "multiplies", sym: "×", generic: "multiplies" },
  mulh: { verb: "multiplies (upper half, signed)", sym: "×", generic: "multiplies" },
  mulhsu: { verb: "multiplies (upper half, mixed signs)", sym: "×", generic: "multiplies" },
  mulhu: { verb: "multiplies (upper half, unsigned)", sym: "×", generic: "multiplies" },
  div: { verb: "divides (signed)", sym: "÷", generic: "divides" },
  divu: { verb: "divides (unsigned)", sym: "÷", generic: "divides" },
  rem: { verb: "takes the remainder (signed) of", sym: "mod", generic: "takes the remainder of" },
  remu: { verb: "takes the remainder (unsigned) of", sym: "mod", generic: "takes the remainder of" },
};

const WIDTH: Record<number, string> = { 1: "1 byte", 2: "2 bytes", 4: "4 bytes" };
const SYSCALL: Record<number, string> = { 63: "read from the input (read)", 64: "write to the output (write)", 93: "end the program (exit)", 214: "ask the system for memory (brk)" };

function readOf(r: StepRecord, n: number | null): number {
  return n === null || n === 0 ? 0 : (r.regReads.find((x) => x.reg === n)?.value ?? 0) >>> 0;
}

function arithmetic(r: StepRecord, mode: ExplainMode, imm: boolean): string {
  const d = r.instr, f = controlSignals(d)!;
  const op = aluControl(f.aluOp, d.funct3 ?? 0, r.instrWord >>> 25)!;
  const v = VERB[op];
  const a = readOf(r, d.rs1), b = imm ? (d.imm ?? 0) >>> 0 : readOf(r, d.rs2);
  const out = r.regWrites.find((w) => w.reg === d.rd)?.new;
  const dest = d.rd === 0 ? "x0 (which is always 0: the result is discarded)" : reg(d.rd);
  if (mode === "beginner") {
    return `The ALU ${v.generic} ${imm ? "a register and a number" : "two registers"} and stores the result in ${dest}` +
      (out !== undefined ? ` (${num(a)} ${v.sym} ${num(b)} = ${num(out)}).` : ".");
  }
  const second = imm ? `the number ${num(b)}` : `${reg(d.rs2)} (${num(b)})`;
  return `The ALU ${v.verb} ${reg(d.rs1)} (${num(a)}) and ${second}` +
    (out !== undefined ? ` and stores ${num(out)} in ${dest}.` : ` and the result is discarded (${dest}).`);
}

/** What an instruction does, in the words of `mode`, from the real values of this execution. */
export function explainRecord(r: StepRecord, mode: ExplainMode): Explanation {
  const d = r.instr;
  if (d.format === "unknown") return { summary: r.trap?.explanation ?? "Instruction unavailable.", details: [] };
  const ctl = controlSignals(d);
  const details: string[] = [];
  if (mode === "advanced") {
    details.push(`Format ${d.format}, opcode ${d.opcode.toString(2).padStart(7, "0")}${d.funct3 !== null ? `, funct3 ${d.funct3.toString(2).padStart(3, "0")}` : ""}${d.funct7 !== null ? `, funct7 ${d.funct7.toString(2).padStart(7, "0")}` : ""}.`);
    if (d.imm !== null) details.push(`Immediate: ${d.imm} (${hex(d.imm)}).`);
  }
  const done = (summary: string): Explanation => ({ summary: r.trap ? `${summary} But it fails: ${r.trap.explanation}` : summary, details });
  if (!ctl) return done(`Unknown instruction (${hex(r.instrWord)}).`);
  const rs1 = readOf(r, d.rs1), rs2 = readOf(r, d.rs2);
  switch (ctl.instrClass) {
    case "R": return done(arithmetic(r, mode, false));
    case "I-alu": return done(arithmetic(r, mode, true));
    case "lui": return done(`Places ${hex((d.imm ?? 0) >>> 12)} in the upper 20 bits of ${reg(d.rd)} and clears the lower 12 bits, giving ${num(d.imm ?? 0)}.`);
    case "auipc": return done(`Adds ${num(d.imm ?? 0)} to the address of this instruction (${hex(r.pc)}) and stores ${num(((r.pc + (d.imm ?? 0)) >>> 0))} in ${reg(d.rd)}: this is how addresses relative to the code are computed.`);
    case "load": {
      const m = r.memReads[0];
      const where = `address ${hex((rs1 + (d.imm ?? 0)) >>> 0)} (${reg(d.rs1)} ${(d.imm ?? 0) < 0 ? "−" : "+"} ${Math.abs(d.imm ?? 0)})`;
      if (mode === "beginner") return done(`Reads a value from memory and stores it in ${reg(d.rd)}${r.regWrites[0] ? ` (${num(r.regWrites[0].new)})` : ""}.`);
      return done(`Reads ${WIDTH[ctl.memSize ?? 4]} from memory at ${where}${m ? `: ${num(m.value)}` : ""}${r.regWrites[0] ? ` and stores it in ${reg(d.rd)}` : ""}.`);
    }
    case "store": {
      const w = r.memWrites[0];
      const where = `address ${hex((rs1 + (d.imm ?? 0)) >>> 0)} (${reg(d.rs1)} ${(d.imm ?? 0) < 0 ? "−" : "+"} ${Math.abs(d.imm ?? 0)})`;
      if (mode === "beginner") return done(`Stores ${reg(d.rs2)} (${num(rs2)}) to memory.`);
      return done(`Stores ${WIDTH[ctl.memSize ?? 4]} of ${reg(d.rs2)} (${num(rs2)}) at ${where}${w ? "; it held " + w.oldBytes.map((b) => b.toString(16).padStart(2, "0")).join(" ") : ""}.`);
    }
    case "branch": {
      const cmp = ["is equal to", "is not equal to", "", "", "is less than (signed)", "is greater than or equal to (signed)", "is less than (unsigned)", "is greater than or equal to (unsigned)"][d.funct3 ?? 0];
      const target = hex((r.pc + (d.imm ?? 0)) >>> 0);
      const taken = r.branchTaken ?? false;
      if (mode === "beginner") return done(`Compares two values: ${taken ? "the condition holds, so the program jumps elsewhere" : "the condition does not hold, so the program carries on with the next instruction"}.`);
      return done(`Checks whether ${reg(d.rs1)} (${num(rs1)}) ${cmp} ${reg(d.rs2)} (${num(rs2)}): ${taken ? `yes, it jumps to ${target}` : `no, it carries on at ${hex(r.nextPc)}`}.`);
    }
    case "jal": {
      const call = r.control === "call";
      const target = hex(r.nextPc);
      if (mode === "beginner") return done(call ? "Calls another function." : "Jumps to another part of the program.");
      return done(`Jumps to ${target}${d.rd !== 0 ? ` and stores the return address ${hex(r.pc + 4)} in ${reg(d.rd)}` : ""}${call ? " (it is a function call)" : ""}.`);
    }
    case "jalr": {
      if (mode === "beginner") return done(r.control === "return" ? "Ends the function and returns to its caller." : "Jumps to a computed address.");
      return done(`Jumps to ${hex(r.nextPc)} (${reg(d.rs1)} + ${d.imm ?? 0})${d.rd !== 0 ? ` and stores the return address ${hex(r.pc + 4)} in ${reg(d.rd)}` : ""}${r.control === "return" ? " (it returns from a function)" : ""}.`);
    }
    case "system": {
      if (d.mnemonic !== "ecall") return done(`${d.mnemonic}: a machine-mode instruction, outside the teaching model.`);
      const n = r.syscall?.number ?? readOf(r, 17);
      const what = SYSCALL[n] ?? `an unknown system call (${n})`;
      const result = r.syscall?.result;
      if (mode === "beginner") return done(`Asks the system to ${what.replace(/ \(.*\)$/, "")}.`);
      return done(`Asks the system to ${what} (a7 = ${n})${result !== null && result !== undefined ? `; the result ${num(result)} ends up in a0` : ""}.`);
    }
    case "fence": return done("Orders memory accesses; in this simple processor it has no effect.");
  }
}

const bytes = (b: number[]) => b.map((x) => x.toString(16).padStart(2, "0")).join(" ");

/** Value changes made by an instruction, as "reg: before → after" lines (forward) or restoration lines (going back). */
export function valueChanges(r: StepRecord, direction: "forward" | "backward"): string[] {
  const out: string[] = [];
  for (const w of r.regWrites) {
    out.push(direction === "forward" ? `✎ ${reg(w.reg)}: ${num(w.old)} → ${num(w.new)}` : `◂ ${reg(w.reg)} goes back to ${num(w.old)} (was ${num(w.new)})`);
  }
  for (const m of r.memWrites) {
    out.push(direction === "forward" ? `✎ ${hex(m.addr)}: ${bytes(m.oldBytes)} → ${bytes(m.newBytes)}` : `◂ ${hex(m.addr)} goes back to ${bytes(m.oldBytes)} (was ${bytes(m.newBytes)})`);
  }
  const sw = r.syscall?.memWrite;
  if (sw) out.push(direction === "forward" ? `✎ ${hex(sw.addr)}: ${bytes(sw.oldBytes)} → ${bytes(sw.newBytes)}` : `◂ ${hex(sw.addr)} goes back to ${bytes(sw.oldBytes)}`);
  if (direction === "backward") out.push(`◂ pc goes back to ${hex(r.pc)}`);
  return out;
}
