import { describe, expect, it } from "vitest";
import type { InstrFormat } from "@itm/trace";
import { encodingFields, formatByte, formatWord, hex32 } from "../src/index";

describe("instruction encoding fields", () => {
  it("cover the 32 bits of every format and reassemble the word", () => {
    // addi a0, a0, -1 (I); add a0, a1, a2 (R); sw ra, 12(sp) (S); beq a0, zero, -8 (B); lui a0, 0x12345 (U); jal ra, 16 (J)
    const cases: [number, InstrFormat, Record<string, number>][] = [
      [0xfff50513, "I", { rd: 10, rs1: 10, opcode: 0x13 }],
      [0x00c58533, "R", { rd: 10, rs1: 11, rs2: 12, opcode: 0x33 }],
      [0x00112623, "S", { rs1: 2, rs2: 1, opcode: 0x23 }],
      [0xfe050ce3, "B", { rs1: 10, rs2: 0, opcode: 0x63 }],
      [0x12345537, "U", { rd: 10, opcode: 0x37 }],
      [0x010000ef, "J", { rd: 1, opcode: 0x6f }],
    ];
    for (const [w, format, regs] of cases) {
      const fields = encodingFields(w, format);
      expect(fields[0]!.hi).toBe(31);
      expect(fields.at(-1)!.lo).toBe(0);
      for (let i = 1; i < fields.length; i++) expect(fields[i]!.hi).toBe(fields[i - 1]!.lo - 1);
      expect(parseInt(fields.map((f) => f.bits).join(""), 2) >>> 0).toBe(w >>> 0);
      for (const [k, v] of Object.entries(regs)) expect(fields.find((f) => f.kind === k)!.value).toBe(v);
    }
  });

  it("labels the scrambled immediate pieces of B and J", () => {
    expect(encodingFields(0xfe050ce3, "B").map((f) => f.label)).toEqual(["imm[12|10:5]", "rs2", "rs1", "funct3", "imm[4:1|11]", "opcode"]);
    expect(encodingFields(0x010000ef, "J")[0]!.label).toBe("imm[20|10:1|11|19:12]");
  });
});

describe("number formatting", () => {
  it("words and bytes in hex, signed decimal and binary", () => {
    expect(hex32(-1)).toBe("0xffffffff");
    expect(formatWord(0xfffffffe, "dec")).toBe("-2");
    expect(formatWord(5, "bin")).toBe("00000000 00000000 00000000 00000101");
    expect(formatByte(10, "hex")).toBe("0a");
    expect(formatByte(10, "bin")).toBe("00001010");
  });
});
