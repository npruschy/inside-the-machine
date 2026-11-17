import { describe, expect, it } from "vitest";
import { Machine } from "../src/machine";
import { DATA, REG, TEXT, asm, buildElf, li } from "./asm";

const { t0, t1, t2 } = REG;

/** Loads a program with tracing on and returns a function that executes one instruction. */
function tracer(text: number[], data?: number[]): { m: Machine; next: () => Machine["cpu"]["info"] } {
  const m = Machine.load(buildElf({ text, data, bss: data ? 0 : undefined }), { maxSteps: 1000 });
  m.cpu.tracing = true;
  return { m, next: () => { m.step(); return { ...m.cpu.info }; } };
}

describe("StepInfo (what the trace recorder reads after each instruction)", () => {
  it("register write: old value, new value, next pc", () => {
    const { next } = tracer([asm.addi(t0, 0, 5), asm.addi(t0, t0, 3)]);
    expect(next()).toMatchObject({ pc: TEXT, nextPc: TEXT + 4, rd: t0, rdOld: 0, rdNew: 5, branchTaken: -1, memReadAddr: -1, memWriteAddr: -1, trap: null });
    expect(next()).toMatchObject({ pc: TEXT + 4, rd: t0, rdOld: 5, rdNew: 8, rs1Value: 5 });
  });
  it("source register values are captured before the instruction executes", () => {
    const { next } = tracer([asm.addi(t0, 0, 6), asm.addi(t1, 0, 7), asm.add(t0, t0, t1)]);
    next(); next();
    expect(next()).toMatchObject({ rs1Value: 6, rs2Value: 7, rdOld: 6, rdNew: 13 });
  });
  it("a write to x0 is reported with rd = 0 and no change", () => {
    const { next } = tracer([asm.addi(0, 0, 9)]);
    expect(next()).toMatchObject({ rd: 0, rdOld: 0, rdNew: 0 });
  });
  it("loads report address, size and the zero-extended memory value", () => {
    const { next } = tracer([...li(t0, DATA), asm.lb(t1, t0, 0), asm.lh(t1, t0, 0), asm.lw(t1, t0, 0)], [0x80, 0xff, 0x00, 0x80]);
    next(); next();
    expect(next()).toMatchObject({ memReadAddr: DATA, memReadSize: 1, memReadValue: 0x80, rdNew: 0xffffff80 });
    expect(next()).toMatchObject({ memReadSize: 2, memReadValue: 0xff80, rdNew: 0xffffff80 });
    expect(next()).toMatchObject({ memReadSize: 4, memReadValue: 0x8000ff80 });
  });
  it("stores report the old and new memory contents", () => {
    const { next } = tracer([...li(t0, DATA), ...li(t1, 0xaabbccdd), asm.sw(t1, t0, 0), asm.sh(0, t0, 2), asm.sb(t1, t0, 1)], [1, 2, 3, 4]);
    for (let i = 0; i < 4; i++) next(); // two li (lui+addi each)
    expect(next()).toMatchObject({ memWriteAddr: DATA, memWriteSize: 4, memWriteOld: 0x04030201, memWriteNew: 0xaabbccdd });
    expect(next()).toMatchObject({ memWriteAddr: DATA + 2, memWriteSize: 2, memWriteOld: 0xaabb, memWriteNew: 0 });
    expect(next()).toMatchObject({ memWriteAddr: DATA + 1, memWriteSize: 1, memWriteOld: 0xcc, memWriteNew: 0xdd });
  });
  it("branches report whether they were taken and the resulting next pc", () => {
    const { next } = tracer([asm.beq(0, 0, 8), asm.nop(), asm.bne(0, 0, 8), asm.nop()]);
    expect(next()).toMatchObject({ branchTaken: 1, nextPc: TEXT + 8 });
    expect(next()).toMatchObject({ pc: TEXT + 8, branchTaken: 0, nextPc: TEXT + 12 });
  });
  it("jal and jalr report the link register and target", () => {
    const { next } = tracer([asm.jal(REG.ra, 8), asm.nop(), ...li(t0, TEXT + 16), asm.jalr(REG.ra, t0, 0), asm.nop(), asm.nop()]);
    expect(next()).toMatchObject({ nextPc: TEXT + 8, rd: REG.ra, rdNew: TEXT + 4 });
    next(); // lui/addi of li
    next();
    expect(next()).toMatchObject({ nextPc: TEXT + 16, rdNew: TEXT + 20 });
  });
  it("a trapping instruction carries the trap and leaves pc unchanged", () => {
    const { m, next } = tracer([asm.lw(t0, 0, 0)]);
    const info = next();
    expect(info.trap?.kind).toBe("load-access-fault");
    expect(info.nextPc).toBe(TEXT);
    expect(m.cpu.stop).toBe("trapped");
  });
  it("info is reset between instructions", () => {
    const { next } = tracer([...li(t0, DATA), asm.sw(0, t0, 0), asm.nop()], [0, 0, 0, 0]);
    next(); next(); next(); // li (2 instructions) and the store
    expect(next()).toMatchObject({ memWriteAddr: -1, memReadAddr: -1, branchTaken: -1 });
  });
  it("tracing does not change execution results", () => {
    const text = [...li(t0, 123456), asm.addi(t1, 0, 7), asm.mul(t2, t0, t1), ...li(REG.a7, 93), asm.ecall()];
    const plain = Machine.load(buildElf({ text })); plain.run(100);
    const traced = Machine.load(buildElf({ text })); traced.cpu.tracing = true; traced.run(100);
    expect(Array.from(traced.cpu.regs)).toEqual(Array.from(plain.cpu.regs));
    expect(traced.cpu.steps).toBe(plain.cpu.steps);
  });
  it("the execution trap flow is identical with and without tracing", () => {
    const text = [asm.lw(t0, 0, 0)];
    const a = Machine.load(buildElf({ text })); a.run(10);
    const b = Machine.load(buildElf({ text })); b.cpu.tracing = true; b.run(10);
    expect(b.cpu.trap?.explanation).toBe(a.cpu.trap?.explanation);
  });
});
