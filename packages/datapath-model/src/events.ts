// StepRecord → DatapathEvent[]: what each unit of the didactic single-cycle datapath does for one instruction.
// The trace provides what the machine observed from outside the datapath (the instruction word, the values read
// from the register file and from data memory, what the system call returned); the model derives everything
// else itself (control signals, immediate, ALU result, loaded value extension, next pc), so its values can be
// checked against the trace.
import type { StepRecord, TrapRecord } from "@itm/trace";
import { ALU_SYMBOL, alu } from "./alu";
import { BRANCH_CONDITIONS, aluControl, controlSignals, type AluOp, type ControlSignals, type ImmType } from "./control";

export type Unit =
  | "pc" | "pcAdder" | "imem" | "control" | "regfile" | "immGen" | "alu" | "branchAdder" | "branchUnit"
  | "dmem" | "wbMux" | "pcMux" | "system";
export type Stage = "fetch" | "decode" | "execute" | "memory" | "writeback";

/** A value travelling along a wire of the datapath. */
export interface Flow { from: Unit; to: Unit; value: number; label: string }

interface Base { stage: Stage; unit: Unit; flows: Flow[]; /** Plain-language description (English). */ text: string }

export interface Fields { opcode: number; rd: number; rs1: number; rs2: number; funct3: number; funct7: number }

export type DatapathEvent = Base & (
  | { kind: "fetch"; pc: number; word: number }
  | { kind: "pcIncrement"; pc: number; pcPlus4: number }
  | { kind: "decode"; fields: Fields; control: ControlSignals | null; mnemonic: string }
  | { kind: "regRead"; port: "rs1" | "rs2"; reg: number; value: number }
  | { kind: "immGen"; format: ImmType; imm: number }
  | { kind: "alu"; op: AluOp; a: number; b: number; result: number; zero: boolean }
  | { kind: "branchTarget"; pc: number; imm: number; target: number }
  | { kind: "branchDecision"; condition: string; taken: boolean }
  | { kind: "memRead"; addr: number; size: 1 | 2 | 4; signed: boolean; raw: number; value: number }
  | { kind: "memWrite"; addr: number; size: 1 | 2 | 4; value: number }
  | { kind: "writeback"; reg: number; value: number; source: "alu" | "mem" | "pc+4" | "system" }
  | { kind: "system"; number: number; result: number | null }
  | { kind: "unmodelled"; mnemonic: string }
  | { kind: "pcUpdate"; from: number; to: number; source: "pc+4" | "branch" | "jal" | "jalr" }
  | { kind: "trap"; trapKind: TrapRecord["kind"]; explanation: string }
);

const u32 = (v: number) => v >>> 0;
const hex = (v: number) => `0x${u32(v).toString(16).padStart(8, "0")}`;
const sext = (v: number, bits: number) => (v << (32 - bits)) >> (32 - bits);
/** A value as a student reads it: small numbers in decimal, addresses and bit patterns in hexadecimal. */
export const num = (v: number) => (Math.abs(v | 0) < 65536 ? String(v | 0) : hex(v));

/** The immediate generator: rebuilds the sign-extended immediate from the instruction bits. */
export function immGen(word: number, type: ImmType): number {
  const w = word | 0;
  switch (type) {
    case "I": return w >> 20;
    case "S": return ((w >> 25) << 5) | ((w >>> 7) & 0x1f);
    case "B": return ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 0x3f) << 5) | (((w >>> 8) & 0xf) << 1);
    case "U": return w & 0xfffff000;
    case "J": return ((w >> 31) << 20) | (w & 0xff000) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 0x3ff) << 1);
  }
}

export function fieldsOf(word: number): Fields {
  const w = u32(word);
  return { opcode: w & 0x7f, rd: (w >>> 7) & 31, rs1: (w >>> 15) & 31, rs2: (w >>> 20) & 31, funct3: (w >>> 12) & 7, funct7: w >>> 25 };
}

const SYSCALLS: Record<number, string> = { 63: "read", 64: "write", 93: "exit", 214: "brk" };
const FETCH_TRAPS = new Set(["instruction-access-fault", "instruction-address-misaligned"]);

class Builder {
  readonly events: DatapathEvent[] = [];
  constructor(readonly r: StepRecord) {}
  add(e: DatapathEvent): void { this.events.push(e); }
  reg(n: number): number { return n === 0 ? 0 : u32(this.r.regReads.find((x) => x.reg === n)?.value ?? 0); }
  trap(stage: Stage, unit: Unit): DatapathEvent[] {
    const t = this.r.trap!;
    this.add({ kind: "trap", stage, unit, flows: [], trapKind: t.kind, explanation: t.explanation, text: `The instruction does not complete: ${t.explanation}` });
    return this.events;
  }
}

/** Every datapath event for one executed (or trapped) instruction, in the order the hardware would see them. */
export function datapathEvents(r: StepRecord): DatapathEvent[] {
  const b = new Builder(r);
  const pc = u32(r.pc), word = u32(r.instrWord);
  if (r.trap && FETCH_TRAPS.has(r.trap.kind) && u32(r.trap.address) === pc) return b.trap("fetch", "imem");
  b.add({ kind: "fetch", stage: "fetch", unit: "imem", pc, word, flows: [{ from: "pc", to: "imem", value: pc, label: "pc" }, { from: "imem", to: "control", value: word, label: "instruction" }],
    text: `The instruction stored at ${hex(pc)} is read: ${hex(word)}.` });
  const pcPlus4 = u32(pc + 4);
  b.add({ kind: "pcIncrement", stage: "fetch", unit: "pcAdder", pc, pcPlus4, flows: [{ from: "pc", to: "pcAdder", value: pc, label: "pc" }], text: `In parallel, an adder computes pc + 4 = ${hex(pcPlus4)}.` });

  const fields = fieldsOf(word);
  const ctl = controlSignals(fields);
  b.add({ kind: "decode", stage: "decode", unit: "control", fields, control: ctl, mnemonic: r.instr.mnemonic, flows: [],
    text: ctl ? `The control unit reads the opcode ${fields.opcode.toString(2).padStart(7, "0")} (${ctl.instrClass}) and raises the control signals.`
      : `The opcode ${fields.opcode.toString(2).padStart(7, "0")} matches no known instruction.` });
  if (!ctl || r.trap?.kind === "illegal-instruction") return b.trap("decode", "control");
  if (ctl.instrClass === "system" || ctl.instrClass === "fence") return system(b, ctl, pcPlus4);
  return datapath(b, ctl, fields, pc, pcPlus4);
}

function system(b: Builder, ctl: ControlSignals, pcPlus4: number): DatapathEvent[] {
  const r = b.r, pc = u32(r.pc);
  if (r.instr.mnemonic !== "ecall") {
    const what = ctl.instrClass === "fence" ? "orders memory accesses; in a single-cycle processor it has no effect" : "belongs to machine mode, which this simple model does not include";
    b.add({ kind: "unmodelled", stage: "execute", unit: "control", mnemonic: r.instr.mnemonic, flows: [], text: `${r.instr.mnemonic} ${what}.` });
    if (r.trap) return b.trap("execute", "control");
    if (ctl.instrClass === "fence") b.add({ kind: "pcUpdate", stage: "writeback", unit: "pcMux", from: pc, to: pcPlus4, source: "pc+4", flows: [{ from: "pcAdder", to: "pc", value: pcPlus4, label: "pc + 4" }], text: `The pc moves to ${hex(pcPlus4)}.` });
    return b.events;
  }
  const number = r.syscall?.number ?? b.reg(17);
  const name = SYSCALLS[number] ?? `syscall ${number}`;
  const result = r.syscall?.result ?? null;
  b.add({ kind: "system", stage: "execute", unit: "system", number, result, flows: [{ from: "regfile", to: "system", value: number, label: "a7" }],
    text: `ecall: the processor hands control to the system, which serves the ${name} call (a7 = ${number}). This happens outside the datapath.` });
  if (r.trap) return b.trap("execute", "system");
  if (result !== null) {
    b.add({ kind: "writeback", stage: "writeback", unit: "regfile", reg: 10, value: u32(result), source: "system", flows: [{ from: "system", to: "regfile", value: u32(result), label: "a0" }],
      text: `The system leaves the result in a0 = ${num(result)}.` });
  }
  if (number === 93) return b.events; // exit: there is no next instruction
  b.add({ kind: "pcUpdate", stage: "writeback", unit: "pcMux", from: pc, to: pcPlus4, source: "pc+4", flows: [{ from: "pcAdder", to: "pc", value: pcPlus4, label: "pc + 4" }], text: `The program continues at ${hex(pcPlus4)}.` });
  return b.events;
}

function datapath(b: Builder, ctl: ControlSignals, f: Fields, pc: number, pcPlus4: number): DatapathEvent[] {
  const usesRs1 = ctl.aluSrcA === "rs1" && ctl.jump !== "jal";
  const usesRs2 = ctl.instrClass === "R" || ctl.instrClass === "branch" || ctl.instrClass === "store";
  const rs1 = b.reg(f.rs1), rs2 = b.reg(f.rs2);
  if (usesRs1) b.add({ kind: "regRead", stage: "decode", unit: "regfile", port: "rs1", reg: f.rs1, value: rs1, flows: [{ from: "regfile", to: "alu", value: rs1, label: `x${f.rs1}` }], text: `The register file delivers x${f.rs1} = ${num(rs1)}.` });
  if (usesRs2) b.add({ kind: "regRead", stage: "decode", unit: "regfile", port: "rs2", reg: f.rs2, value: rs2, flows: [{ from: "regfile", to: ctl.memWrite ? "dmem" : "alu", value: rs2, label: `x${f.rs2}` }], text: `The register file delivers x${f.rs2} = ${num(rs2)}.` });
  const imm = ctl.immType ? u32(immGen(b.r.instrWord, ctl.immType)) : 0;
  if (ctl.immType) {
    const to: Unit = ctl.branch || ctl.jump === "jal" ? "branchAdder" : "alu";
    b.add({ kind: "immGen", stage: "decode", unit: "immGen", format: ctl.immType, imm, flows: [{ from: "immGen", to, value: imm, label: "immediate" }], text: `The immediate generator rebuilds the ${ctl.immType}-type immediate: ${num(imm)}.` });
  }

  // Execute: jal does not use the ALU; everything else does.
  let result = 0;
  if (ctl.jump !== "jal") {
    const op = aluControl(ctl.aluOp, f.funct3, f.funct7);
    if (!op) return b.trap("execute", "alu");
    const a = ctl.aluSrcA === "pc" ? pc : ctl.aluSrcA === "zero" ? 0 : rs1;
    const bv = ctl.aluSrcB === "imm" ? imm : rs2;
    result = alu(op, a, bv);
    b.add({ kind: "alu", stage: "execute", unit: "alu", op, a, b: bv, result, zero: result === 0, flows: [{ from: "alu", to: ctl.memRead || ctl.memWrite ? "dmem" : ctl.branch ? "branchUnit" : ctl.jump === "jalr" ? "pcMux" : "wbMux", value: result, label: "result" }],
      text: `The ALU computes ${num(a)} ${ALU_SYMBOL[op]} ${num(bv)} = ${num(result)}.` });
  }
  let next = pcPlus4, source: "pc+4" | "branch" | "jal" | "jalr" = "pc+4";
  if (ctl.branch || ctl.jump === "jal") {
    const target = u32(pc + imm);
    b.add({ kind: "branchTarget", stage: "execute", unit: "branchAdder", pc, imm, target, flows: [{ from: "branchAdder", to: "pcMux", value: target, label: "target" }], text: `The branch adder computes pc + ${num(imm)} = ${hex(target)}.` });
    if (ctl.jump === "jal") { next = target; source = "jal"; }
    else {
      const condition = BRANCH_CONDITIONS[f.funct3] ?? "?";
      const taken = condition === "==" ? result === 0 : condition === "!=" ? result !== 0 : condition === "<" || condition === "<u" ? result === 1 : result === 0;
      b.add({ kind: "branchDecision", stage: "execute", unit: "branchUnit", condition, taken, flows: [{ from: "branchUnit", to: "pcMux", value: taken ? 1 : 0, label: taken ? "taken" : "not taken" }], text: `x${f.rs1} ${condition} x${f.rs2}? ${taken ? "Yes: the branch is taken" : "No: execution continues with the next instruction"}.` });
      if (taken) { next = target; source = "branch"; }
    }
  }
  if (ctl.jump === "jalr") { next = u32(result & ~1); source = "jalr"; }
  if (b.r.trap?.kind === "instruction-address-misaligned") return b.trap("execute", "pcMux");

  // Memory.
  let loaded = 0;
  if (ctl.memRead) {
    const size = ctl.memSize!, bits = size * 8;
    const raw = u32(b.r.memReads[0]?.value ?? 0);
    if (b.r.trap) return b.trap("memory", "dmem");
    loaded = u32(ctl.memSigned && size < 4 ? sext(raw, bits) : raw);
    b.add({ kind: "memRead", stage: "memory", unit: "dmem", addr: result, size, signed: ctl.memSigned, raw, value: loaded, flows: [{ from: "dmem", to: "wbMux", value: loaded, label: "loaded data" }],
      text: `Data memory reads ${size} byte${size > 1 ? "s" : ""} at ${hex(result)}: ${num(loaded)}${size < 4 ? (ctl.memSigned ? " (sign-extended)" : " (zero-extended)") : ""}.` });
  }
  if (ctl.memWrite) {
    const size = ctl.memSize!;
    const value = size === 4 ? rs2 : rs2 & ((1 << (size * 8)) - 1);
    if (b.r.trap) return b.trap("memory", "dmem");
    b.add({ kind: "memWrite", stage: "memory", unit: "dmem", addr: result, size, value, flows: [], text: `Data memory stores ${num(value)} (${size} byte${size > 1 ? "s" : ""}) at ${hex(result)}.` });
  }
  if (b.r.trap) return b.trap("writeback", "regfile");

  // Writeback and pc update.
  if (ctl.regWrite) {
    const value = ctl.memToReg === "mem" ? loaded : ctl.memToReg === "pc+4" ? pcPlus4 : result;
    const from: Unit = ctl.memToReg === "mem" ? "dmem" : ctl.memToReg === "pc+4" ? "pcAdder" : "alu";
    b.add({ kind: "writeback", stage: "writeback", unit: "regfile", reg: f.rd, value, source: ctl.memToReg, flows: [{ from, to: "wbMux", value, label: ctl.memToReg }, { from: "wbMux", to: "regfile", value, label: `x${f.rd}` }],
      text: f.rd === 0 ? "The result would go to x0, which is always 0: the write is discarded." : `x${f.rd} = ${num(value)} is written.` });
  }
  const from: Unit = source === "pc+4" ? "pcAdder" : source === "jalr" ? "alu" : "branchAdder";
  b.add({ kind: "pcUpdate", stage: "writeback", unit: "pcMux", from: pc, to: next, source, flows: [{ from, to: "pcMux", value: next, label: source }, { from: "pcMux", to: "pc", value: next, label: "pc" }],
    text: source === "pc+4" ? `The pc moves to the next instruction, ${hex(next)}.` : `The pc jumps to ${hex(next)}.` });
  return b.events;
}
