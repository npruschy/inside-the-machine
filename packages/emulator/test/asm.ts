// Tiny RV32IM assembler and ELF builder used only by the tests. Every instruction is encoded by hand
// from the ISA manual, independently of the decoder under test.
import { Machine, type MachineConfig } from "../src/machine";

const u = (n: number): number => n >>> 0;
const R = (f7: number, rs2: number, rs1: number, f3: number, rd: number, op: number): number =>
  u((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op);
const I = (imm: number, rs1: number, f3: number, rd: number, op: number): number =>
  u(((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op);
const S = (imm: number, rs2: number, rs1: number, f3: number): number =>
  u((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 0x1f) << 7) | 0x23);
const B = (imm: number, rs2: number, rs1: number, f3: number): number =>
  u((((imm >> 12) & 1) << 31) | (((imm >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (((imm >> 1) & 0xf) << 8) | (((imm >> 11) & 1) << 7) | 0x63);
const U = (imm20: number, rd: number, op: number): number => u(((imm20 & 0xfffff) << 12) | (rd << 7) | op);
const J = (imm: number, rd: number): number =>
  u((((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) | (((imm >> 12) & 0xff) << 12) | (rd << 7) | 0x6f);

export const asm = {
  add: (rd: number, a: number, b: number) => R(0, b, a, 0, rd, 0x33),
  sub: (rd: number, a: number, b: number) => R(0x20, b, a, 0, rd, 0x33),
  sll: (rd: number, a: number, b: number) => R(0, b, a, 1, rd, 0x33),
  slt: (rd: number, a: number, b: number) => R(0, b, a, 2, rd, 0x33),
  sltu: (rd: number, a: number, b: number) => R(0, b, a, 3, rd, 0x33),
  xor: (rd: number, a: number, b: number) => R(0, b, a, 4, rd, 0x33),
  srl: (rd: number, a: number, b: number) => R(0, b, a, 5, rd, 0x33),
  sra: (rd: number, a: number, b: number) => R(0x20, b, a, 5, rd, 0x33),
  or: (rd: number, a: number, b: number) => R(0, b, a, 6, rd, 0x33),
  and: (rd: number, a: number, b: number) => R(0, b, a, 7, rd, 0x33),
  mul: (rd: number, a: number, b: number) => R(1, b, a, 0, rd, 0x33),
  mulh: (rd: number, a: number, b: number) => R(1, b, a, 1, rd, 0x33),
  mulhsu: (rd: number, a: number, b: number) => R(1, b, a, 2, rd, 0x33),
  mulhu: (rd: number, a: number, b: number) => R(1, b, a, 3, rd, 0x33),
  div: (rd: number, a: number, b: number) => R(1, b, a, 4, rd, 0x33),
  divu: (rd: number, a: number, b: number) => R(1, b, a, 5, rd, 0x33),
  rem: (rd: number, a: number, b: number) => R(1, b, a, 6, rd, 0x33),
  remu: (rd: number, a: number, b: number) => R(1, b, a, 7, rd, 0x33),
  addi: (rd: number, a: number, imm: number) => I(imm, a, 0, rd, 0x13),
  slti: (rd: number, a: number, imm: number) => I(imm, a, 2, rd, 0x13),
  sltiu: (rd: number, a: number, imm: number) => I(imm, a, 3, rd, 0x13),
  xori: (rd: number, a: number, imm: number) => I(imm, a, 4, rd, 0x13),
  ori: (rd: number, a: number, imm: number) => I(imm, a, 6, rd, 0x13),
  andi: (rd: number, a: number, imm: number) => I(imm, a, 7, rd, 0x13),
  slli: (rd: number, a: number, sh: number) => I(sh, a, 1, rd, 0x13),
  srli: (rd: number, a: number, sh: number) => I(sh, a, 5, rd, 0x13),
  srai: (rd: number, a: number, sh: number) => I(0x400 | sh, a, 5, rd, 0x13),
  lb: (rd: number, a: number, imm: number) => I(imm, a, 0, rd, 0x03),
  lh: (rd: number, a: number, imm: number) => I(imm, a, 1, rd, 0x03),
  lw: (rd: number, a: number, imm: number) => I(imm, a, 2, rd, 0x03),
  lbu: (rd: number, a: number, imm: number) => I(imm, a, 4, rd, 0x03),
  lhu: (rd: number, a: number, imm: number) => I(imm, a, 5, rd, 0x03),
  sb: (src: number, base: number, imm: number) => S(imm, src, base, 0),
  sh: (src: number, base: number, imm: number) => S(imm, src, base, 1),
  sw: (src: number, base: number, imm: number) => S(imm, src, base, 2),
  beq: (a: number, b: number, off: number) => B(off, b, a, 0),
  bne: (a: number, b: number, off: number) => B(off, b, a, 1),
  blt: (a: number, b: number, off: number) => B(off, b, a, 4),
  bge: (a: number, b: number, off: number) => B(off, b, a, 5),
  bltu: (a: number, b: number, off: number) => B(off, b, a, 6),
  bgeu: (a: number, b: number, off: number) => B(off, b, a, 7),
  lui: (rd: number, imm20: number) => U(imm20, rd, 0x37),
  auipc: (rd: number, imm20: number) => U(imm20, rd, 0x17),
  jal: (rd: number, off: number) => J(off, rd),
  jalr: (rd: number, a: number, imm: number) => I(imm, a, 0, rd, 0x67),
  ecall: () => 0x00000073,
  ebreak: () => 0x00100073,
  fence: () => 0x0ff0000f,
  nop: () => I(0, 0, 0, 0, 0x13),
};

/** Load a 32-bit constant into `rd` (lui + addi, or a single addi when it fits). */
export function li(rd: number, value: number): number[] {
  const v = value | 0;
  if (v >= -2048 && v < 2048) return [asm.addi(rd, 0, v)];
  const hi = ((v + 0x800) >>> 12) & 0xfffff;
  const lo = v - (hi << 12 >> 0);
  return [asm.lui(rd, hi), asm.addi(rd, rd, ((lo << 20) >> 20))];
}

export const REG = { zero: 0, ra: 1, sp: 2, t0: 5, t1: 6, t2: 7, s0: 8, a0: 10, a1: 11, a2: 12, a3: 13, a7: 17, t3: 28, t4: 29 } as const;

/** exit(code) via the Linux ABI. */
export const exitWith = (code: number): number[] => [...li(REG.a7, 93), ...li(REG.a0, code), asm.ecall()];

export const TEXT = 0x10000;
export const DATA = 0x20000;

export interface ProgramSpec {
  /** Instruction words placed at TEXT (read+execute). */
  text: number[];
  /** Initialised bytes placed at DATA (read+write). */
  data?: number[];
  /** Extra zero bytes after `data` (bss). */
  bss?: number;
  /** Place a read-only segment at RODATA (read only). */
  rodata?: number[];
}

export const RODATA = 0x18000;

/** Builds a minimal ELF32 RISC-V executable with the given segments and no section headers. */
export function buildElf(spec: ProgramSpec): Uint8Array {
  const segs: { vaddr: number; bytes: number[]; memsz: number; flags: number }[] = [];
  const textBytes = spec.text.flatMap((w) => [w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff]);
  segs.push({ vaddr: TEXT, bytes: textBytes, memsz: textBytes.length, flags: 5 });
  if (spec.rodata) segs.push({ vaddr: RODATA, bytes: spec.rodata, memsz: spec.rodata.length, flags: 4 });
  if (spec.data || spec.bss) {
    const d = spec.data ?? [];
    segs.push({ vaddr: DATA, bytes: d, memsz: d.length + (spec.bss ?? 0), flags: 6 });
  }
  const phoff = 52;
  let off = 0x1000;
  const placed = segs.map((s) => { const o = off; off += Math.ceil(Math.max(s.bytes.length, 1) / 0x1000) * 0x1000; return o; });
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  out.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1], 0);
  dv.setUint16(16, 2, true); dv.setUint16(18, 243, true);
  dv.setUint32(24, TEXT, true); dv.setUint32(28, phoff, true);
  dv.setUint16(40, 52, true); dv.setUint16(42, 32, true); dv.setUint16(44, segs.length, true); dv.setUint16(46, 40, true);
  segs.forEach((s, i) => {
    const p = phoff + i * 32;
    dv.setUint32(p, 1, true); dv.setUint32(p + 4, placed[i]!, true); dv.setUint32(p + 8, s.vaddr, true);
    dv.setUint32(p + 16, s.bytes.length, true); dv.setUint32(p + 20, s.memsz, true);
    dv.setUint32(p + 24, s.flags, true); dv.setUint32(p + 28, 0x1000, true);
    out.set(s.bytes, placed[i]!);
  });
  return out;
}

export function runProgram(spec: ProgramSpec, cfg: MachineConfig = {}): Machine {
  const m = Machine.load(buildElf(spec), cfg);
  m.run(100_000);
  return m;
}

/** Runs `body` then exits with code 0, so tests can inspect registers afterwards. */
export function runBody(body: number[], extra: Partial<ProgramSpec> = {}, cfg: MachineConfig = {}): Machine {
  return runProgram({ text: [...body, ...exitWith(0)], ...extra }, cfg);
}

export const reg = (m: Machine, r: number): number => m.cpu.regs[r]! >>> 0;
export const sreg = (m: Machine, r: number): number => m.cpu.regs[r]! | 0;
