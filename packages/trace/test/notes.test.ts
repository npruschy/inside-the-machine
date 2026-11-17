import { describe, expect, it } from "vitest";
import { didacticNotes } from "../src/notes";
import type { StepRecord } from "../src/schema";

function rec(mnemonic: string, rs1: number, rs2: number | null, out: number, imm: number | null = null, extra: Partial<StepRecord> = {}): StepRecord {
  return {
    step: 0, pc: 0x10000, instrWord: 0, nextPc: 0x10004, branchTaken: null, sourceLoc: null, control: "none", syscall: null, trap: null, memReads: [], memWrites: [],
    instr: { mnemonic, format: imm === null ? "R" : "I", opcode: 0x33, rd: 10, rs1: 11, rs2: rs2 === null ? null : 12, funct3: 0, funct7: 0, imm },
    regReads: [{ reg: 11, value: rs1 >>> 0 }, ...(rs2 === null ? [] : [{ reg: 12, value: rs2 >>> 0 }])],
    regWrites: [{ reg: 10, old: 0, new: out >>> 0 }],
    ...extra,
  };
}

describe("didactic notes", () => {
  it("division and remainder by zero", () => {
    expect(didacticNotes(rec("div", 7, 0, -1))[0]!.text).toMatch(/returns all bits set to 1 \(-1\)/);
    expect(didacticNotes(rec("divu", 7, 0, -1))[0]!.text).toMatch(/0xffffffff/);
    expect(didacticNotes(rec("rem", -7, 0, -7))[0]!.text).toMatch(/returns the dividend \(-7\)/);
  });
  it("INT_MIN / -1", () => {
    expect(didacticNotes(rec("div", -2147483648, -1, -2147483648)).map((n) => n.kind)).toEqual(["division-overflow"]);
  });
  it("shift amounts above 31 are masked", () => {
    expect(didacticNotes(rec("sll", 1, 33, 2))[0]!.text).toMatch(/33 becomes 1/);
    expect(didacticNotes(rec("sll", 1, 3, 8))).toEqual([]);
  });
  it("signed overflow wraps around", () => {
    expect(didacticNotes(rec("add", 2147483647, 1, -2147483648))[0]!.kind).toBe("wraparound");
    expect(didacticNotes(rec("addi", 2147483647, null, -2147483648, 1))[0]!.kind).toBe("wraparound");
    expect(didacticNotes(rec("add", 2, 3, 5))).toEqual([]);
  });
  it("a jump to itself is an infinite loop", () => {
    const r = rec("jal", 0, null, 0, 0, { nextPc: 0x10000 });
    r.instr.rd = 0;
    r.regWrites = [];
    expect(didacticNotes(r).map((n) => n.kind)).toEqual(["self-loop"]);
  });
});
