import { describe, expect, it } from "vitest";
import { Machine } from "../src/machine";
import { DATA, REG, RODATA, asm, buildElf, exitWith, li, reg, runProgram, sreg } from "./asm";

const { a1, a2, a7, t0, t3 } = REG;
const sys = (n: number): number[] => [...li(a7, n), asm.ecall()];
const text = (s: string): number[] => Array.from(new TextEncoder().encode(s));

function withOutput(m: Machine): { out: string[]; err: string[] } {
  const res = { out: [] as string[], err: [] as string[] };
  m.onOutput = (fd, b) => (fd === 1 ? res.out : res.err).push(new TextDecoder().decode(b));
  return res;
}

function load(spec: Parameters<typeof buildElf>[0], cfg = {}): Machine {
  return Machine.load(buildElf(spec), cfg);
}

describe("write (64)", () => {
  const prog = (fd: number, len: number) => ({
    text: [...li(REG.a0, fd), ...li(a1, RODATA), ...li(a2, len), ...sys(64), asm.addi(t3, REG.a0, 0), ...exitWith(0)],
    rodata: text("hello\n"),
  });
  it("fd 1 reaches stdout and returns the byte count", () => {
    const m = load(prog(1, 6)); const o = withOutput(m);
    m.run(1000);
    expect(o.out.join("")).toBe("hello\n");
    expect(reg(m, t3)).toBe(6);
    expect(m.cpu.stop).toBe("exited");
  });
  it("fd 2 reaches stderr", () => {
    const m = load(prog(2, 3)); const o = withOutput(m);
    m.run(1000);
    expect(o.err.join("")).toBe("hel");
    expect(o.out).toEqual([]);
  });
  it("any other fd returns -EBADF and writes nothing", () => {
    const m = load(prog(5, 6)); const o = withOutput(m);
    m.run(1000);
    expect(sreg(m, t3)).toBe(-9);
    expect(o.out).toEqual([]);
  });
  it("an unreadable buffer returns -EFAULT instead of crashing the emulator", () => {
    const m = load({ text: [...li(REG.a0, 1), ...li(a1, 0x500), ...li(a2, 4), ...sys(64), asm.addi(t3, REG.a0, 0), ...exitWith(0)] });
    m.run(1000);
    expect(sreg(m, t3)).toBe(-14);
  });
  it("records the bytes that crossed the boundary", () => {
    const m = load(prog(1, 2));
    let rec: Machine["lastSyscall"] = null;
    for (let i = 0; i < 100 && m.cpu.stop === "running"; i++) { m.step(); if (m.lastSyscall?.number === 64) { rec = m.lastSyscall; break; } }
    expect(rec?.io).toEqual({ direction: "out", fd: 1, bytes: [104, 101] });
    expect(rec?.result).toBe(2);
  });
});

describe("exit (93)", () => {
  it("stops the machine with the exit code", () => {
    const m = runProgram({ text: exitWith(42) });
    expect(m.cpu.stop).toBe("exited");
    expect(m.cpu.exitCode).toBe(42);
  });
  it("a negative status is preserved as an int32", () => {
    expect(runProgram({ text: exitWith(-1) }).cpu.exitCode).toBe(-1);
  });
});

describe("unsupported syscalls stop execution and explain themselves", () => {
  const call = (n: number) => runProgram({ text: sys(n) });
  it("execve", () => {
    const m = call(221);
    expect(m.cpu.stop).toBe("trapped");
    const t = m.cpu.trap!;
    expect(t.kind).toBe("unsupported-syscall");
    expect(t.explanation).toMatch(/execve/);
    expect(t.explanation).toMatch(/runs another program/);
    expect(t.explanation).toMatch(/blocked/);
    expect(m.lastSyscall?.unsupported?.name).toBe("execve");
  });
  it.each([[220, "clone"], [56, "openat"], [35, "unlinkat"], [198, "socket"], [129, "kill"], [57, "close"]])("syscall %i is named %s", (n, name) => {
    expect(call(n).cpu.trap!.explanation).toContain(name);
  });
  it("an unknown number is reported by number", () => {
    const t = call(9999).cpu.trap!;
    expect(t.explanation).toMatch(/9999/);
    expect(t.explanation).toMatch(/not supported/);
  });
});

describe("read (63)", () => {
  const readProg = (n: number) => ({
    text: [...li(REG.a0, 0), ...li(a1, DATA), ...li(a2, n), ...sys(63), asm.addi(t3, REG.a0, 0), ...exitWith(0)],
    bss: 16,
  });
  it("pauses when no input is available and resumes when it arrives", () => {
    const m = load(readProg(4));
    expect(m.run(1000)).toBe("waiting-input");
    const stepsWhenPaused = m.cpu.steps;
    m.feedInput(text("abcd"));
    expect(m.run(1000)).toBe("exited");
    expect(reg(m, t3)).toBe(4);
    expect(new TextDecoder().decode(m.mem.peek(DATA, 4))).toBe("abcd");
    expect(m.cpu.steps - stepsWhenPaused).toBeGreaterThan(0);
  });
  it("the paused ecall is not counted twice", () => {
    const a = load(readProg(1)); a.feedInput(text("x")); a.run(1000);
    const b = load(readProg(1)); b.run(1000); b.feedInput(text("x")); b.run(1000);
    expect(b.cpu.steps).toBe(a.cpu.steps);
  });
  it("returns only what is available, and logs each byte with its step", () => {
    const m = load(readProg(8)); m.feedInput(text("hi"));
    m.run(1000);
    expect(reg(m, t3)).toBe(2);
    expect(m.inputLog.map((e) => e.byte)).toEqual([104, 105]);
    expect(new Set(m.inputLog.map((e) => e.step)).size).toBe(1);
  });
  it("closing input makes read return 0 (EOF)", () => {
    const m = load(readProg(4));
    m.run(1000);
    m.closeInput();
    expect(m.run(1000)).toBe("exited");
    expect(sreg(m, t3)).toBe(0);
  });
  it("replaying the same input log gives the same final state", () => {
    const run = () => { const m = load(readProg(4)); m.feedInput(text("zzzz")); m.run(1000); return m; };
    expect(Array.from(run().cpu.regs)).toEqual(Array.from(run().cpu.regs));
  });
  it("only fd 0 can be read", () => {
    const m = load({ text: [...li(REG.a0, 3), ...li(a1, DATA), ...li(a2, 4), ...sys(63), asm.addi(t3, REG.a0, 0), ...exitWith(0)], bss: 16 });
    m.run(1000);
    expect(sreg(m, t3)).toBe(-9);
  });
});

describe("brk (214)", () => {
  it("brk(0) returns the initial break, aligned after the program", () => {
    const m = load({ text: [...li(REG.a0, 0), ...sys(214), asm.addi(t3, REG.a0, 0), ...exitWith(0)], bss: 8 });
    m.run(1000);
    expect(reg(m, t3)).toBe(m.layout!.heapStart);
    expect(reg(m, t3) % 4096).toBe(0);
  });
  it("growing the break maps writable heap pages", () => {
    const m = load({ text: [...li(REG.a0, 0), ...sys(214), asm.addi(t0, REG.a0, 0), asm.addi(REG.a0, t0, 2047), ...sys(214), asm.sw(t0, t0, 0), asm.lw(t3, t0, 0), ...exitWith(0)] });
    m.run(1000);
    expect(m.cpu.stop).toBe("exited");
    expect(reg(m, t3)).toBe(m.layout!.heapStart);
  });
  it("a request beyond the heap limit is refused and returns the old break", () => {
    const m = load({ text: [...li(REG.a0, 0x00e00000), ...li(REG.a0, 0x00f00000), ...sys(214), asm.addi(t3, REG.a0, 0), ...exitWith(0)] });
    m.run(1000);
    expect(reg(m, t3)).toBe(m.layout!.heapStart);
  });
  it("memory released by shrinking reads as zero when regrown", () => {
    const m = load({ text: [asm.nop()] });
    const start = m.layout!.heapStart;
    m.setBreak(start + 4096);
    m.mem.store32(start, 0xdeadbeef);
    m.setBreak(start);
    m.setBreak(start + 4096);
    expect(m.mem.load32(start)).toBe(0);
  });
});

it("rejects oversized writes before allocation and leaves input intact on an invalid read", () => {
  const write = load({ text: [...li(REG.a0, 2), ...li(a1, DATA), ...li(a2, 0xffffffff), ...sys(64), ...exitWith(0)], data: [7] });
  const writeOutput = withOutput(write);
  while (write.lastSyscall?.number !== 64 && write.cpu.stop === "running") write.step();
  expect(write.lastSyscall?.result).toBe(-14);
  expect(writeOutput.err).toEqual([]);

  const loadArgs = [...li(REG.a0, 0), ...li(a2, 2)];
  const read = load({ text: [
    ...loadArgs, ...li(a1, DATA + 4095), ...sys(63), asm.addi(t3, REG.a0, 0),
    ...loadArgs, ...li(a1, DATA), ...sys(63), ...exitWith(0),
  ], bss: 4096 });
  read.feedInput([11, 22]);
  read.run();
  expect(sreg(read, t3)).toBe(-14);
  expect(Array.from(read.mem.peek(DATA + 4095, 1))).toEqual([0]);
  expect(Array.from(read.mem.peek(DATA, 2))).toEqual([11, 22]);
});
