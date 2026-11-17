import { describe, expect, it } from "vitest";
import { DATA, REG, asm, li, reg, runBody, sreg } from "./asm";

const { t0, t1, t2, t3, a1, a2 } = REG;

/** Runs `a op b` for a register-register instruction and returns rd as signed int32. */
function binop(op: (rd: number, a: number, b: number) => number, a: number, b: number): number {
  const m = runBody([...li(t0, a), ...li(t1, b), op(t2, t0, t1)]);
  expect(m.cpu.stop).toBe("exited");
  return sreg(m, t2);
}

describe("RV32I register-register", () => {
  it("add wraps at 32 bits", () => {
    expect(binop(asm.add, 0x7fffffff, 1)).toBe(-0x80000000);
    expect(binop(asm.add, -1, 1)).toBe(0);
  });
  it("sub wraps at 32 bits", () => {
    expect(binop(asm.sub, 0, 1)).toBe(-1);
    expect(binop(asm.sub, -0x80000000, 1)).toBe(0x7fffffff);
  });
  it("slt is signed, sltu is unsigned", () => {
    expect(binop(asm.slt, -1, 1)).toBe(1);
    expect(binop(asm.sltu, -1, 1)).toBe(0);
    expect(binop(asm.sltu, 1, -1)).toBe(1);
    expect(binop(asm.slt, 5, 5)).toBe(0);
  });
  it("logic operations", () => {
    expect(binop(asm.and, 0xf0f0, 0xff00)).toBe(0xf000);
    expect(binop(asm.or, 0xf0f0, 0x0f0f)).toBe(0xffff);
    expect(binop(asm.xor, 0xffff, 0x0ff0)).toBe(0xf00f);
  });
});

describe("shifts", () => {
  it("register shifts use only the low 5 bits of the amount", () => {
    expect(binop(asm.sll, 1, 32)).toBe(1); // 32 & 31 = 0
    expect(binop(asm.sll, 1, 33)).toBe(2);
    expect(binop(asm.sll, 1, 0xffffffe0 | 4)).toBe(16); // upper bits ignored
    expect(binop(asm.srl, 0x80000000 | 0, 63)).toBe(1); // 63 & 31 = 31
    expect(binop(asm.sra, -0x80000000, 63)).toBe(-1);
  });
  it("srl is logical, sra is arithmetic", () => {
    expect(binop(asm.srl, -2, 1)).toBe(0x7fffffff);
    expect(binop(asm.sra, -2, 1)).toBe(-1);
    expect(binop(asm.sra, 0x7ffffffe, 1)).toBe(0x3fffffff);
  });
  it("immediate shifts reach the maximum amount 31", () => {
    const m = runBody([...li(t0, -1), asm.slli(t1, t0, 31), asm.srli(t2, t0, 31), asm.srai(t3, t0, 31)]);
    expect(reg(m, t1)).toBe(0x80000000);
    expect(reg(m, t2)).toBe(1);
    expect(sreg(m, t3)).toBe(-1);
  });
});

describe("immediates", () => {
  it("addi sign-extends the 12-bit immediate", () => {
    expect(sreg(runBody([asm.addi(t0, 0, -1)]), t0)).toBe(-1);
    expect(sreg(runBody([asm.addi(t0, 0, 2047)]), t0)).toBe(2047);
    expect(sreg(runBody([asm.addi(t0, 0, -2048)]), t0)).toBe(-2048);
  });
  it("sltiu compares the sign-extended immediate as unsigned", () => {
    expect(reg(runBody([asm.addi(t0, 0, 5), asm.sltiu(t1, t0, -1)]), t1)).toBe(1); // 5 < 0xffffffff
    expect(reg(runBody([asm.addi(t0, 0, 5), asm.slti(t1, t0, -1)]), t1)).toBe(0); // 5 < -1 is false
  });
  it("andi/ori/xori sign-extend", () => {
    expect(reg(runBody([...li(t0, 0x12345678), asm.andi(t1, t0, -1)]), t1)).toBe(0x12345678);
    expect(reg(runBody([asm.ori(t1, 0, -1)]), t1)).toBe(0xffffffff);
    expect(reg(runBody([...li(t0, 0xffff), asm.xori(t1, t0, -1)]), t1)).toBe(0xffff0000);
  });
  it("lui and auipc", () => {
    expect(reg(runBody([asm.lui(t0, 0xabcde)]), t0)).toBe(0xabcde000);
    expect(reg(runBody([asm.auipc(t0, 1)]), t0)).toBe(0x10000 + 0x1000);
  });
  it("li builds arbitrary 32-bit constants, including those needing carry from the low half", () => {
    for (const v of [0, 1, -1, 2047, 2048, -2048, -2049, 0x7ff, 0x800, 0x12345fff, 0xfffff800, 0x80000000, 0xdeadbeef]) {
      expect(reg(runBody(li(t0, v)), t0)).toBe(v >>> 0);
    }
  });
});

describe("x0 is hardwired to zero", () => {
  it("ignores writes from ALU, load and jump instructions", () => {
    const m = runBody([
      asm.addi(0, 0, 5), ...li(t0, DATA), asm.lw(0, t0, 0), asm.jal(0, 4), asm.add(t1, 0, 0),
    ], { data: [0xff, 0xff, 0xff, 0xff] });
    expect(reg(m, 0)).toBe(0);
    expect(reg(m, t1)).toBe(0);
  });
});

describe("M extension", () => {
  it("mul keeps the low 32 bits", () => {
    expect(binop(asm.mul, 0x10000, 0x10000)).toBe(0);
    expect(binop(asm.mul, -3, 7)).toBe(-21);
    expect(binop(asm.mul, 0x7fffffff, 2)).toBe(-2);
  });
  it("mulh / mulhu / mulhsu high halves", () => {
    expect(binop(asm.mulh, -1, -1)).toBe(0); // (-1)*(-1) = 1, high = 0
    expect(binop(asm.mulh, 0x7fffffff, 0x7fffffff)).toBe(0x3fffffff);
    expect(binop(asm.mulh, -0x80000000, -0x80000000)).toBe(0x40000000);
    expect(binop(asm.mulhu, -1, -1)).toBe(-2); // 0xffffffff * 0xffffffff >> 32 = 0xfffffffe
    expect(binop(asm.mulhu, 0x80000000 | 0, 2)).toBe(1);
    expect(binop(asm.mulhsu, -1, -1)).toBe(-1); // -1 * 0xffffffff = -0xffffffff, high = -1
    expect(binop(asm.mulhsu, -1, 1)).toBe(-1);
    expect(binop(asm.mulhsu, 2, 0x80000000 | 0)).toBe(1);
  });
  it("division by zero does not trap: div/divu give all ones, rem/remu give the dividend", () => {
    expect(binop(asm.div, 7, 0)).toBe(-1);
    expect(binop(asm.divu, 7, 0)).toBe(-1);
    expect(binop(asm.rem, 7, 0)).toBe(7);
    expect(binop(asm.remu, 7, 0)).toBe(7);
    expect(binop(asm.rem, -7, 0)).toBe(-7);
    expect(binop(asm.div, 0, 0)).toBe(-1);
  });
  it("INT_MIN / -1 overflows to INT_MIN with remainder 0", () => {
    expect(binop(asm.div, -0x80000000, -1)).toBe(-0x80000000);
    expect(binop(asm.rem, -0x80000000, -1)).toBe(0);
  });
  it("signed division truncates toward zero; remainder takes the dividend's sign", () => {
    expect(binop(asm.div, -7, 2)).toBe(-3);
    expect(binop(asm.rem, -7, 2)).toBe(-1);
    expect(binop(asm.div, 7, -2)).toBe(-3);
    expect(binop(asm.rem, 7, -2)).toBe(1);
  });
  it("unsigned division treats operands as unsigned", () => {
    expect(binop(asm.divu, -1, 2)).toBe(0x7fffffff);
    expect(binop(asm.remu, -1, 10)).toBe(5); // 4294967295 % 10
  });
});

describe("loads and stores", () => {
  const bytes = [0x80, 0xff, 0x34, 0x12, 0x78, 0x56, 0xbc, 0x9a];
  it("lb/lh sign-extend, lbu/lhu zero-extend", () => {
    const m = runBody([
      ...li(t0, DATA), asm.lb(t3, t0, 0), asm.lbu(a1, t0, 0), asm.lh(a2, t0, 0), asm.lhu(t1, t0, 0), asm.lw(t2, t0, 4),
    ], { data: bytes });
    expect(sreg(m, t3)).toBe(-128);
    expect(reg(m, a1)).toBe(0x80);
    expect(sreg(m, a2)).toBe(-128); // 0xff80 sign-extended
    expect(reg(m, t1)).toBe(0xff80);
    expect(reg(m, t2)).toBe(0x9abc5678);
  });
  it("stores write only the requested width, little-endian", () => {
    const m = runBody([
      ...li(t0, DATA), ...li(t1, 0xaabbccdd), asm.sw(t1, t0, 0), asm.sb(0, t0, 1), asm.sh(t1, t0, 4), asm.lw(t3, t0, 0), asm.lw(a1, t0, 4),
    ], { bss: 16 });
    expect(reg(m, t3)).toBe(0xaabb00dd);
    expect(reg(m, a1)).toBe(0x0000ccdd);
  });
  it("negative offsets address backwards", () => {
    const m = runBody([...li(t0, DATA + 4), asm.lw(t3, t0, -4)], { data: [1, 0, 0, 0, 2, 0, 0, 0] });
    expect(reg(m, t3)).toBe(1);
  });
});

describe("control flow", () => {
  it("branches: taken skips the next instruction, not taken falls through", () => {
    const run = (br: number) => runBody([asm.addi(t3, 0, 1), br, asm.addi(t3, 0, 2)]);
    expect(reg(run(asm.beq(0, 0, 8)), t3)).toBe(1);
    expect(reg(run(asm.bne(0, 0, 8)), t3)).toBe(2);
  });
  it("signed and unsigned comparisons differ for negative numbers", () => {
    const cmp = (b: (x: number, y: number, o: number) => number) =>
      reg(runBody([...li(t0, -1), asm.addi(t1, 0, 1), asm.addi(t3, 0, 1), b(t0, t1, 8), asm.addi(t3, 0, 2)]), t3);
    expect(cmp(asm.blt)).toBe(1);   // -1 < 1 signed: taken
    expect(cmp(asm.bltu)).toBe(2);  // 0xffffffff < 1 unsigned: not taken
    expect(cmp(asm.bge)).toBe(2);
    expect(cmp(asm.bgeu)).toBe(1);
  });
  it("backward branch forms a loop", () => {
    // t0 counts down from 5; t3 accumulates 5+4+3+2+1
    const m = runBody([asm.addi(t0, 0, 5), asm.add(t3, t3, t0), asm.addi(t0, t0, -1), asm.bne(t0, 0, -8)]);
    expect(reg(m, t3)).toBe(15);
  });
  it("jal links the return address; jalr clears bit 0 of the target", () => {
    const m = runBody([asm.jal(REG.ra, 8), asm.addi(t3, 0, 99), asm.addi(a1, 0, 7)]);
    expect(reg(m, REG.ra)).toBe(0x10004);
    expect(reg(m, t3)).toBe(0);
    expect(reg(m, a1)).toBe(7);
    const j = runBody([...li(t0, 0x10000 + 16 + 1), asm.jalr(REG.ra, t0, 0), asm.addi(t3, 0, 99), asm.addi(a1, 0, 5)]);
    expect(reg(j, a1)).toBe(5);
  });
  it("jalr with rd == rs1 reads the target before writing the link", () => {
    const m = runBody([...li(t0, 0x10000 + 16), asm.jalr(t0, t0, 0), asm.addi(t3, 0, 99), asm.addi(a1, 0, 3)]);
    expect(reg(m, a1)).toBe(3);
    expect(reg(m, t0)).toBe(0x10000 + 12);
  });
  it("fence is a no-op", () => {
    expect(runBody([asm.fence()]).cpu.stop).toBe("exited");
  });
});
