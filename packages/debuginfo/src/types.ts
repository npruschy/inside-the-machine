/** Output of the DWARF parser. Structurally compatible with the ElfBundle schema in @itm/trace. */

export interface Unavailable { available: false; reason: string }

export interface LineEntry {
  address: number;
  file: string;
  line: number;
  column: number;
  isStmt: boolean;
  endSequence: boolean;
  /** The first instruction after the function's prologue (DW_LNS_set_prologue_end). */
  prologueEnd: boolean;
}

export type VariableLocation =
  | { kind: "fbreg"; offset: number }
  | { kind: "addr"; address: number }
  | { kind: "reg"; reg: number }
  | { kind: "unsupported"; reason: string };

/** What DW_AT_frame_base refers to; fbreg offsets are relative to it. */
export type FrameBase =
  | { kind: "reg"; reg: number }
  | { kind: "cfa" }
  | { kind: "unsupported"; reason: string };

export interface VariableInfo {
  name: string;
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
  /** The frame size is not a DWARF attribute: it comes from CFI, or from the prologue when CFI is missing. */
  frameSize: { bytes: number; source: "cfi" | "prologue" } | Unavailable;
  /**
   * Addresses where the frame base is set up: from the end of the prologue to the instruction that restores
   * s0 in the epilogue. Outside it, fbreg locations do not point at the variables yet / any more.
   */
  body: { start: number; end: number } | Unavailable;
  variables: VariableInfo[];
}

export interface FieldInfo { name: string; typeId: number | null; offset: number; bitSize: number | null }

export type TypeInfo =
  | { id: number; kind: "base"; name: string; size: number; encoding: "signed" | "unsigned" | "float" | "bool" | "char"; signed?: boolean }
  | { id: number; kind: "pointer"; size: number; target: number | null }
  | { id: number; kind: "array"; element: number | null; count: number | null }
  | { id: number; kind: "struct" | "union"; name: string | null; size: number; fields: FieldInfo[]; incomplete: boolean }
  | { id: number; kind: "enum"; name: string | null; size: number; signed?: boolean; values: { name: string; value: number }[] }
  | { id: number; kind: "typedef"; name: string; target: number | null }
  | { id: number; kind: "qualified"; qualifiers: ("const" | "volatile" | "restrict" | "atomic")[]; target: number | null }
  | { id: number; kind: "function"; returnType: number | null; params: (number | null)[]; variadic: boolean };

export interface GlobalInfo { name: string; address: number; typeId: number | null; declLine: number | null }

export interface DebugInfoResult {
  lineTable: LineEntry[];
  functions: FunctionInfo[];
  types: TypeInfo[];
  globals: GlobalInfo[];
  /** Source files named by the line table (index = DWARF 5 file number). */
  files: string[];
  /** Number of DIEs in the unit; used to check that nothing was silently dropped. */
  dieCount: number;
}
