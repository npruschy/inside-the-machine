import { describe, expect, it } from "vitest";
import { classify } from "../src/rv32im";
import { verifyElf } from "../src/verifier";
import { PF_R, PF_W, PF_X } from "@itm/binary";

/** Builds a minimal ELF32 RISC-V executable with one PT_LOAD segment holding `words`. */
function buildElf(words: number[], flags = PF_R | PF_X, machine = 243): Uint8Array {
  const phoff = 52;
  const dataOff = 0x1000;
  const out = new Uint8Array(dataOff + words.length * 4);
  const dv = new DataView(out.buffer);
  out.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1], 0);
  dv.setUint16(16, 2, true);
  dv.setUint16(18, machine, true);
  dv.setUint32(24, 0x10000, true);
  dv.setUint32(28, phoff, true);
  dv.setUint16(40, 52, true);
  dv.setUint16(42, 32, true);
  dv.setUint16(44, 1, true);
  dv.setUint16(46, 40, true);
  dv.setUint32(phoff, 1, true); // PT_LOAD
  dv.setUint32(phoff + 4, dataOff, true);
  dv.setUint32(phoff + 8, 0x10000, true);
  dv.setUint32(phoff + 16, words.length * 4, true);
  dv.setUint32(phoff + 20, words.length * 4, true);
  dv.setUint32(phoff + 24, flags, true);
  dv.setUint32(phoff + 28, 0x1000, true);
  words.forEach((w, i) => dv.setUint32(dataOff + i * 4, w, true));
  return out;
}

const ADDI = 0x00100513; // addi a0, zero, 1
const MUL = 0x02c58533; // mul a0, a1, a2
const ECALL = 0x00000073;

describe("classify", () => {
  it("accepts RV32I and M instructions", () => {
    expect(classify(ADDI)).toEqual({ ok: true, mnemonic: "addi" });
    expect(classify(MUL)).toEqual({ ok: true, mnemonic: "mul" });
    expect(classify(0x02c5c5b3)).toEqual({ ok: true, mnemonic: "div" });
    expect(classify(ECALL)).toEqual({ ok: true, mnemonic: "ecall" });
    expect(classify(0x00008067)).toEqual({ ok: true, mnemonic: "jalr" });
  });

  it("rejects compressed instructions", () => {
    const v = classify(0x00004501); // c.li a0, 0 in the low half
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/compressed/);
  });

  it("rejects CSR instructions", () => {
    const v = classify(0x30529073); // csrw mtvec, t0
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/CSR/);
  });

  it("rejects atomics, floating point and unknown opcodes", () => {
    expect(classify(0x0000a02f).ok).toBe(false); // amoadd.w
    expect(classify(0x00052087).ok).toBe(false); // flw
    expect(classify(0x00000007).ok).toBe(false); // opcode 0x07 (FP load)
    expect(classify(0x0000000b).ok).toBe(false); // custom-0
  });

  it("rejects privileged SYSTEM encodings other than ecall/ebreak", () => {
    expect(classify(0x30200073).ok).toBe(false); // mret
    expect(classify(0x10500073).ok).toBe(false); // wfi
  });

  it("rejects the all-zero word", () => {
    expect(classify(0).ok).toBe(false);
  });
});

describe("verifyElf", () => {
  it("passes a clean RV32IM segment", () => {
    const r = verifyElf(buildElf([ADDI, MUL, ECALL]));
    expect(r.ok).toBe(true);
    expect(r.instructionsChecked).toBe(3);
  });

  it("reports address and word of a CSR instruction", () => {
    const r = verifyElf(buildElf([ADDI, 0x30529073, ECALL]));
    expect(r.ok).toBe(false);
    const v = r.violations[0]!;
    expect(v.kind).toBe("instruction");
    expect(v.address).toBe(0x10004);
    expect(v.word).toBe(0x30529073);
    expect(v.message).toContain("CSR");
  });

  it("reports compressed instructions", () => {
    const r = verifyElf(buildElf([ADDI, 0x00004501]));
    expect(r.ok).toBe(false);
    expect(r.violations[0]!.message).toContain("compressed");
  });

  it("rejects a writable+executable segment", () => {
    const r = verifyElf(buildElf([ADDI], PF_R | PF_W | PF_X));
    expect(r.ok).toBe(false);
    expect(r.violations[0]?.message).toMatch(/writable and executable/);
  });

  it("does not inspect non-executable segments", () => {
    const bytes = buildElf([ADDI, 0xffffffff]);
    const v = new DataView(bytes.buffer);
    v.setUint16(44, 2, true);
    v.setUint32(52 + 16, 4, true);
    v.setUint32(84, 1, true);
    v.setUint32(88, 0x1004, true);
    v.setUint32(92, 0x11000, true);
    v.setUint32(100, 4, true);
    v.setUint32(104, 4, true);
    v.setUint32(108, PF_R | PF_W, true);
    const r = verifyElf(bytes);
    expect(r.ok).toBe(true);
    expect(r.instructionsChecked).toBe(1);
  });

  it("rejects a non-RISC-V ELF", () => {
    const r = verifyElf(buildElf([ADDI], PF_R | PF_X, 62));
    expect(r.ok).toBe(false);
    expect(r.violations[0]!.kind).toBe("format");
  });

  it("rejects garbage input with a clear message", () => {
    const r = verifyElf(new Uint8Array([1, 2, 3, 4]));
    expect(r.ok).toBe(false);
    expect(r.violations[0]!.message).toMatch(/not an ELF/);
  });
});
