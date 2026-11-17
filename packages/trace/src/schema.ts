/**
 * Data contracts shared by the toolchain, emulator, trace store and visualisation.
 *
 * Three layers never mix:
 *   1. Architectural state (StepRecord, registers, memory): facts produced by the emulator.
 *   2. Educational interpretation (variables, frames, heap blocks): reconstructed from facts + DWARF,
 *      may be incomplete and then says so (see `Unavailable`).
 *   3. Visual representation: a didactic model, never fed back into layers 1 or 2.
 *
 * This file only describes layers 1 and the compiler output. Anything that cannot be produced is
 * represented as `Unavailable`, never as an invented value.
 */

export const SCHEMA_VERSION = 1 as const;

/** A value that could not be produced, with the concrete reason shown to the user. */
export interface Unavailable {
  available: false;
  reason: string;
}

export type MaybeAvailable<T> = T | Unavailable;

export function isUnavailable<T>(v: MaybeAvailable<T>): v is Unavailable {
  return typeof v === "object" && v !== null && (v as Unavailable).available === false;
}

// ---------------------------------------------------------------------------------------------
// Source locations
// ---------------------------------------------------------------------------------------------

/** 1-based line and column in a source file, as reported by DWARF `.debug_line`. */
export interface SourceLoc {
  file: string;
  line: number;
  column: number;
}

/** Half-open byte range `[start, end)` inside a source text, used to link every stage to the source. */
export interface SourceRange {
  start: number;
  end: number;
}

// ---------------------------------------------------------------------------------------------
// Layer 1: per-instruction record
// ---------------------------------------------------------------------------------------------

export type InstrFormat = "R" | "I" | "S" | "B" | "U" | "J";

/** The instruction word broken into the fields shown when displaying its binary encoding. */
export interface DecodedInstr {
  mnemonic: string;
  format: InstrFormat | "unknown";
  opcode: number;
  rd: number | null;
  rs1: number | null;
  rs2: number | null;
  funct3: number | null;
  funct7: number | null;
  /** Sign-extended immediate, or null when the format has none. */
  imm: number | null;
}

export interface RegRead { reg: number; value: number }
/** `old` and `new` are unsigned 32-bit values. Writes to x0 are not recorded. */
export interface RegWrite { reg: number; old: number; new: number }
export interface MemRead { addr: number; size: 1 | 2 | 4; value: number }
/** Byte arrays hold the memory contents before and after the store, in address order. */
export interface MemWrite { addr: number; size: 1 | 2 | 4; oldBytes: number[]; newBytes: number[] }

export type ControlKind = "none" | "call" | "return" | "syscall" | "trap";

export interface SyscallRecord {
  /** Linux RISC-V number taken from a7 (63 read, 64 write, 93 exit, 214 brk). */
  number: number;
  /** a0..a5 at the time of the call. */
  args: number[];
  /** Value placed in a0, or null if the call suspended or ended execution. */
  result: number | null;
  /** Bytes that crossed the boundary: stdout/stderr text written, or stdin bytes consumed. */
  io: { direction: "in" | "out"; fd: number; bytes: number[] } | null;
  /** Present when the syscall is recognised but not supported; says what it would have done. */
  unsupported: { name: string; wouldDo: string } | null;
  /** Memory written by the system on the program's behalf (read fills the buffer), or null. */
  memWrite: { addr: number; oldBytes: number[]; newBytes: number[] } | null;
  /** Heap bounds changed by brk, when applicable. */
  brk?: { before: number; after: number; mappedBefore: number; mappedAfter: number };
}

export type TrapKind =
  | "instruction-address-misaligned"
  | "instruction-access-fault"
  | "illegal-instruction"
  | "breakpoint"
  | "load-address-misaligned"
  | "load-access-fault"
  | "store-address-misaligned"
  | "store-access-fault"
  | "ecall"
  | "unsupported-syscall"
  | "step-limit"
  | "trace-limit";

export interface TrapRecord {
  kind: TrapKind;
  /** Faulting address (data access, jump target) or the pc for illegal instructions. */
  address: number;
  /** Plain-language explanation, always present. */
  explanation: string;
}

/**
 * Everything that happened when one instruction executed. All 32-bit quantities are unsigned
 * numbers in [0, 2^32). Order of arrays follows execution order inside the instruction.
 */
export interface StepRecord {
  /** Global index of the executed instruction, starting at 0. */
  step: number;
  pc: number;
  instrWord: number;
  instr: DecodedInstr;
  regReads: RegRead[];
  regWrites: RegWrite[];
  memReads: MemRead[];
  memWrites: MemWrite[];
  nextPc: number;
  /** Set only for conditional branches. */
  branchTaken: boolean | null;
  /** From the DWARF line table; null when the pc has no mapping. */
  sourceLoc: SourceLoc | null;
  control: ControlKind;
  syscall: SyscallRecord | null;
  trap: TrapRecord | null;
}

// ---------------------------------------------------------------------------------------------
// Compiler output
// ---------------------------------------------------------------------------------------------

export type Severity = "fatal" | "error" | "warning" | "note";

export interface Diagnostic {
  file: string;
  line: number;
  column: number;
  severity: Severity;
  message: string;
}

export interface Token { kind: string; text: string; range: SourceRange }

export interface AstNode {
  kind: string;
  range: SourceRange | null;
  /** Free-form attributes copied from the compiler's JSON dump (name, type, ...). */
  attrs: Record<string, string | number | boolean>;
  children: AstNode[];
}

export interface OptimizationPass {
  pass: string;
  /** Function the pass ran on ("[module]" for passes that run on the whole module). */
  function: string;
  /** What the pass operated on: the function, the module, or a loop / region inside a function. */
  scope: string;
  before: string;
  after: string;
}

export interface DisassembledInstr {
  address: number;
  word: number;
  text: string;
  decoded: DecodedInstr;
}

/** One row of the DWARF line table. `file` is the source path; `endSequence` rows only mark the end of a range. */
export interface LineEntry {
  address: number;
  file: string;
  line: number;
  column: number;
  isStmt: boolean;
  endSequence: boolean;
  /** First instruction after the function's prologue. */
  prologueEnd: boolean;
}

export type VariableLocation =
  | { kind: "fbreg"; offset: number }
  | { kind: "addr"; address: number }
  | { kind: "reg"; reg: number }
  /** Not resolvable; `reason` is shown to the user in place of a value. */
  | { kind: "unsupported"; reason: string };

/** What DW_AT_frame_base refers to; fbreg offsets are relative to it. */
export type FrameBase = { kind: "reg"; reg: number } | { kind: "cfa" } | { kind: "unsupported"; reason: string };

export interface VariableInfo {
  name: string;
  /** Id of a TypeInfo, or null for `void`/unknown. */
  typeId: number | null;
  isParameter: boolean;
  declLine: number | null;
  /** Address range in which the variable is in scope. */
  scope: { lowPc: number; highPc: number };
  location: VariableLocation;
}

export interface FunctionInfo {
  name: string;
  lowPc: number;
  highPc: number;
  declLine: number | null;
  frameBase: FrameBase;
  /** Frame size in bytes. It is not a DWARF attribute: it comes from CFI, or from the prologue when CFI is missing. */
  frameSize: MaybeAvailable<{ bytes: number; source: "cfi" | "prologue" }>;
  /** From the end of the prologue to the epilogue: where fbreg locations are valid. */
  body: MaybeAvailable<{ start: number; end: number }>;
  variables: VariableInfo[];
}

export interface FieldInfo { name: string; typeId: number | null; offset: number; bitSize: number | null }

export type TypeInfo =
  | { id: number; kind: "base"; name: string; size: number; encoding: "signed" | "unsigned" | "float" | "bool" | "char"; signed?: boolean }
  | { id: number; kind: "pointer"; size: number; target: number | null }
  /** Multi-dimensional arrays are nested one-dimensional arrays; inner ones have negative synthetic ids. */
  | { id: number; kind: "array"; element: number | null; count: number | null }
  | { id: number; kind: "struct" | "union"; name: string | null; size: number; fields: FieldInfo[]; incomplete: boolean }
  | { id: number; kind: "enum"; name: string | null; size: number; signed?: boolean; values: { name: string; value: number }[] }
  | { id: number; kind: "typedef"; name: string; target: number | null }
  | { id: number; kind: "qualified"; qualifiers: ("const" | "volatile" | "restrict" | "atomic")[]; target: number | null }
  | { id: number; kind: "function"; returnType: number | null; params: (number | null)[]; variadic: boolean };

export interface GlobalInfo { name: string; address: number; typeId: number | null; declLine: number | null }

export interface DebugInfo {
  lineTable: LineEntry[];
  functions: FunctionInfo[];
  types: TypeInfo[];
  globals: GlobalInfo[];
  /** Source files named by the line table. */
  files: string[];
  dieCount: number;
}

export type Permission = "r" | "rw" | "rx" | "unmapped";

export interface MemoryRegion {
  name: "null-page" | "text" | "rodata" | "data" | "bss" | "heap" | "guard" | "stack";
  start: number;
  /** Exclusive end. */
  end: number;
  permission: Permission;
}

export interface MemoryLayout {
  memorySize: number;
  pageSize: 4096;
  regions: MemoryRegion[];
}

/** Versioned package returned by the compilation worker. */
export interface ElfBundle {
  schemaVersion: typeof SCHEMA_VERSION;
  elf: Uint8Array;
  diagnostics: Diagnostic[];
  stages: {
    tokens: MaybeAvailable<Token[]>;
    ast: MaybeAvailable<AstNode>;
    llvmIr: MaybeAvailable<string>;
    optimization: MaybeAvailable<OptimizationPass[]>;
    assembly: MaybeAvailable<string>;
    disassembly: MaybeAvailable<DisassembledInstr[]>;
  };
  debugInfo: MaybeAvailable<DebugInfo>;
  memoryLayout: MemoryLayout;
  /** Visible notices: truncated artifacts, stages that could not be produced, optimisation warnings. */
  warnings: string[];
}
