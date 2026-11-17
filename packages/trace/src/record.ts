import { decode, type StepInfo, type SyscallInfo } from "@itm/emulator";
import type { ControlKind, MemWrite, SourceLoc, StepRecord, SyscallRecord, TrapRecord } from "./schema";

/** Opcodes whose instructions write rd (when rd != x0). */
const WRITES_RD = new Set([0x37, 0x17, 0x6f, 0x67, 0x03, 0x13, 0x33]);
/** Formats that read rs1 / rs2. */
const READS_RS1 = new Set(["R", "I", "S", "B"]);
const READS_RS2 = new Set(["R", "S", "B"]);

export type LineLookup = (pc: number) => SourceLoc | null;

/** The plain values of one executed instruction; StepInfo is one of these, so is a window row. */
export type StepFacts = Pick<StepInfo,
  "pc" | "word" | "nextPc" | "rs1Value" | "rs2Value" | "rd" | "rdOld" | "rdNew" | "memReadAddr" | "memReadSize" | "memReadValue" |
  "memWriteAddr" | "memWriteSize" | "memWriteOld" | "memWriteNew" | "branchTaken"> & { trap: TrapRecord | null };

const bytesLE = (v: number, size: number): number[] => Array.from({ length: size }, (_, i) => (v >>> (8 * i)) & 0xff);

export function controlKind(word: number, trapped: boolean): ControlKind {
  if (trapped) return "trap";
  const opcode = word & 0x7f, rd = (word >>> 7) & 31, rs1 = (word >>> 15) & 31;
  if (word === 0x00000073) return "syscall";
  if ((opcode === 0x6f || opcode === 0x67) && rd === 1) return "call";
  if (opcode === 0x67 && rd === 0 && rs1 === 1 && word >>> 20 === 0) return "return";
  return "none";
}

export function syscallRecord(s: SyscallInfo): SyscallRecord {
  return {
    number: s.number, args: s.args.slice(), result: s.result, io: s.io ? { ...s.io, bytes: s.io.bytes.slice() } : null, unsupported: s.unsupported,
    ...(s.brk ? { brk: { ...s.brk } } : {}),
    memWrite: s.memWrite ? { addr: s.memWrite.addr, oldBytes: s.memWrite.oldBytes.slice(), newBytes: s.memWrite.newBytes.slice() } : null,
  };
}

/** Builds the full StepRecord from the facts of one executed instruction. */
export function buildRecord(step: number, f: StepFacts, syscall: SyscallInfo | null, lines: LineLookup | null): StepRecord {
  const d = decode(f.word | 0) ?? {
    mnemonic: "unavailable", format: "unknown" as const, opcode: f.word & 0x7f,
    rd: null, rs1: null, rs2: null, funct3: null, funct7: null, imm: null,
  };
  const trapped = f.trap !== null;
  const regReads: StepRecord["regReads"] = [];
  if (d.rs1 !== null && READS_RS1.has(d.format) && d.mnemonic !== "ecall" && d.mnemonic !== "ebreak") regReads.push({ reg: d.rs1, value: f.rs1Value });
  if (d.rs2 !== null && READS_RS2.has(d.format)) regReads.push({ reg: d.rs2, value: f.rs2Value });
  if (d.mnemonic === "ecall" && syscall) {
    regReads.push({ reg: 17, value: syscall.number >>> 0 });
    syscall.args.slice(0, 3).forEach((v, i) => regReads.push({ reg: 10 + i, value: v >>> 0 }));
  }
  const regWrites: StepRecord["regWrites"] = [];
  if (!trapped && f.rd !== 0 && WRITES_RD.has(f.word & 0x7f)) regWrites.push({ reg: f.rd, old: f.rdOld >>> 0, new: f.rdNew >>> 0 });
  // ecall has no rd field: the session records the a0 result in rd/rdOld/rdNew with rd = 10.
  if (!trapped && d.mnemonic === "ecall" && syscall && syscall.result !== null && f.rd === 10) {
    regWrites.push({ reg: 10, old: f.rdOld >>> 0, new: f.rdNew >>> 0 });
  }
  const memWrites: MemWrite[] = f.memWriteAddr === -1 ? [] : [{
    addr: f.memWriteAddr, size: f.memWriteSize as 1 | 2 | 4,
    oldBytes: bytesLE(f.memWriteOld, f.memWriteSize), newBytes: bytesLE(f.memWriteNew, f.memWriteSize),
  }];
  return {
    step, pc: f.pc, instrWord: f.word >>> 0,
    instr: { mnemonic: d.mnemonic, format: d.format, opcode: d.opcode, rd: d.rd, rs1: d.rs1, rs2: d.rs2, funct3: d.funct3, funct7: d.funct7, imm: d.imm },
    regReads, regWrites,
    memReads: f.memReadAddr === -1 ? [] : [{ addr: f.memReadAddr, size: f.memReadSize as 1 | 2 | 4, value: f.memReadValue >>> 0 }],
    memWrites,
    nextPc: f.nextPc, branchTaken: f.branchTaken === -1 ? null : f.branchTaken === 1,
    sourceLoc: lines ? lines(f.pc) : null,
    control: controlKind(f.word, trapped),
    syscall: syscall ? syscallRecord(syscall) : null,
    trap: f.trap,
  };
}
