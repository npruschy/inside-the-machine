// The model's own ALU: it computes results from its operands (it does not copy them from the trace), so the
// tests can check the model against what the emulator recorded.
import type { AluOp } from "./control";

const s32 = (v: number) => v | 0;
const u32 = (v: number) => v >>> 0;

function mulHigh(a: bigint, b: bigint): number {
  return Number(BigInt.asUintN(32, (a * b) >> 32n));
}

/** Result of `op` on two 32-bit operands, as an unsigned 32-bit number (RISC-V semantics, M extension included). */
export function alu(op: AluOp, a: number, b: number): number {
  switch (op) {
    case "add": return u32(a + b);
    case "sub": return u32(a - b);
    case "sll": return u32(a << (b & 31));
    case "slt": return s32(a) < s32(b) ? 1 : 0;
    case "sltu": return u32(a) < u32(b) ? 1 : 0;
    case "xor": return u32(a ^ b);
    case "srl": return u32(a) >>> (b & 31);
    case "sra": return u32(s32(a) >> (b & 31));
    case "or": return u32(a | b);
    case "and": return u32(a & b);
    case "mul": return u32(Math.imul(a, b));
    case "mulh": return mulHigh(BigInt(s32(a)), BigInt(s32(b)));
    case "mulhsu": return mulHigh(BigInt(s32(a)), BigInt(u32(b)));
    case "mulhu": return mulHigh(BigInt(u32(a)), BigInt(u32(b)));
    case "div":
      if (u32(b) === 0) return 0xffffffff;
      if (s32(a) === -0x80000000 && s32(b) === -1) return 0x80000000;
      return u32(Math.trunc(s32(a) / s32(b)));
    case "divu": return u32(b) === 0 ? 0xffffffff : Math.floor(u32(a) / u32(b));
    case "rem":
      if (u32(b) === 0) return u32(a);
      if (s32(a) === -0x80000000 && s32(b) === -1) return 0;
      return u32(s32(a) % s32(b));
    case "remu": return u32(b) === 0 ? u32(a) : u32(a) % u32(b);
  }
}

/** Symbol or name of each operation, for labels. */
export const ALU_SYMBOL: Record<AluOp, string> = {
  add: "+", sub: "−", sll: "<<", slt: "<", sltu: "<u", xor: "^", srl: ">>u", sra: ">>", or: "|", and: "&",
  mul: "×", mulh: "×alto", mulhsu: "×alto su", mulhu: "×alto u", div: "÷", divu: "÷u", rem: "mod", remu: "mod u",
};
