import { describe, expect, it } from "vitest";
import { decode, regName } from "../src/decode";
import { asm } from "./asm";

describe("decode: fields per encoding format", () => {
  it("R-type", () => {
    const d = decode(asm.sub(3, 4, 5))!;
    expect(d).toMatchObject({ mnemonic: "sub", format: "R", opcode: 0x33, rd: 3, rs1: 4, rs2: 5, funct3: 0, funct7: 0x20, imm: null });
    expect(decode(asm.mulhsu(1, 2, 3))).toMatchObject({ mnemonic: "mulhsu", funct7: 1, funct3: 2 });
  });
  it("I-type with negative immediates", () => {
    expect(decode(asm.addi(1, 2, -5))).toMatchObject({ mnemonic: "addi", format: "I", rd: 1, rs1: 2, rs2: null, imm: -5, funct7: null });
    expect(decode(asm.lw(7, 8, -2048))).toMatchObject({ mnemonic: "lw", imm: -2048 });
    expect(decode(asm.jalr(0, 1, 4))).toMatchObject({ mnemonic: "jalr", imm: 4 });
  });
  it("shifts carry the shift amount as immediate and tell srai from srli", () => {
    expect(decode(asm.slli(1, 1, 31))).toMatchObject({ mnemonic: "slli", imm: 31 });
    expect(decode(asm.srli(1, 1, 7))).toMatchObject({ mnemonic: "srli", imm: 7 });
    expect(decode(asm.srai(1, 1, 7))).toMatchObject({ mnemonic: "srai", imm: 7 });
  });
  it("S-type reassembles the split immediate", () => {
    expect(decode(asm.sw(5, 6, -4))).toMatchObject({ mnemonic: "sw", format: "S", rs1: 6, rs2: 5, rd: null, imm: -4 });
    expect(decode(asm.sb(1, 2, 2047))).toMatchObject({ mnemonic: "sb", imm: 2047 });
    expect(decode(asm.sh(1, 2, 33))).toMatchObject({ mnemonic: "sh", imm: 33 });
  });
  it("B-type reassembles the scrambled branch offset", () => {
    expect(decode(asm.beq(1, 2, 8))).toMatchObject({ mnemonic: "beq", format: "B", rs1: 1, rs2: 2, imm: 8 });
    expect(decode(asm.bne(1, 2, -8))).toMatchObject({ mnemonic: "bne", imm: -8 });
    expect(decode(asm.bgeu(1, 2, 4094))).toMatchObject({ mnemonic: "bgeu", imm: 4094 });
    expect(decode(asm.blt(1, 2, -4096))).toMatchObject({ mnemonic: "blt", imm: -4096 });
  });
  it("U-type keeps the upper 20 bits", () => {
    expect(decode(asm.lui(5, 0xabcde))).toMatchObject({ mnemonic: "lui", format: "U", rd: 5, funct3: null, imm: 0xabcde000 | 0 });
    expect(decode(asm.auipc(5, 1))).toMatchObject({ mnemonic: "auipc", imm: 0x1000 });
  });
  it("J-type reassembles the scrambled jump offset", () => {
    expect(decode(asm.jal(1, 2048))).toMatchObject({ mnemonic: "jal", format: "J", rd: 1, imm: 2048 });
    expect(decode(asm.jal(0, -4))).toMatchObject({ mnemonic: "jal", imm: -4 });
    expect(decode(asm.jal(1, 1048574))).toMatchObject({ imm: 1048574 });
    expect(decode(asm.jal(1, -1048576))).toMatchObject({ imm: -1048576 });
  });
});

describe("decode: system and rejected encodings", () => {
  it("ecall, ebreak, fence", () => {
    expect(decode(asm.ecall())?.mnemonic).toBe("ecall");
    expect(decode(asm.ebreak())?.mnemonic).toBe("ebreak");
    expect(decode(asm.fence())?.mnemonic).toBe("fence");
  });
  it("test-harness encodings: mret, fence.i and the CSR family", () => {
    expect(decode(0x30200073)?.mnemonic).toBe("mret");
    expect(decode(0x0000100f)?.mnemonic).toBe("fence.i");
    expect(decode(0x30529073)).toMatchObject({ mnemonic: "csrrw", imm: 0x305 });
    expect(decode(0x3052a073)?.mnemonic).toBe("csrrs");
    expect(decode(0x3052b073)?.mnemonic).toBe("csrrc");
    expect(decode(0x3052d073)?.mnemonic).toBe("csrrwi");
  });
  it("returns null for compressed, atomic, FP and malformed words", () => {
    for (const w of [0, 0x4501, 0x0000a02f, 0x00052087, 0xffffffff, 0x40001033, 0x00003063, 0x00002067, 0x00003003, 0x00003023, 0x00000073 | (4 << 12), 0x10500073]) {
      expect(decode(w), `0x${w.toString(16)}`).toBeNull();
    }
    expect(decode(0x00003033 | (0x7f << 25))).toBeNull(); // R-type with an unknown funct7
    expect(decode(0x00005013 | (0x10 << 25))).toBeNull(); // shift with a bad funct7
  });
  it("register ABI names", () => {
    expect([0, 1, 2, 10, 17, 31].map(regName)).toEqual(["zero", "ra", "sp", "a0", "a7", "t6"]);
  });
});
