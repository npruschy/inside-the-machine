// Layer 2 (educational interpretation): variables in scope and their typed values, rebuilt from DWARF and the
// real memory/registers of a given step. Anything that cannot be determined is reported as unavailable with
// the concrete reason; a value is never guessed.
import type { DebugInfoResult, FunctionInfo, TypeInfo, VariableInfo } from "./types";

/** Reads guest memory; returns null when any byte is not mapped. */
export interface MemoryReader { read(addr: number, length: number): Uint8Array | null }

export type Value =
  | { kind: "scalar"; text: string; raw: number[]; preview?: string }
  | { kind: "aggregate"; elements: { label: string; value: Value }[]; truncated: boolean }
  | { kind: "unavailable"; reason: string };

export interface VariableView {
  name: string;
  isParameter: boolean;
  typeId: number | null;
  typeName: string;
  size: number | null;
  address: number | null;
  value: Value;
}

export interface ActivationView {
  function: string;
  pc: number;
  line: number | null;
  /** Value of the frame base (s0) used for fbreg locations, or why it is not known. */
  frameBase: number | { reason: string };
  variables: VariableView[];
}

/** One function activation to inspect: the innermost one has live registers, outer ones only the call's sp. */
export interface ActivationInput {
  pc: number;
  /** s0 (x8) of the innermost activation. */
  s0?: number;
  /** sp when this activation executed the call to its callee (outer activations). */
  spAtCall?: number;
}

const MAX_ELEMENTS = 64;
const MAX_NODES = 256;
const MAX_VARIABLES = 64;
interface ValueBudget { remaining: number }
const unavailable = (reason: string): Value => ({ kind: "unavailable", reason });

export class Types {
  private readonly byId = new Map<number, TypeInfo>();
  constructor(types: TypeInfo[]) { for (const t of types) this.byId.set(t.id, t); }

  get(id: number | null): TypeInfo | undefined { return id === null ? undefined : this.byId.get(id); }

  /** Strips typedefs and qualifiers. */
  resolve(id: number | null): TypeInfo | undefined {
    let t = this.get(id);
    for (let guard = 0; t && (t.kind === "typedef" || t.kind === "qualified") && guard < 32; guard++) t = this.get(t.target);
    return t;
  }

  name(id: number | null, depth = 0): string {
    const t = this.get(id);
    if (!t || depth > 8) return id === null ? "void" : "?";
    switch (t.kind) {
      case "base": return t.name;
      case "typedef": return t.name;
      case "qualified": return `${t.qualifiers.join(" ")} ${this.name(t.target, depth + 1)}`;
      case "pointer": return `${this.name(t.target, depth + 1)} *`;
      case "array": return `${this.name(t.element, depth + 1)}[${t.count ?? ""}]`;
      case "struct": case "union": return `${t.kind} ${t.name ?? "(anonymous)"}`;
      case "enum": return `enum ${t.name ?? "(anonymous)"}`;
      case "function": return `${this.name(t.returnType, depth + 1)} (${t.params.map((p) => this.name(p, depth + 1)).join(", ")}${t.variadic ? ", ..." : ""})`;
    }
  }

  size(id: number | null, depth = 0): number | null {
    const t = this.get(id);
    if (!t || depth > 16) return null;
    switch (t.kind) {
      case "base": case "pointer": case "struct": case "union": case "enum": return t.size;
      case "typedef": case "qualified": return this.size(t.target, depth + 1);
      case "array": { const e = this.size(t.element, depth + 1); return e === null || t.count === null ? null : e * t.count; }
      case "function": return null;
    }
  }
}

function readInt(bytes: Uint8Array, signed: boolean): string {
  let v = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i]!);
  if (signed && bytes.length > 0 && bytes[bytes.length - 1]! & 0x80) v -= 1n << BigInt(8 * bytes.length);
  return v.toString();
}

function readFloat(bytes: Uint8Array): string {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const v = bytes.length === 4 ? dv.getFloat32(0, true) : bytes.length === 8 ? dv.getFloat64(0, true) : NaN;
  return Number.isNaN(v) && bytes.length !== 4 && bytes.length !== 8 ? "?" : Object.is(v, -0) ? "-0" : String(v);
}

const charText = (code: number): string => (code >= 32 && code < 127 ? `'${String.fromCharCode(code)}'` : code === 10 ? "'\\n'" : code === 0 ? "'\\0'" : `'\\x${code.toString(16).padStart(2, "0")}'`);

/** Formats the value of type `typeId` stored at `addr`. */
export function formatValue(types: Types, typeId: number | null, addr: number, mem: MemoryReader, depth = 0, budget: ValueBudget = { remaining: MAX_NODES }): Value {
  if (budget.remaining-- <= 0) return unavailable("display limit reached");
  if (!Number.isSafeInteger(addr) || addr < 0 || addr > 0xffffffff) return unavailable("invalid address");
  const t = types.resolve(typeId);
  if (!t) return unavailable("unknown type in the debug information");
  if (depth > 6) return unavailable("nesting too deep to display");
  const size = types.size(typeId);
  if (t.kind === "function") return unavailable("it is a function, not data");
  if (t.kind === "array") return formatArray(types, t, addr, mem, depth, budget);
  if (t.kind === "struct" || t.kind === "union") {
    if (t.incomplete) return unavailable("incomplete type (only declared)");
    const elements: { label: string; value: Value }[] = [];
    for (const f of t.fields.slice(0, MAX_ELEMENTS)) {
      if (budget.remaining <= 0) break;
      if (f.bitSize !== null) budget.remaining--;
      elements.push({ label: f.name || "(anonymous)", value: f.bitSize !== null
        ? unavailable("bit field: not supported yet")
        : formatValue(types, f.typeId, addr + f.offset, mem, depth + 1, budget) });
    }
    return { kind: "aggregate", elements, truncated: elements.length < t.fields.length };
  }
  if (size === null) return unavailable("unknown size");
  if (!Number.isSafeInteger(size) || size < 1 || size > 16) return unavailable("unsupported scalar size");
  const bytes = mem.read(addr, size);
  if (!bytes) return unavailable(`address 0x${addr.toString(16)} is not mapped`);
  const raw = Array.from(bytes);
  switch (t.kind) {
    case "base":
      if (t.encoding === "float") return { kind: "scalar", text: readFloat(bytes), raw };
      if (t.encoding === "bool") return { kind: "scalar", text: bytes.some((b) => b !== 0) ? "true" : "false", raw };
      if (t.encoding === "char") return { kind: "scalar", text: `${readInt(bytes, t.signed ?? t.name !== "unsigned char")} ${charText(bytes[0]!)}`, raw };
      return { kind: "scalar", text: readInt(bytes, t.encoding === "signed"), raw };
    case "enum": {
      const v = readInt(bytes, t.signed ?? t.values.some((e) => e.value < 0));
      const name = t.values.find((e) => String(e.value) === v)?.name;
      return { kind: "scalar", text: name ? `${name} (${v})` : v, raw };
    }
    case "pointer": {
      const p = Number(readInt(bytes, false));
      const target = types.resolve(t.target);
      const preview = target?.kind === "base" && target.encoding === "char" && p !== 0 ? stringPreview(p, mem) : undefined;
      return { kind: "scalar", text: p === 0 ? "NULL" : `0x${p.toString(16).padStart(8, "0")}`, raw, ...(preview !== undefined ? { preview } : {}) };
    }
    default:
      return unavailable("unsupported type");
  }
}

function formatArray(types: Types, t: Extract<TypeInfo, { kind: "array" }>, addr: number, mem: MemoryReader, depth: number, budget: ValueBudget): Value {
  if (t.count === null) return unavailable("array of unknown size");
  const elemSize = types.size(t.element);
  if (elemSize === null || !Number.isSafeInteger(elemSize) || elemSize < 1) return unavailable("unknown element size");
  const elements: { label: string; value: Value }[] = [];
  for (let i = 0; i < Math.min(t.count, MAX_ELEMENTS) && budget.remaining > 0; i++) elements.push({ label: `[${i}]`, value: formatValue(types, t.element, addr + i * elemSize, mem, depth + 1, budget) });
  return { kind: "aggregate", elements, truncated: elements.length < t.count };
}

function stringPreview(p: number, mem: MemoryReader): string | undefined {
  let s = "";
  for (let i = 0; i < 64; i++) {
    const b = mem.read(p + i, 1);
    if (!b) return undefined;
    if (b[0] === 0) return s;
    s += b[0]! >= 32 && b[0]! < 127 ? String.fromCharCode(b[0]!) : `\\x${b[0]!.toString(16).padStart(2, "0")}`;
  }
  return `${s}…`;
}

export function functionAt(info: DebugInfoResult, pc: number): FunctionInfo | undefined {
  return info.functions.find((f) => pc >= f.lowPc && pc < f.highPc);
}

export function lineAt(info: DebugInfoResult, pc: number): number | null {
  let best: number | null = null;
  for (const l of info.lineTable) {
    if (l.endSequence) continue;
    if (l.address <= pc) best = l.line; else break;
  }
  return best;
}

/** Value of the frame base for this activation, or why it cannot be known at this pc. */
export function frameBaseOf(fn: FunctionInfo, act: ActivationInput): number | { reason: string } {
  if (fn.frameBase.kind !== "reg" || fn.frameBase.reg !== 8) return { reason: "the frame base is not s0 (optimized code): it cannot be computed yet" };
  if (act.s0 !== undefined) {
    if ("available" in fn.body) return { reason: fn.body.reason };
    if (act.pc < fn.body.start) return { reason: "the function frame is still being set up (prologue)" };
    if (act.pc >= fn.body.end) return { reason: "the function frame is already being torn down (epilogue)" };
    return act.s0 >>> 0;
  }
  if (act.spAtCall !== undefined && "bytes" in fn.frameSize) return (act.spAtCall + fn.frameSize.bytes) >>> 0; // s0 == CFA == sp + frame size
  return { reason: "the stack pointer of this activation is not known" };
}

function variableView(types: Types, v: VariableInfo, base: number | { reason: string }, mem: MemoryReader, budget: ValueBudget): VariableView {
  const typeName = types.name(v.typeId);
  const size = types.size(v.typeId);
  const view = (address: number | null, value: Value): VariableView => ({ name: v.name, isParameter: v.isParameter, typeId: v.typeId, typeName, size, address, value });
  switch (v.location.kind) {
    case "unsupported": return view(null, unavailable(v.location.reason));
    case "reg": return view(null, unavailable("the variable lives in a register; reading it will be added with register values"));
    case "addr": return view(v.location.address, formatValue(types, v.typeId, v.location.address, mem, 0, budget));
    case "fbreg": {
      if (typeof base !== "number") return view(null, unavailable(base.reason));
      const address = (base + v.location.offset) >>> 0;
      return view(address, formatValue(types, v.typeId, address, mem, 0, budget));
    }
  }
}

/** The variables of one activation that are in scope at its pc, with their values. */
export function inspectActivation(info: DebugInfoResult, act: ActivationInput, mem: MemoryReader, types = new Types(info.types)): ActivationView | null {
  const fn = functionAt(info, act.pc);
  if (!fn) return null;
  const base = frameBaseOf(fn, act);
  const inScope = fn.variables.filter((v) => act.pc >= v.scope.lowPc && act.pc < v.scope.highPc);
  // A name declared in an inner block hides the outer one: keep the innermost (narrowest scope) per name.
  const byName = new Map<string, VariableInfo>();
  for (const v of inScope) {
    const prev = byName.get(v.name);
    if (!prev || v.scope.highPc - v.scope.lowPc < prev.scope.highPc - prev.scope.lowPc) byName.set(v.name, v);
  }
  const budget = { remaining: MAX_NODES };
  return { function: fn.name, pc: act.pc, line: lineAt(info, act.pc), frameBase: base, variables: [...byName.values()].slice(0, MAX_VARIABLES).map((v) => variableView(types, v, base, mem, budget)) };
}

export function inspectGlobals(info: DebugInfoResult, mem: MemoryReader, types = new Types(info.types)): VariableView[] {
  const budget = { remaining: MAX_NODES };
  return info.globals.slice(0, MAX_VARIABLES).map((g) => {
    const v: VariableInfo = { name: g.name, typeId: g.typeId, isParameter: false, declLine: g.declLine, scope: { lowPc: 0, highPc: 0xffffffff }, location: { kind: "addr", address: g.address } };
    return variableView(types, v, 0, mem, budget);
  });
}

/**
 * Heuristic for the trace: an access by a function's body to its own frame that hits no variable (and no
 * saved-register slot) is probably an array index out of bounds. Accesses that land inside another valid
 * variable of the same frame cannot be detected this way.
 */
export function makeStackChecker(info: DebugInfoResult) {
  const types = new Types(info.types);
  return (a: { step: number; pc: number; addr: number; size: number; write: boolean; baseReg: number; regs: Int32Array }) => {
    // Direct frame-slot accesses (base s0 or sp) are the compiler's own: named variables, spills, the return
    // value, saved registers. An out-of-bounds index produces a computed pointer instead.
    if (a.baseReg === 8 || a.baseReg === 2) return null;
    const fn = functionAt(info, a.pc);
    if (!fn || "available" in fn.body || "available" in fn.frameSize) return null;
    if (a.pc < fn.body.start || a.pc >= fn.body.end) return null;
    const s0 = a.regs[8]! >>> 0;
    const frameLow = s0 - fn.frameSize.bytes;
    if (a.addr < frameLow || a.addr >= s0) return null; // not this frame (other frames are reached legitimately through pointers)
    const vars = fn.variables.filter((v) => v.location.kind === "fbreg");
    const extent = (v: VariableInfo) => {
      const start = (s0 + (v.location as { offset: number }).offset) >>> 0;
      return { v, start, end: start + (types.size(v.typeId) ?? 0) };
    };
    const all = vars.map(extent);
    if (all.some((e) => a.addr >= e.start && a.addr + a.size <= e.end)) return null;
    const arrays = all.filter((e) => types.resolve(e.v.typeId)?.kind === "array");
    const near = arrays.sort((x, y) => Math.abs(a.addr - x.start) - Math.abs(a.addr - y.start))[0];
    const hex = (v: number) => `0x${(v >>> 0).toString(16)}`;
    return {
      kind: "stack-out-of-bounds" as const, step: a.step, pc: a.pc, address: a.addr, size: a.size,
      message: `Possible access outside a local array in ${fn.name}: ${a.write ? "write" : "read"} at ${hex(a.addr)} through a computed pointer, in an area of the frame that belongs to no variable${a.addr >= s0 - 8 ? " (these are the saved copies of s0 and of the return address)" : ""}.`,
      evidence: near
        ? `The nearest array is "${near.v.name}" (${types.name(near.v.typeId)}), from ${hex(near.start)} to ${hex(near.end)}.`
        : `The frame of ${fn.name} runs from ${hex(frameLow)} to ${hex(s0)}.`,
    };
  };
}
