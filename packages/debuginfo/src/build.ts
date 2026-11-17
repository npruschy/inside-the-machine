import { parseFrames } from "./frame";
import { AT, TAG, addrAt, attrBlock, attrNumber, attrRef, attrSecOffset, attrString, parseUnits, type Die, type Sections, type Unit } from "./info";
import { parseLineProgram } from "./line";
import { Reader } from "./reader";
import { DebugInfoError, readElfSections, type ElfSections } from "./sections";
import type { DebugInfoResult, FieldInfo, FrameBase, FunctionInfo, GlobalInfo, LineEntry, TypeInfo, VariableInfo, VariableLocation } from "./types";

const DW_OP = { addr: 0x03, fbreg: 0x91, addrx: 0xa1, call_frame_cfa: 0x9c, reg0: 0x50, reg31: 0x6f, breg0: 0x70, breg31: 0x8f, piece: 0x93, stack_value: 0x9f, entry_value: 0xa3 };
const ENCODING: Record<number, "signed" | "unsigned" | "float" | "bool" | "char"> = { 1: "unsigned", 2: "bool", 4: "float", 5: "signed", 6: "char", 7: "unsigned", 8: "char", 0x10: "char" };

function opName(op: number): string {
  if (op === DW_OP.piece) return "DW_OP_piece (variable split across locations)";
  if (op === DW_OP.stack_value) return "DW_OP_stack_value (value computed, not stored in memory)";
  if (op === DW_OP.entry_value) return "DW_OP_entry_value";
  if (op >= DW_OP.breg0 && op <= DW_OP.breg31) return `DW_OP_breg${op - DW_OP.breg0} (register plus offset)`;
  return `DW_OP_0x${op.toString(16)}`;
}

function parseLocation(die: Die, sections: Sections): VariableLocation {
  const attr = die.attrs.get(AT.location);
  if (!attr) {
    return { kind: "unsupported", reason: attr === undefined && die.attrs.has(AT.const_value)
      ? "constant folded by the compiler (DW_AT_const_value): no storage"
      : "no location: the variable was optimised away or has no storage at this level" };
  }
  const expr = attr.value;
  if (!(expr instanceof Uint8Array)) {
    return { kind: "unsupported", reason: "location list: the variable moves between locations during execution (typical of optimised code)" };
  }
  const r = new Reader(expr);
  const op = r.u8();
  const single = () => r.done;
  if (op === DW_OP.fbreg) { const offset = r.sleb(); if (single()) return { kind: "fbreg", offset }; }
  else if (op === DW_OP.addr) { const address = r.u32(); if (single()) return { kind: "addr", address }; }
  else if (op === DW_OP.addrx) { const idx = r.uleb(); if (single()) return { kind: "addr", address: addrAt(die.unit, sections.addr, idx) }; }
  else if (op >= DW_OP.reg0 && op <= DW_OP.reg31) { if (single()) return { kind: "reg", reg: op - DW_OP.reg0 }; }
  return { kind: "unsupported", reason: `unsupported DWARF location expression starting with ${opName(op)}` };
}

function parseFrameBase(die: Die): FrameBase {
  const e = attrBlock(die, AT.frame_base);
  if (!e || e.length === 0) return { kind: "unsupported", reason: "the function has no DW_AT_frame_base" };
  if (e.length === 1 && e[0]! >= DW_OP.reg0 && e[0]! <= DW_OP.reg31) return { kind: "reg", reg: e[0]! - DW_OP.reg0 };
  if (e.length === 1 && e[0] === DW_OP.call_frame_cfa) return { kind: "cfa" };
  return { kind: "unsupported", reason: `unsupported frame base expression 0x${e[0]!.toString(16)}` };
}

function pcRange(die: Die, sections: Sections): { lowPc: number; highPc: number } | null {
  const low = die.attrs.get(AT.low_pc);
  const high = die.attrs.get(AT.high_pc);
  if (!low || !high) return null;
  const toAddr = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "object" && v !== null && "addrx" in v ? addrAt(die.unit, sections.addr, (v as { addrx: number }).addrx) : null);
  const lowPc = toAddr(low.value);
  if (lowPc === null || typeof high.value !== "number") return null;
  const isAddr = high.form === 0x01;
  return { lowPc, highPc: isAddr ? high.value : lowPc + high.value };
}

/** Analyses `addi sp, sp, -N` in the first instructions when no CFI covers the function. */
function prologueFrameSize(elf: ElfSections, lowPc: number): number | null {
  const code = elf.readCode(lowPc, 16);
  if (!code) return null;
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  for (let i = 0; i < 4; i++) {
    const w = dv.getUint32(i * 4, true);
    const isAddiSp = (w & 0x7f) === 0x13 && ((w >>> 7) & 31) === 2 && ((w >>> 15) & 31) === 2 && ((w >>> 12) & 7) === 0;
    if (isAddiSp && w >> 20 < 0) return -(w >> 20);
  }
  return null;
}

/**
 * Body of a function: from the line table's prologue_end to the first `lw s0, N(sp)` after it (the epilogue
 * restoring the caller's frame pointer). Only meaningful when the frame base is s0, as Clang emits at -O0.
 */
function functionBody(elf: ElfSections, lines: LineEntry[], lowPc: number, highPc: number): { start: number; end: number } | { available: false; reason: string } {
  const pe = lines.find((l) => l.prologueEnd && l.address >= lowPc && l.address < highPc);
  if (!pe) return { available: false, reason: "the line table does not mark the end of this function's prologue" };
  const code = elf.readCode(pe.address, highPc - pe.address);
  if (!code) return { available: false, reason: "the function's code is not in a loadable segment" };
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  for (let off = 0; off + 4 <= code.length; off += 4) {
    const w = dv.getUint32(off, true);
    const isLoadS0 = (w & 0x7f) === 0x03 && ((w >>> 12) & 7) === 2 && ((w >>> 7) & 31) === 8 && ((w >>> 15) & 31) === 2;
    if (isLoadS0) return { start: pe.address, end: pe.address + off };
  }
  return { start: pe.address, end: highPc };
}

function collectVariables(die: Die, scope: { lowPc: number; highPc: number }, sections: Sections, out: VariableInfo[]): void {
  for (const child of die.children) {
    if (child.tag === TAG.variable || child.tag === TAG.formal_parameter) {
      const name = attrString(child, AT.name);
      if (name === undefined) continue;
      out.push({
        name, typeId: attrRef(child, AT.type) ?? null, isParameter: child.tag === TAG.formal_parameter,
        declLine: attrNumber(child, AT.decl_line) ?? null, scope, location: parseLocation(child, sections),
      });
    } else if (child.tag === TAG.lexical_block || child.tag === TAG.inlined_subroutine) {
      collectVariables(child, pcRange(child, sections) ?? scope, sections, out);
    }
  }
}

function buildTypes(unit: Unit): TypeInfo[] {
  const types: TypeInfo[] = [];
  const ref = (d: Die): number | null => attrRef(d, AT.type) ?? null;
  const size = (d: Die): number => attrNumber(d, AT.byte_size) ?? 0;
  for (const die of unit.dies.values()) {
    const id = die.offset;
    switch (die.tag) {
      case TAG.base_type: {
        const code = attrNumber(die, AT.encoding) ?? 0;
        const encoding = ENCODING[code] ?? "unsigned";
        types.push({ id, kind: "base", name: attrString(die, AT.name) ?? "?", size: size(die), encoding, ...(encoding === "char" ? { signed: code === 6 } : {}) });
        break;
      }
      case TAG.pointer_type:
        types.push({ id, kind: "pointer", size: attrNumber(die, AT.byte_size) ?? unit.addressSize, target: ref(die) });
        break;
      case TAG.typedef:
        types.push({ id, kind: "typedef", name: attrString(die, AT.name) ?? "?", target: ref(die) });
        break;
      case TAG.const_type: case TAG.volatile_type: case TAG.restrict_type: case TAG.atomic_type: {
        const q = die.tag === TAG.const_type ? "const" : die.tag === TAG.volatile_type ? "volatile" : die.tag === TAG.restrict_type ? "restrict" : "atomic";
        types.push({ id, kind: "qualified", qualifiers: [q], target: ref(die) });
        break;
      }
      case TAG.array_type: types.push(...arrayTypes(die)); break;
      case TAG.structure_type: case TAG.union_type: types.push(structType(die)); break;
      case TAG.enumeration_type: {
        const underlying = unit.dies.get(ref(die) ?? -1);
        const code = attrNumber(die, AT.encoding) ?? (underlying ? attrNumber(underlying, AT.encoding) : undefined);
        const signed = code === undefined
          ? die.children.some((c) => (attrNumber(c, AT.const_value) ?? 0) < 0)
          : code === 5 || code === 6;
        types.push({
          id, kind: "enum", name: attrString(die, AT.name) ?? null, size: size(die), signed,
          values: die.children.filter((c) => c.tag === TAG.enumerator).map((c) => ({ name: attrString(c, AT.name) ?? "?", value: attrNumber(c, AT.const_value) ?? 0 })),
        });
        break;
      }
      case TAG.subroutine_type:
        types.push({
          id, kind: "function", returnType: ref(die),
          params: die.children.filter((c) => c.tag === TAG.formal_parameter).map(ref),
          variadic: die.children.some((c) => c.tag === TAG.unspecified_parameters),
        });
        break;
      default: break;
    }
  }
  return types;
}

/** A DWARF array with several subranges becomes nested one-dimensional arrays (synthetic negative ids). */
function arrayTypes(die: Die): TypeInfo[] {
  const dims = die.children.filter((c) => c.tag === TAG.subrange_type).map((c) => {
    const count = attrNumber(c, AT.count);
    const upper = attrNumber(c, AT.upper_bound);
    return count ?? (upper !== undefined ? upper + 1 : null);
  });
  const element = attrRef(die, AT.type) ?? null;
  const out: TypeInfo[] = [];
  const idFor = (k: number): number => (k === 0 ? die.offset : -(die.offset * 16 + k));
  for (let k = 0; k < Math.max(dims.length, 1); k++) {
    out.push({ id: idFor(k), kind: "array", element: k === dims.length - 1 || dims.length === 0 ? element : idFor(k + 1), count: dims[k] ?? null });
  }
  return out;
}

function structType(die: Die): TypeInfo {
  const fields: FieldInfo[] = die.children.filter((c) => c.tag === TAG.member).map((c) => ({
    name: attrString(c, AT.name) ?? "", typeId: attrRef(c, AT.type) ?? null,
    offset: attrNumber(c, AT.data_member_location) ?? 0, bitSize: attrNumber(c, AT.bit_size) ?? null,
  }));
  return {
    id: die.offset, kind: die.tag === TAG.union_type ? "union" : "struct", name: attrString(die, AT.name) ?? null,
    size: attrNumber(die, AT.byte_size) ?? 0, fields, incomplete: die.attrs.has(AT.declaration),
  };
}

/** Parses the DWARF 5 information Clang embeds in a RISC-V ELF. Throws DebugInfoError if there is none. */
export function parseDebugInfo(elfBytes: Uint8Array): DebugInfoResult {
  const elf = readElfSections(elfBytes);
  const get = (n: string) => elf.sections.get(n);
  const info = get(".debug_info"), abbrev = get(".debug_abbrev");
  if (!info || !abbrev) throw new DebugInfoError("the ELF has no DWARF debug information (compile with -g)");
  const empty = new Uint8Array(0);
  const sections: Sections = { info, abbrev, str: get(".debug_str") ?? empty, lineStr: get(".debug_line_str") ?? empty, strOffsets: get(".debug_str_offsets") ?? empty, addr: get(".debug_addr") ?? empty };
  const units = parseUnits(sections);
  const frames = parseFrames(get(".debug_frame"));

  const result: DebugInfoResult = { lineTable: [], functions: [], types: [], globals: [], files: [], dieCount: 0 };
  for (const unit of units) {
    result.dieCount += unit.dies.size;
    const stmt = attrSecOffset(unit.root, AT.stmt_list);
    const debugLine = get(".debug_line");
    if (stmt !== undefined && debugLine) {
      const lp = parseLineProgram(debugLine, stmt, { lineStr: sections.lineStr, str: sections.str });
      result.files = lp.files;
      const rows: LineEntry[] = lp.rows.map((r) => ({ address: r.address, file: lp.files[r.file] ?? `file#${r.file}`, line: r.line, column: r.column, isStmt: r.isStmt, endSequence: r.endSequence, prologueEnd: r.prologueEnd }));
      result.lineTable.push(...rows);
    }
    result.types.push(...buildTypes(unit));
    for (const die of unit.root.children) {
      if (die.tag === TAG.subprogram) {
        const range = pcRange(die, sections);
        if (!range) continue;
        const variables: VariableInfo[] = [];
        collectVariables(die, range, sections, variables);
        const cfi = frames.frameSizes.get(range.lowPc);
        const prologue = cfi === undefined ? prologueFrameSize(elf, range.lowPc) : null;
        const fn: FunctionInfo = {
          name: attrString(die, AT.name) ?? `fn_${range.lowPc.toString(16)}`, ...range, declLine: attrNumber(die, AT.decl_line) ?? null,
          frameBase: parseFrameBase(die),
          body: functionBody(elf, result.lineTable, range.lowPc, range.highPc),
          frameSize: cfi !== undefined ? { bytes: cfi, source: "cfi" }
            : prologue !== null ? { bytes: prologue, source: "prologue" }
            : { available: false, reason: "no CFI for this function and no recognisable `addi sp, sp, -N` in its prologue" },
          variables,
        };
        result.functions.push(fn);
      } else if (die.tag === TAG.variable) {
        const name = attrString(die, AT.name);
        const loc = parseLocation(die, sections);
        if (name !== undefined && loc.kind === "addr") {
          const g: GlobalInfo = { name, address: loc.address, typeId: attrRef(die, AT.type) ?? null, declLine: attrNumber(die, AT.decl_line) ?? null };
          result.globals.push(g);
        }
      }
    }
  }
  return result;
}
