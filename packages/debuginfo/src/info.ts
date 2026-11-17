import { Reader, cstringAt } from "./reader";

export const TAG = {
  array_type: 0x01, enumeration_type: 0x04, formal_parameter: 0x05, lexical_block: 0x0b, member: 0x0d, pointer_type: 0x0f,
  compile_unit: 0x11, structure_type: 0x13, subroutine_type: 0x15, typedef: 0x16, union_type: 0x17, unspecified_parameters: 0x18,
  inlined_subroutine: 0x1d, subrange_type: 0x21, base_type: 0x24, const_type: 0x26, enumerator: 0x28, subprogram: 0x2e,
  variable: 0x34, volatile_type: 0x35, restrict_type: 0x37, unspecified_type: 0x3b, atomic_type: 0x47,
} as const;

export const AT = {
  sibling: 0x01, location: 0x02, name: 0x03, byte_size: 0x0b, bit_size: 0x0d, stmt_list: 0x10, low_pc: 0x11, high_pc: 0x12,
  comp_dir: 0x1b, const_value: 0x1c, upper_bound: 0x2f, count: 0x37, data_member_location: 0x38, decl_line: 0x3b,
  declaration: 0x3c, encoding: 0x3e, frame_base: 0x40, type: 0x49, ranges: 0x55, str_offsets_base: 0x72, addr_base: 0x73,
  data_bit_offset: 0x6b,
} as const;

const F = {
  addr: 0x01, block2: 0x03, block4: 0x04, data2: 0x05, data4: 0x06, data8: 0x07, string: 0x08, block: 0x09, block1: 0x0a, data1: 0x0b,
  flag: 0x0c, sdata: 0x0d, strp: 0x0e, udata: 0x0f, ref_addr: 0x10, ref1: 0x11, ref2: 0x12, ref4: 0x13, ref8: 0x14, ref_udata: 0x15,
  indirect: 0x16, sec_offset: 0x17, exprloc: 0x18, flag_present: 0x19, strx: 0x1a, addrx: 0x1b, data16: 0x1e, line_strp: 0x1f,
  implicit_const: 0x21, loclistx: 0x22, rnglistx: 0x23, strx1: 0x25, strx2: 0x26, strx3: 0x27, strx4: 0x28,
  addrx1: 0x29, addrx2: 0x2a, addrx3: 0x2b, addrx4: 0x2c,
} as const;

/** Attribute values after decoding; strx/addrx are resolved once the unit's bases are known. */
export type Value = number | string | boolean | Uint8Array | { ref: number } | { strx: number } | { addrx: number } | { sec: number } | { loclistx: number };

export interface Attr { form: number; value: Value }

export interface Die {
  offset: number;
  tag: number;
  attrs: Map<number, Attr>;
  children: Die[];
  parent: Die | null;
  unit: Unit;
}

export interface Unit {
  offset: number;
  version: number;
  addressSize: number;
  root: Die;
  dies: Map<number, Die>;
  strOffsetsBase: number;
  addrBase: number;
}

interface AbbrevEntry { tag: number; hasChildren: boolean; specs: { at: number; form: number; implicit?: number }[] }

function parseAbbrevs(debugAbbrev: Uint8Array, offset: number): Map<number, AbbrevEntry> {
  const r = new Reader(debugAbbrev, offset);
  const out = new Map<number, AbbrevEntry>();
  for (;;) {
    const code = r.uleb();
    if (code === 0) break;
    const tag = r.uleb();
    const hasChildren = r.u8() !== 0;
    const specs: AbbrevEntry["specs"] = [];
    for (;;) {
      const at = r.uleb(), form = r.uleb();
      if (at === 0 && form === 0) break;
      specs.push({ at, form, implicit: form === F.implicit_const ? r.sleb() : undefined });
    }
    out.set(code, { tag, hasChildren, specs });
  }
  return out;
}

function readValue(r: Reader, form: number, unit: { offset: number; addressSize: number }, implicit?: number): Value {
  switch (form) {
    case F.addr: return unit.addressSize === 8 ? r.u64() : r.u32();
    case F.data1: return r.u8();
    case F.data2: return r.u16();
    case F.data4: return r.u32();
    case F.data8: return r.u64();
    case F.data16: return r.slice(16);
    case F.sdata: return r.sleb();
    case F.udata: return r.uleb();
    case F.implicit_const: return implicit ?? 0;
    case F.flag: return r.u8() !== 0;
    case F.flag_present: return true;
    case F.string: return r.cstring();
    case F.strp: case F.line_strp: return { sec: r.u32() }; // resolved by the caller (different string sections)
    case F.strx: return { strx: r.uleb() };
    case F.strx1: return { strx: r.u8() };
    case F.strx2: return { strx: r.u16() };
    case F.strx3: return { strx: r.u24() };
    case F.strx4: return { strx: r.u32() };
    case F.addrx: return { addrx: r.uleb() };
    case F.addrx1: return { addrx: r.u8() };
    case F.addrx2: return { addrx: r.u16() };
    case F.addrx3: return { addrx: r.u24() };
    case F.addrx4: return { addrx: r.u32() };
    case F.ref1: return { ref: unit.offset + r.u8() };
    case F.ref2: return { ref: unit.offset + r.u16() };
    case F.ref4: return { ref: unit.offset + r.u32() };
    case F.ref8: return { ref: unit.offset + r.u64() };
    case F.ref_udata: return { ref: unit.offset + r.uleb() };
    case F.ref_addr: return { ref: r.u32() };
    case F.sec_offset: return { sec: r.u32() };
    case F.exprloc: case F.block: return r.slice(r.uleb());
    case F.block1: return r.slice(r.u8());
    case F.block2: return r.slice(r.u16());
    case F.block4: return r.slice(r.u32());
    case F.loclistx: return { loclistx: r.uleb() };
    case F.rnglistx: return { loclistx: r.uleb() };
    case F.indirect: {
      const resolved = r.uleb();
      if (resolved === F.indirect || resolved === F.implicit_const) throw new Error("Invalid indirect DWARF form.");
      return readValue(r, resolved, unit);
    }
    default: throw new Error(`unsupported DWARF form 0x${form.toString(16)}`);
  }
}

export interface Sections {
  info: Uint8Array;
  abbrev: Uint8Array;
  str: Uint8Array;
  lineStr: Uint8Array;
  strOffsets: Uint8Array;
  addr: Uint8Array;
}

/** Parses every compilation unit of .debug_info into a tree of DIEs. */
export function parseUnits(s: Sections): Unit[] {
  const units: Unit[] = [];
  const r = new Reader(s.info);
  while (!r.done) {
    const offset = r.pos;
    const length = r.u32();
    const end = r.pos + length;
    if (length < 8 || end > s.info.length) throw new RangeError("Invalid DWARF compilation unit length.");
    r.limit = end;
    const version = r.u16();
    if (version !== 5) throw new Error(`unsupported DWARF version ${version} (only DWARF 5 is supported)`);
    const unitType = r.u8();
    const addressSize = r.u8();
    const abbrevOffset = r.u32();
    if (unitType !== 1) { r.pos = end; r.limit = s.info.length; continue; } // only DW_UT_compile
    if (addressSize !== 4) throw new Error("Unsupported DWARF address size.");
    const abbrevs = parseAbbrevs(s.abbrev, abbrevOffset);
    const unit: Unit = { offset, version, addressSize, root: undefined as unknown as Die, dies: new Map(), strOffsetsBase: 8, addrBase: 8 };
    const stack: Die[] = [];
    while (r.pos < end) {
      const dieOffset = r.pos;
      const code = r.uleb();
      if (code === 0) { stack.pop(); continue; }
      const ab = abbrevs.get(code);
      if (!ab) throw new Error(`unknown abbreviation ${code} at 0x${dieOffset.toString(16)}`);
      const die: Die = { offset: dieOffset, tag: ab.tag, attrs: new Map(), children: [], parent: stack[stack.length - 1] ?? null, unit };
      for (const spec of ab.specs) die.attrs.set(spec.at, { form: spec.form, value: readValue(r, spec.form, unit, spec.implicit) });
      unit.dies.set(dieOffset, die);
      if (die.parent) die.parent.children.push(die); else unit.root = die;
      if (ab.hasChildren) stack.push(die);
      if (stack.length > 128 || unit.dies.size > 131_072) throw new RangeError("DWARF debug information is too large.");
    }
    r.pos = end;
    r.limit = s.info.length;
    if (!unit.root) throw new Error("DWARF compilation unit has no root.");
    resolveUnit(unit, s);
    units.push(unit);
  }
  return units;
}

function resolveUnit(unit: Unit, s: Sections): void {
  const root = unit.root;
  const num = (at: number): number | undefined => { const v = root.attrs.get(at)?.value; return typeof v === "number" ? v : undefined; };
  unit.strOffsetsBase = num(AT.str_offsets_base) ?? 8;
  unit.addrBase = num(AT.addr_base) ?? 8;
  const strOffsets = new DataView(s.strOffsets.buffer, s.strOffsets.byteOffset, s.strOffsets.byteLength);
  for (const die of unit.dies.values()) {
    for (const attr of die.attrs.values()) {
      const v = attr.value;
      if (typeof v !== "object" || v instanceof Uint8Array) continue;
      if ("strx" in v) attr.value = cstringAt(s.str, strOffsets.getUint32(unit.strOffsetsBase + 4 * v.strx, true));
      else if ("sec" in v && attr.form === F.strp) attr.value = cstringAt(s.str, v.sec);
      else if ("sec" in v && attr.form === F.line_strp) attr.value = cstringAt(s.lineStr, v.sec);
    }
  }
}

export function addrAt(unit: Unit, addrSection: Uint8Array, index: number): number {
  return new DataView(addrSection.buffer, addrSection.byteOffset, addrSection.byteLength).getUint32(unit.addrBase + 4 * index, true);
}

export const attrString = (d: Die, at: number): string | undefined => { const v = d.attrs.get(at)?.value; return typeof v === "string" ? v : undefined; };
export const attrNumber = (d: Die, at: number): number | undefined => { const v = d.attrs.get(at)?.value; return typeof v === "number" ? v : undefined; };
export const attrRef = (d: Die, at: number): number | undefined => { const v = d.attrs.get(at)?.value; return typeof v === "object" && v !== null && !(v instanceof Uint8Array) && "ref" in v ? v.ref : undefined; };
export const attrBlock = (d: Die, at: number): Uint8Array | undefined => { const v = d.attrs.get(at)?.value; return v instanceof Uint8Array ? v : undefined; };
export const attrSecOffset = (d: Die, at: number): number | undefined => { const v = d.attrs.get(at)?.value; return typeof v === "object" && v !== null && !(v instanceof Uint8Array) && "sec" in v ? v.sec : undefined; };
