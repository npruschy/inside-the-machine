import { describe, expect, it } from "vitest";
import { Machine } from "../src/machine";
import { DATA, REG, RODATA, TEXT, asm, buildElf, li, reg, runBody, runProgram } from "./asm";

const { t0, t1, t3 } = REG;

function trapOf(m: Machine) {
  expect(m.cpu.stop).toBe("trapped");
  return m.cpu.trap!;
}

describe("memory faults come with a plain-language explanation", () => {
  it("null pointer dereference", () => {
    const m = runProgram({ text: [asm.addi(t3, 0, 77), asm.lw(t0, 0, 0)] });
    const t = trapOf(m);
    expect(t.kind).toBe("load-access-fault");
    expect(t.tval).toBe(0);
    expect(t.explanation).toMatch(/[Nn]ull pointer/);
    expect(m.cpu.pc).toBe(TEXT + 4); // stopped at the faulting instruction
    expect(reg(m, t0)).toBe(0); // the load wrote nothing
    expect(reg(m, t3)).toBe(77);
  });
  it("small offset from null is still a null dereference", () => {
    const m = runProgram({ text: [asm.sw(0, 0, 8)] });
    expect(trapOf(m).kind).toBe("store-access-fault");
    expect(trapOf(m).explanation).toMatch(/[Nn]ull pointer/);
  });
  it("writing into code is refused", () => {
    const t = trapOf(runProgram({ text: [...li(t0, TEXT), asm.sw(0, t0, 0)] }));
    expect(t.kind).toBe("store-access-fault");
    expect(t.explanation).toMatch(/read-only/);
  });
  it("writing into read-only data is refused", () => {
    const t = trapOf(runProgram({ text: [...li(t0, RODATA), asm.sb(0, t0, 0)], rodata: [1, 2, 3] }));
    expect(t.kind).toBe("store-access-fault");
  });
  it("executing data is refused", () => {
    const t = trapOf(runProgram({ text: [...li(t0, DATA), asm.jalr(0, t0, 0)], data: [0, 0, 0, 0] }));
    expect(t.kind).toBe("instruction-access-fault");
    expect(t.explanation).toMatch(/execute data/);
  });
  it("the guard gap between heap and stack reports a probable overflow", () => {
    const m = runProgram({ text: [...li(t0, 0x00ef0000 + 16), asm.sw(0, t0, 0)] });
    const t = trapOf(m);
    expect(t.explanation).toMatch(/stack or heap overflow/);
  });
  it("unreserved heap space below the guard is plain unmapped memory", () => {
    const t = trapOf(runProgram({ text: [...li(t0, 0x00ef0000 - 16), asm.sw(0, t0, 0)] }));
    expect(t.explanation).toMatch(/unmapped/);
  });
  it("addresses above the 16 MiB memory are reported as outside memory", () => {
    const t = trapOf(runProgram({ text: [...li(t0, 0x02000000), asm.lw(t1, t0, 0)] }));
    expect(t.explanation).toMatch(/outside memory/);
  });
  it("unbounded recursion hits the guard", () => {
    const m = runProgram({ text: [asm.addi(REG.sp, REG.sp, -2048), asm.sw(0, REG.sp, 0), asm.jal(0, -8)] }, { maxSteps: 1_000_000 });
    const t = trapOf(m);
    expect(t.kind).toBe("store-access-fault");
    expect(t.explanation).toMatch(/overflow/);
  });
});

describe("alignment", () => {
  it("misaligned load traps by default (same as Spike without --misaligned)", () => {
    const t = trapOf(runProgram({ text: [...li(t0, DATA + 1), asm.lw(t1, t0, 0)], data: [1, 2, 3, 4, 5, 6, 7, 8] }));
    expect(t.kind).toBe("load-address-misaligned");
    expect(t.explanation).toMatch(/[Mm]isaligned/);
  });
  it("misaligned store traps and writes nothing", () => {
    const m = runProgram({ text: [...li(t0, DATA + 2), asm.sw(0, t0, 0)], data: [9, 9, 9, 9, 9, 9, 9, 9] });
    expect(trapOf(m).kind).toBe("store-address-misaligned");
    expect(m.mem.peek(DATA, 8)).toEqual(new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]));
  });
  it("misaligned halfword access traps too", () => {
    expect(trapOf(runProgram({ text: [...li(t0, DATA + 1), asm.lh(t1, t0, 0)], data: [0, 0, 0, 0] })).kind).toBe("load-address-misaligned");
  });
  it("the 'allow' policy performs the access byte by byte", () => {
    const m = runProgram({ text: [...li(t0, DATA + 1), asm.lw(t3, t0, 0), ...li(REG.a7, 93), asm.ecall()], data: [0, 0x11, 0x22, 0x33, 0x44, 0, 0, 0] }, { misaligned: "allow" });
    expect(m.cpu.stop).toBe("exited");
    expect(reg(m, t3)).toBe(0x44332211);
  });
  it("jumping to a non-multiple-of-4 target traps", () => {
    const t = trapOf(runProgram({ text: [...li(t0, TEXT + 10), asm.jalr(0, t0, 0)] }));
    expect(t.kind).toBe("instruction-address-misaligned");
    expect(t.tval).toBe(TEXT + 10);
  });
});

describe("illegal instructions", () => {
  const illegal = (word: number) => trapOf(runProgram({ text: [word] }));
  it("an all-zero word means executing empty memory", () => {
    const t = illegal(0);
    expect(t.kind).toBe("illegal-instruction");
    expect(t.explanation).toMatch(/empty memory/);
  });
  it("compressed instructions are explained", () => {
    expect(illegal(0x4501).explanation).toMatch(/compressed/);
  });
  it("floating-point instructions are explained as software routines", () => {
    expect(illegal(0x00052087).explanation).toMatch(/floating-point.*software/s);
  });
  it("atomics and unknown opcodes are rejected", () => {
    expect(illegal(0x0000a02f).explanation).toMatch(/atomic/);
    expect(illegal(0xffffffff).kind).toBe("illegal-instruction");
  });
  it("CSR and mret are not available to user programs", () => {
    expect(illegal(0x30529073).explanation).toMatch(/machine mode/);
    expect(illegal(0x30200073).kind).toBe("illegal-instruction");
  });
  it("fence.i is rejected outside the test harness", () => {
    expect(illegal(0x0000100f).kind).toBe("illegal-instruction");
  });
  it("invalid funct fields are rejected", () => {
    expect(illegal(0x40001033).kind).toBe("illegal-instruction"); // sll with funct7 = 0x20
    expect(illegal(0x00003063).kind).toBe("illegal-instruction"); // branch with funct3 = 2
  });
  it("ebreak stops with a breakpoint trap", () => {
    expect(trapOf(runProgram({ text: [asm.ebreak()] })).kind).toBe("breakpoint");
  });
});

describe("limits and loading", () => {
  it("stops at the instruction budget with a clear message", () => {
    const m = runProgram({ text: [asm.jal(0, 0)] }, { maxSteps: 1000 });
    expect(m.cpu.stop).toBe("step-limit");
    expect(m.cpu.trap!.explanation).toMatch(/1[.,]?000 instructions/);
    expect(m.cpu.steps).toBe(1000);
  });
  it("rejects a segment that is both writable and executable", () => {
    const elf = buildElf({ text: [asm.nop()] });
    new DataView(elf.buffer).setUint32(52 + 24, 7, true); // PF_R|PF_W|PF_X on the first segment
    expect(() => Machine.load(elf)).toThrow(/W\+X/);
  });
  it("rejects files that are not RISC-V ELF executables", () => {
    expect(() => Machine.load(new Uint8Array([1, 2, 3]))).toThrow(/ELF/);
    const elf = buildElf({ text: [asm.nop()] });
    new DataView(elf.buffer).setUint16(18, 62, true);
    expect(() => Machine.load(elf)).toThrow(/RISC-V/);
  });
  it("is deterministic: two runs give identical registers and memory", () => {
    const body = [...li(t0, 12345), asm.addi(t1, 0, 7), asm.mul(t3, t0, t1)];
    const a = runBody(body, { data: [1, 2, 3, 4] });
    const b = runBody(body, { data: [1, 2, 3, 4] });
    expect(Array.from(a.cpu.regs)).toEqual(Array.from(b.cpu.regs));
    expect(a.cpu.steps).toBe(b.cpu.steps);
  });
});
