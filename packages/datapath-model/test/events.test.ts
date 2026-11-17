import { describe, expect, it } from "vitest";
import type { DecodedInstr, StepRecord, TrapRecord } from "@itm/trace";
import { alu, aluControl, controlSignals, datapathEvents, immGen, type DatapathEvent } from "../src/index";

// Encoders for the six formats (independent of the emulator's decoder).
const R = (f7: number, rs2: number, rs1: number, f3: number, rd: number, op: number) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const I = (imm: number, rs1: number, f3: number, rd: number, op: number) => (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const S = (imm: number, rs2: number, rs1: number, f3: number) => ((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 31) << 7) | 0x23) >>> 0;
const B = (imm: number, rs2: number, rs1: number, f3: number) =>
  ((((imm >> 12) & 1) << 31) | (((imm >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (((imm >> 1) & 0xf) << 8) | (((imm >> 11) & 1) << 7) | 0x63) >>> 0;
const U = (imm: number, rd: number, op: number) => ((imm & 0xfffff000) | (rd << 7) | op) >>> 0;
const J = (imm: number, rd: number) =>
  ((((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) | (((imm >> 12) & 0xff) << 12) | (rd << 7) | 0x6f) >>> 0;

function rec(word: number, mnemonic: string, extra: Partial<StepRecord> = {}): StepRecord {
  const instr: DecodedInstr = { mnemonic, format: "R", opcode: word & 0x7f, rd: null, rs1: null, rs2: null, funct3: null, funct7: null, imm: null };
  return {
    step: 0, pc: 0x10000, instrWord: word, instr, regReads: [], regWrites: [], memReads: [], memWrites: [], nextPc: 0x10004,
    branchTaken: null, sourceLoc: null, control: "none", syscall: null, trap: null, ...extra,
  };
}

const kinds = (ev: DatapathEvent[]) => ev.map((e) => e.kind);
const one = <K extends DatapathEvent["kind"]>(ev: DatapathEvent[], k: K) => ev.find((e) => e.kind === k) as Extract<DatapathEvent, { kind: K }>;

describe("control unit", () => {
  it("decodes every opcode class into the expected signals", () => {
    expect(controlSignals({ opcode: 0x33, funct3: 0 })).toMatchObject({ instrClass: "R", regWrite: true, aluSrcB: "rs2", aluOp: "10", memToReg: "alu" });
    expect(controlSignals({ opcode: 0x03, funct3: 4 })).toMatchObject({ instrClass: "load", memRead: true, memToReg: "mem", memSize: 1, memSigned: false });
    expect(controlSignals({ opcode: 0x23, funct3: 1 })).toMatchObject({ instrClass: "store", memWrite: true, regWrite: false, memSize: 2, immType: "S" });
    expect(controlSignals({ opcode: 0x63, funct3: 0 })).toMatchObject({ instrClass: "branch", branch: true, aluOp: "01", regWrite: false });
    expect(controlSignals({ opcode: 0x37, funct3: null })).toMatchObject({ instrClass: "lui", aluSrcA: "zero", aluSrcB: "imm", immType: "U" });
    expect(controlSignals({ opcode: 0x17, funct3: null })).toMatchObject({ instrClass: "auipc", aluSrcA: "pc" });
    expect(controlSignals({ opcode: 0x6f, funct3: null })).toMatchObject({ jump: "jal", memToReg: "pc+4" });
    expect(controlSignals({ opcode: 0x67, funct3: 0 })).toMatchObject({ jump: "jalr", memToReg: "pc+4", aluSrcB: "imm" });
    expect(controlSignals({ opcode: 0x7f, funct3: 0 })).toBeNull();
  });

  it("ALU control distinguishes sub, sra/srai, the M extension, and immediates that look like funct7", () => {
    expect(aluControl("10", 0, 0x20)).toBe("sub");
    expect(aluControl("11", 0, 0x20)).toBe("add"); // addi with imm[11:5] = 0x20 is still an add
    expect(aluControl("11", 5, 0x20)).toBe("sra");
    expect(aluControl("10", 5, 0x00)).toBe("srl");
    expect(aluControl("10", 4, 0x01)).toBe("div");
    expect(aluControl("01", 6, null)).toBe("sltu");
    expect(aluControl("01", 2, null)).toBeNull();
  });

  it("ALU follows RISC-V semantics, including division corner cases", () => {
    expect(alu("sub", 1, 2)).toBe(0xffffffff);
    expect(alu("sra", 0x80000000, 4)).toBe(0xf8000000);
    expect(alu("slt", 0xffffffff, 0)).toBe(1);
    expect(alu("sltu", 0xffffffff, 0)).toBe(0);
    expect(alu("mulh", 0xffffffff, 0xffffffff)).toBe(0);
    expect(alu("mulhu", 0xffffffff, 0xffffffff)).toBe(0xfffffffe);
    expect(alu("mulhsu", 0xffffffff, 2)).toBe(0xffffffff);
    expect(alu("div", 7, 0)).toBe(0xffffffff);
    expect(alu("div", 0x80000000, 0xffffffff)).toBe(0x80000000);
    expect(alu("rem", 0x80000000, 0xffffffff)).toBe(0);
    expect(alu("rem", 0xfffffff9, 2)).toBe(0xffffffff); // -7 % 2 = -1
    expect(alu("remu", 9, 0)).toBe(9);
    expect(alu("divu", 9, 2)).toBe(4);
  });

  it("the immediate generator rebuilds every format", () => {
    expect(immGen(I(-5, 1, 0, 2, 0x13), "I")).toBe(-5);
    expect(immGen(S(-12, 1, 2, 2), "S")).toBe(-12);
    expect(immGen(B(-8, 0, 10, 0), "B")).toBe(-8);
    expect(immGen(J(2048 + 16, 1), "J")).toBe(2064);
    expect(immGen(U(0x12345000, 10, 0x37), "U")).toBe(0x12345000);
  });
});

describe("datapath events per instruction class", () => {
  it("R: add reads two registers, the ALU adds, rd receives the result", () => {
    const ev = datapathEvents(rec(R(0, 12, 11, 0, 10, 0x33), "add", { regReads: [{ reg: 11, value: 5 }, { reg: 12, value: 0xfffffffe }] }));
    expect(kinds(ev)).toEqual(["fetch", "pcIncrement", "decode", "regRead", "regRead", "alu", "writeback", "pcUpdate"]);
    expect(one(ev, "alu")).toMatchObject({ op: "add", a: 5, b: 0xfffffffe, result: 3 });
    expect(one(ev, "writeback")).toMatchObject({ reg: 10, value: 3, source: "alu" });
    expect(one(ev, "pcUpdate")).toMatchObject({ to: 0x10004, source: "pc+4" });
    expect(ev.map((e) => e.stage)).toEqual(["fetch", "fetch", "decode", "decode", "decode", "execute", "writeback", "writeback"]);
    for (const e of ev) expect(e.text.length).toBeGreaterThan(10);
  });

  it("I: srai uses the immediate and an arithmetic shift", () => {
    const ev = datapathEvents(rec(I(0x400 | 4, 5, 5, 6, 0x13), "srai", { regReads: [{ reg: 5, value: 0x80000000 }] }));
    expect(one(ev, "immGen")).toMatchObject({ format: "I" });
    expect(one(ev, "alu")).toMatchObject({ op: "sra", result: 0xf8000000 });
    expect(one(ev, "writeback").value).toBe(0xf8000000);
  });

  it("load: lb computes the address, reads a byte and sign-extends it", () => {
    const ev = datapathEvents(rec(I(-4, 2, 0, 15, 0x03), "lb", { regReads: [{ reg: 2, value: 0x1000 }], memReads: [{ addr: 0xffc, size: 1, value: 0x80 }] }));
    expect(kinds(ev)).toEqual(["fetch", "pcIncrement", "decode", "regRead", "immGen", "alu", "memRead", "writeback", "pcUpdate"]);
    expect(one(ev, "alu").result).toBe(0xffc);
    expect(one(ev, "memRead")).toMatchObject({ addr: 0xffc, size: 1, signed: true, raw: 0x80, value: 0xffffff80 });
    expect(one(ev, "writeback")).toMatchObject({ reg: 15, value: 0xffffff80, source: "mem" });
  });

  it("load: lbu zero-extends", () => {
    const ev = datapathEvents(rec(I(0, 2, 4, 15, 0x03), "lbu", { regReads: [{ reg: 2, value: 0x1000 }], memReads: [{ addr: 0x1000, size: 1, value: 0x80 }] }));
    expect(one(ev, "writeback").value).toBe(0x80);
  });

  it("store: sb writes the low byte of rs2 and writes no register", () => {
    const ev = datapathEvents(rec(S(8, 7, 2, 0), "sb", { regReads: [{ reg: 2, value: 0x2000 }, { reg: 7, value: 0x1234 }] }));
    expect(kinds(ev)).toEqual(["fetch", "pcIncrement", "decode", "regRead", "regRead", "immGen", "alu", "memWrite", "pcUpdate"]);
    expect(one(ev, "memWrite")).toMatchObject({ addr: 0x2008, size: 1, value: 0x34 });
  });

  it("B: a taken beq jumps to pc + imm; a not-taken blt continues", () => {
    const taken = datapathEvents(rec(B(-8, 0, 10, 0), "beq", { regReads: [{ reg: 10, value: 0 }] }));
    expect(one(taken, "alu")).toMatchObject({ op: "sub", zero: true });
    expect(one(taken, "branchTarget").target).toBe(0x10000 - 8);
    expect(one(taken, "branchDecision")).toMatchObject({ condition: "==", taken: true });
    expect(one(taken, "pcUpdate")).toMatchObject({ to: 0xfff8, source: "branch" });
    const notTaken = datapathEvents(rec(B(16, 11, 10, 4), "blt", { regReads: [{ reg: 10, value: 5 }, { reg: 11, value: 0xffffffff }] }));
    expect(one(notTaken, "alu")).toMatchObject({ op: "slt", result: 0 });
    expect(one(notTaken, "branchDecision").taken).toBe(false);
    expect(one(notTaken, "pcUpdate").to).toBe(0x10004);
    expect(kinds(notTaken)).not.toContain("writeback");
  });

  it("U: lui passes the immediate through the ALU; auipc adds it to the pc", () => {
    const lui = datapathEvents(rec(U(0x12345000, 10, 0x37), "lui"));
    expect(kinds(lui)).not.toContain("regRead");
    expect(one(lui, "alu")).toMatchObject({ a: 0, b: 0x12345000, result: 0x12345000 });
    const auipc = datapathEvents(rec(U(0x1000, 3, 0x17), "auipc"));
    expect(one(auipc, "writeback").value).toBe(0x11000);
  });

  it("J: jal skips the ALU, writes pc + 4 to rd and jumps", () => {
    const ev = datapathEvents(rec(J(0x40, 1), "jal"));
    expect(kinds(ev)).toEqual(["fetch", "pcIncrement", "decode", "immGen", "branchTarget", "writeback", "pcUpdate"]);
    expect(one(ev, "writeback")).toMatchObject({ reg: 1, value: 0x10004, source: "pc+4" });
    expect(one(ev, "pcUpdate")).toMatchObject({ to: 0x10040, source: "jal" });
  });

  it("jalr: the ALU computes rs1 + imm and clears bit 0", () => {
    const ev = datapathEvents(rec(I(3, 1, 0, 0, 0x67), "jalr", { regReads: [{ reg: 1, value: 0x10100 }] }));
    expect(one(ev, "alu").result).toBe(0x10103);
    expect(one(ev, "pcUpdate")).toMatchObject({ to: 0x10102, source: "jalr" });
    expect(one(ev, "writeback").text).toMatch(/x0/);
  });

  it("M: div by zero gives -1, as the ISA specifies", () => {
    const ev = datapathEvents(rec(R(1, 6, 5, 4, 7, 0x33), "div", { regReads: [{ reg: 5, value: 42 }, { reg: 6, value: 0 }] }));
    expect(one(ev, "alu")).toMatchObject({ op: "div", result: 0xffffffff });
  });

  it("ecall: the system handles the call outside the datapath and may write a0", () => {
    const write = datapathEvents(rec(0x73, "ecall", { syscall: { number: 64, args: [1, 0, 3, 0, 0, 0], result: 3, io: null, unsupported: null, memWrite: null } }));
    expect(kinds(write)).toEqual(["fetch", "pcIncrement", "decode", "system", "writeback", "pcUpdate"]);
    expect(one(write, "system").text).toMatch(/write/);
    expect(one(write, "writeback")).toMatchObject({ reg: 10, value: 3, source: "system" });
    const exit = datapathEvents(rec(0x73, "ecall", { syscall: { number: 93, args: [0, 0, 0, 0, 0, 0], result: null, io: null, unsupported: null, memWrite: null } }));
    expect(kinds(exit)).toEqual(["fetch", "pcIncrement", "decode", "system"]);
  });

  it("fence and machine-mode instructions are reported as outside the model", () => {
    const fence = datapathEvents(rec(0x0000000f, "fence"));
    expect(one(fence, "unmodelled").text).toMatch(/has no effect/);
    expect(one(fence, "pcUpdate").to).toBe(0x10004);
    const csr = datapathEvents(rec(I(0x300, 0, 2, 5, 0x73), "csrrs"));
    expect(one(csr, "unmodelled").text).toMatch(/machine mode/);
  });
});

describe("traps stop the instruction at the unit that failed", () => {
  const trap = (kind: TrapRecord["kind"], address: number): TrapRecord => ({ kind, address, explanation: "explicación" });

  it("fetch fault", () => {
    const ev = datapathEvents(rec(0, "?", { trap: trap("instruction-access-fault", 0x10000) }));
    expect(kinds(ev)).toEqual(["trap"]);
  });

  it("illegal instruction", () => {
    const ev = datapathEvents(rec(0xffffffff, "?", { trap: trap("illegal-instruction", 0x10000) }));
    expect(kinds(ev)).toEqual(["fetch", "pcIncrement", "decode", "trap"]);
    expect(one(ev, "decode").control).toBeNull();
  });

  it("load from the null page: the address is computed, the memory access fails", () => {
    const ev = datapathEvents(rec(I(0, 10, 2, 5, 0x03), "lw", { regReads: [{ reg: 10, value: 0 }], trap: trap("load-access-fault", 0) }));
    expect(kinds(ev).slice(-2)).toEqual(["alu", "trap"]);
    expect(one(ev, "trap")).toMatchObject({ stage: "memory", unit: "dmem" });
  });

  it("store to read-only memory", () => {
    const ev = datapathEvents(rec(S(0, 5, 10, 2), "sw", { regReads: [{ reg: 10, value: 0x13000 }, { reg: 5, value: 1 }], trap: trap("store-access-fault", 0x13000) }));
    expect(one(ev, "trap").stage).toBe("memory");
    expect(kinds(ev)).not.toContain("memWrite");
  });

  it("jump to a misaligned address", () => {
    const ev = datapathEvents(rec(I(2, 1, 0, 0, 0x67), "jalr", { regReads: [{ reg: 1, value: 0x10000 }], trap: trap("instruction-address-misaligned", 0x10002) }));
    expect(one(ev, "trap").stage).toBe("execute");
    expect(kinds(ev)).not.toContain("pcUpdate");
  });

  it("an unsupported system call", () => {
    const ev = datapathEvents(rec(0x73, "ecall", {
      syscall: { number: 56, args: [0, 0, 0, 0, 0, 0], result: null, io: null, unsupported: { name: "openat", wouldDo: "abrir un fichero" }, memWrite: null },
      trap: trap("unsupported-syscall", 0x10000),
    }));
    expect(kinds(ev).slice(-2)).toEqual(["system", "trap"]);
  });
});
