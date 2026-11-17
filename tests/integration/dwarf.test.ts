// Checks the TypeScript DWARF parser against the native llvm-dwarfdump for every program of the corpus.
// Inputs are produced by tools/dwarf/dump-corpus.mts; the test FAILS if they are missing.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDebugInfo, type DebugInfoResult, type TypeInfo } from "../../packages/debuginfo/src/index";
import { readElfSections } from "../../packages/debuginfo/src/sections";
import { ROOT } from "./support";

const elfDir = path.join(ROOT, "build-out/corpus-elf");
const dumpDir = path.join(ROOT, "build-out/dwarfdump");
const names = fs.existsSync(elfDir) ? fs.readdirSync(elfDir).filter((f) => f.endsWith(".elf")).map((f) => f.slice(0, -4)).sort() : [];

// ---- tiny parser for llvm-dwarfdump --debug-info text ----------------------------------------------------------

interface DDie { offset: number; tag: string; attrs: Map<string, string>; children: DDie[]; parent: DDie | null }

function parseInfoText(text: string): DDie {
  let root: DDie | undefined;
  const stack: DDie[] = [];
  let current: DDie | undefined;
  for (const line of text.split("\n")) {
    const head = /^0x([0-9a-f]+):( *)(DW_TAG_\w+|NULL)\s*$/.exec(line);
    if (head) {
      const depth = (head[2]!.length - 1) / 2;
      if (head[3] === "NULL") { stack.length = depth; continue; }
      stack.length = depth;
      const die: DDie = { offset: parseInt(head[1]!, 16), tag: head[3]!, attrs: new Map(), children: [], parent: stack[depth - 1] ?? null };
      die.parent?.children.push(die);
      stack[depth] = die;
      current = die;
      root ??= die;
      continue;
    }
    const attr = /^\s+(DW_AT_\w+)\t(.*)$/.exec(line);
    if (attr && current) current.attrs.set(attr[1]!, attr[2]!);
  }
  if (!root) throw new Error("no DIEs found in dwarfdump output");
  return root;
}

const str = (v: string | undefined) => (v === undefined ? undefined : /^\("(.*)"\)$/.exec(v)?.[1]);
const hex = (v: string | undefined) => { const m = v === undefined ? null : /\((0x[0-9a-f]+)/.exec(v); return m ? parseInt(m[1]!, 16) : undefined; };
const dec = (v: string | undefined) => { const m = v === undefined ? null : /^\((-?\d+)\)$/.exec(v); return m ? Number(m[1]) : hex(v); };
const typeRef = (v: string | undefined) => hex(v) ?? null;

function dwarfLocation(v: string | undefined): string {
  if (!v) return "none";
  const fb = /DW_OP_fbreg (-?\d+)/.exec(v);
  if (fb) return `fbreg ${fb[1]}`;
  if (/DW_OP_addrx/.test(v)) return "addr";
  const reg = /DW_OP_reg(\d+)/.exec(v);
  if (reg) return `reg ${reg[1]}`;
  return "unsupported";
}

// ---- normalised views ------------------------------------------------------------------------------------------

function normDwarfFunctions(cu: DDie) {
  const out: unknown[] = [];
  for (const fn of cu.children.filter((d) => d.tag === "DW_TAG_subprogram" && d.attrs.has("DW_AT_low_pc"))) {
    const range = { low: hex(fn.attrs.get("DW_AT_low_pc"))!, high: hex(fn.attrs.get("DW_AT_high_pc"))! };
    const vars: unknown[] = [];
    const walk = (d: DDie, scope: { low: number; high: number }) => {
      for (const c of d.children) {
        if (c.tag === "DW_TAG_variable" || c.tag === "DW_TAG_formal_parameter") {
          if (c.attrs.has("DW_AT_name")) vars.push({ name: str(c.attrs.get("DW_AT_name")), param: c.tag === "DW_TAG_formal_parameter", type: typeRef(c.attrs.get("DW_AT_type")), line: dec(c.attrs.get("DW_AT_decl_line")) ?? null, loc: dwarfLocation(c.attrs.get("DW_AT_location")), scope });
        } else if (c.tag === "DW_TAG_lexical_block") {
          walk(c, c.attrs.has("DW_AT_low_pc") ? { low: hex(c.attrs.get("DW_AT_low_pc"))!, high: hex(c.attrs.get("DW_AT_high_pc"))! } : scope);
        }
      }
    };
    walk(fn, range);
    out.push({ name: str(fn.attrs.get("DW_AT_name")), ...range, line: dec(fn.attrs.get("DW_AT_decl_line")) ?? null, frameBase: dwarfLocation(fn.attrs.get("DW_AT_frame_base")), vars });
  }
  return out;
}

function normOurFunctions(r: DebugInfoResult) {
  return r.functions.map((f) => ({
    name: f.name, low: f.lowPc, high: f.highPc, line: f.declLine,
    frameBase: f.frameBase.kind === "reg" ? `reg ${f.frameBase.reg}` : f.frameBase.kind,
    vars: f.variables.map((v) => ({
      name: v.name, param: v.isParameter, type: v.typeId, line: v.declLine,
      loc: v.location.kind === "fbreg" ? `fbreg ${v.location.offset}` : v.location.kind === "reg" ? `reg ${v.location.reg}` : v.location.kind === "addr" ? "addr" : "unsupported",
      scope: { low: v.scope.lowPc, high: v.scope.highPc },
    })),
  }));
}

const ATE: Record<string, string> = { DW_ATE_signed: "signed", DW_ATE_unsigned: "unsigned", DW_ATE_signed_char: "char", DW_ATE_unsigned_char: "char", DW_ATE_boolean: "bool", DW_ATE_float: "float", DW_ATE_UTF: "char", DW_ATE_address: "unsigned" };
const tname = (id: number | null) => (id === null ? "void" : `#${id.toString(16)}`);

function dwarfTypeView(d: DDie): string | null {
  const t = typeRef(d.attrs.get("DW_AT_type"));
  const size = hex(d.attrs.get("DW_AT_byte_size"));
  switch (d.tag) {
    case "DW_TAG_base_type": return `base ${str(d.attrs.get("DW_AT_name"))} ${size} ${ATE[/\((\w+)\)/.exec(d.attrs.get("DW_AT_encoding") ?? "")?.[1] ?? ""] ?? "?"}`;
    case "DW_TAG_pointer_type": return `ptr ${tname(t)} ${size ?? 4}`;
    case "DW_TAG_typedef": return `typedef ${str(d.attrs.get("DW_AT_name"))} ${tname(t)}`;
    case "DW_TAG_const_type": return `qual const ${tname(t)}`;
    case "DW_TAG_volatile_type": return `qual volatile ${tname(t)}`;
    case "DW_TAG_restrict_type": return `qual restrict ${tname(t)}`;
    case "DW_TAG_structure_type": case "DW_TAG_union_type": {
      const kind = d.tag === "DW_TAG_union_type" ? "union" : "struct";
      const fields = d.children.filter((c) => c.tag === "DW_TAG_member").map((m) => `${str(m.attrs.get("DW_AT_name")) ?? ""}:${tname(typeRef(m.attrs.get("DW_AT_type")))}@${hex(m.attrs.get("DW_AT_data_member_location")) ?? 0}${m.attrs.has("DW_AT_bit_size") ? `/b${hex(m.attrs.get("DW_AT_bit_size"))}` : ""}`);
      return `${kind} ${str(d.attrs.get("DW_AT_name")) ?? "-"} ${size ?? 0} ${d.attrs.has("DW_AT_declaration") ? "incomplete" : "complete"} {${fields.join(",")}}`;
    }
    case "DW_TAG_enumeration_type": return `enum ${str(d.attrs.get("DW_AT_name")) ?? "-"} ${size ?? 0} {${d.children.filter((c) => c.tag === "DW_TAG_enumerator").map((c) => `${str(c.attrs.get("DW_AT_name"))}=${dec(c.attrs.get("DW_AT_const_value"))}`).join(",")}}`;
    case "DW_TAG_array_type": {
      const dims = d.children.filter((c) => c.tag === "DW_TAG_subrange_type").map((c) => { const n = hex(c.attrs.get("DW_AT_count")); const u = hex(c.attrs.get("DW_AT_upper_bound")); return n ?? (u === undefined ? null : u + 1); });
      return `array [${dims.map((x) => x ?? "?").join("][")}] ${tname(t)}`;
    }
    case "DW_TAG_subroutine_type": return `fn (${d.children.filter((c) => c.tag === "DW_TAG_formal_parameter").map((c) => tname(typeRef(c.attrs.get("DW_AT_type")))).join(",")}${d.children.some((c) => c.tag === "DW_TAG_unspecified_parameters") ? ",..." : ""}) ${tname(t)}`;
    default: return null;
  }
}

function ourTypeView(t: TypeInfo, byId: Map<number, TypeInfo>): string {
  switch (t.kind) {
    case "base": return `base ${t.name} ${t.size} ${t.encoding}`;
    case "pointer": return `ptr ${tname(t.target)} ${t.size}`;
    case "typedef": return `typedef ${t.name} ${tname(t.target)}`;
    case "qualified": return `qual ${t.qualifiers[0]} ${tname(t.target)}`;
    case "struct": case "union": return `${t.kind} ${t.name ?? "-"} ${t.size} ${t.incomplete ? "incomplete" : "complete"} {${t.fields.map((f) => `${f.name}:${tname(f.typeId)}@${f.offset}${f.bitSize !== null ? `/b${f.bitSize}` : ""}`).join(",")}}`;
    case "enum": return `enum ${t.name ?? "-"} ${t.size} {${t.values.map((v) => `${v.name}=${v.value}`).join(",")}}`;
    case "array": {
      const dims: (number | null)[] = [];
      let cur: TypeInfo = t;
      for (;;) {
        dims.push((cur as Extract<TypeInfo, { kind: "array" }>).count);
        const next: TypeInfo | undefined = (cur as Extract<TypeInfo, { kind: "array" }>).element === null ? undefined : byId.get((cur as Extract<TypeInfo, { kind: "array" }>).element!);
        if (next && next.kind === "array" && next.id < 0) cur = next; else break;
      }
      const el = (cur as Extract<TypeInfo, { kind: "array" }>).element;
      return `array [${dims.map((x) => x ?? "?").join("][")}] ${tname(el)}`;
    }
    case "function": return `fn (${t.params.map(tname).join(",")}${t.variadic ? ",..." : ""}) ${tname(t.returnType)}`;
  }
}

function frameSizesFromText(text: string): Map<number, number> {
  const out = new Map<number, number>();
  let low: number | undefined;
  for (const line of text.split("\n")) {
    const fde = /FDE cie=\w+ pc=([0-9a-f]+)\.\.\./.exec(line);
    if (fde) { low = parseInt(fde[1]!, 16); out.set(low, 0); continue; }
    const off = /DW_CFA_def_cfa_offset: \+(\d+)/.exec(line);
    if (off && low !== undefined) out.set(low, Math.max(out.get(low)!, Number(off[1])));
  }
  return out;
}

function lineRowsFromText(text: string) {
  const rows: { address: number; line: number; column: number; isStmt: boolean; end: boolean }[] = [];
  for (const l of text.split("\n")) {
    const m = /^0x([0-9a-f]+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*(.*)$/.exec(l);
    if (m) rows.push({ address: parseInt(m[1]!, 16), line: Number(m[2]), column: Number(m[3]), isStmt: /is_stmt/.test(m[8]!), end: /end_sequence/.test(m[8]!) });
  }
  return rows;
}

describe("DWARF parser vs llvm-dwarfdump", () => {
  it("the dumps exist for the whole corpus", () => {
    expect(names.length, `no ELFs in ${elfDir}; run tools/dwarf/dump-corpus.mts`).toBeGreaterThanOrEqual(40);
    for (const n of names) for (const k of ["info", "line", "frame"]) expect(fs.existsSync(path.join(dumpDir, `${n}.${k}.txt`)), `${n}.${k}.txt`).toBe(true);
  });

  describe.each(names)("%s", (name) => {
    const elf = new Uint8Array(fs.readFileSync(path.join(elfDir, `${name}.elf`)));
    const read = (k: string) => fs.readFileSync(path.join(dumpDir, `${name}.${k}.txt`), "utf8");
    const ours = parseDebugInfo(elf);

    it("line table", () => {
      const want = lineRowsFromText(read("line"));
      const got = ours.lineTable.map((r) => ({ address: r.address, line: r.line, column: r.column, isStmt: r.isStmt, end: r.endSequence }));
      expect(want.length).toBeGreaterThan(0);
      expect(got).toEqual(want);
    });

    it("functions, frame bases and variables (name, type, location, scope)", () => {
      const cu = parseInfoText(read("info"));
      expect(normOurFunctions(ours)).toEqual(normDwarfFunctions(cu));
    });

    it("types", () => {
      const cu = parseInfoText(read("info"));
      const byId = new Map(ours.types.map((t) => [t.id, t]));
      const want: Record<string, string> = {};
      const collect = (d: DDie): void => { for (const c of d.children) { const v = dwarfTypeView(c); if (v !== null) want[tname(c.offset)] = v; collect(c); } }; // types can be nested (anonymous unions in structs, local structs)
      collect(cu);
      const got: Record<string, string> = {};
      for (const t of ours.types) if (t.id >= 0) got[tname(t.id)] = ourTypeView(t, byId);
      expect(got).toEqual(want);
    });

    it("frame sizes come from CFI and match the dumped instructions", () => {
      const want = frameSizesFromText(read("frame"));
      for (const f of ours.functions) {
        expect(f.frameSize, f.name).toMatchObject({ source: "cfi" });
        expect((f.frameSize as { bytes: number }).bytes, f.name).toBe(want.get(f.lowPc));
      }
    });

    it("globals resolve to the addresses in the symbol table", () => {
      const syms = readElfSections(elf).symbols;
      const cu = parseInfoText(read("info"));
      const named = cu.children.filter((d) => d.tag === "DW_TAG_variable" && d.attrs.has("DW_AT_name") && d.attrs.has("DW_AT_location")).map((d) => str(d.attrs.get("DW_AT_name"))!);
      expect(ours.globals.map((g) => g.name).sort()).toEqual([...named].sort());
      for (const g of ours.globals) expect(g.address, g.name).toBe(syms.get(g.name));
    });
  });
});
