// Classifies one 32-bit instruction word as RV32I / M or as something outside the supported ISA.

export type Verdict = { ok: true; mnemonic: string } | { ok: false; reason: string };

const bad = (reason: string): Verdict => ({ ok: false, reason });
const ok = (mnemonic: string): Verdict => ({ ok: true, mnemonic });

const BRANCH = ["beq", "bne", "", "", "blt", "bge", "bltu", "bgeu"];
const LOAD = ["lb", "lh", "lw", "", "lbu", "lhu", "", ""];
const STORE = ["sb", "sh", "sw"];
const OP_IMM = ["addi", "", "slti", "sltiu", "xori", "", "ori", "andi"];
const MUL = ["mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"];

export function classify(w: number): Verdict {
  if ((w & 3) !== 3) {
    return bad(`compressed (C extension) instruction, low bits ${(w & 3).toString(2).padStart(2, "0")}`);
  }
  if (((w >>> 2) & 7) === 7) return bad("instruction longer than 32 bits");

  const opcode = w & 0x7f;
  const f3 = (w >>> 12) & 7;
  const f7 = w >>> 25;

  switch (opcode) {
    case 0x37: return ok("lui");
    case 0x17: return ok("auipc");
    case 0x6f: return ok("jal");
    case 0x67: return f3 === 0 ? ok("jalr") : bad("invalid jalr encoding");
    case 0x63: return BRANCH[f3] ? ok(BRANCH[f3]!) : bad("invalid branch funct3");
    case 0x03: return LOAD[f3] ? ok(LOAD[f3]!) : bad("invalid load funct3");
    case 0x23: return STORE[f3] ? ok(STORE[f3]!) : bad("invalid store funct3");
    case 0x13:
      if (f3 === 1) return f7 === 0 ? ok("slli") : bad("invalid slli encoding");
      if (f3 === 5) return f7 === 0 ? ok("srli") : f7 === 0x20 ? ok("srai") : bad("invalid shift encoding");
      return ok(OP_IMM[f3]!);
    case 0x33: {
      if (f7 === 1) return ok(MUL[f3]!);
      const base = ["add", "sll", "slt", "sltu", "xor", "srl", "or", "and"][f3]!;
      if (f7 === 0) return ok(base);
      if (f7 === 0x20 && f3 === 0) return ok("sub");
      if (f7 === 0x20 && f3 === 5) return ok("sra");
      return bad("invalid register-register encoding (not RV32I/M)");
    }
    case 0x0f: return f3 === 0 ? ok("fence") : bad("fence.i (Zifencei) is not part of RV32IM");
    case 0x73: {
      if (f3 === 0) {
        if (w === 0x00000073) return ok("ecall");
        if (w === 0x00100073) return ok("ebreak");
        return bad("privileged instruction (not available to user programs)");
      }
      return bad("CSR instruction (Zicsr): not available to user programs");
    }
    case 0x2f: return bad("atomic instruction (A extension)");
    case 0x07: case 0x27: case 0x43: case 0x47: case 0x4b: case 0x4f: case 0x53:
      return bad("floating-point instruction (F/D extension); floats are done in software here");
    case 0x57: return bad("vector instruction (V extension)");
    default: return bad(`unknown or custom opcode 0x${opcode.toString(16)}`);
  }
}
