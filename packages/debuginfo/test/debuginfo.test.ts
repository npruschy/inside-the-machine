import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DebugInfoError, parseDebugInfo, type TypeInfo } from "../src/index";
import { Reader } from "../src/reader";

const fixture = new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, "fixtures/sample.elf")));
// sample.c (compiled with the project toolchain at -O0 -g); the expectations below were checked
// against llvm-dwarfdump output for the same file.
const info = parseDebugInfo(fixture);
const fn = (name: string) => info.functions.find((f) => f.name === name)!;
const type = (id: number | null) => info.types.find((t) => t.id === id)!;

describe("Reader", () => {
  it("decodes LEB128 values", () => {
    expect(new Reader(new Uint8Array([0xe5, 0x8e, 0x26])).uleb()).toBe(624485);
    expect(new Reader(new Uint8Array([0x7f])).sleb()).toBe(-1);
    expect(new Reader(new Uint8Array([0x80, 0x7f])).sleb()).toBe(-128);
    expect(new Reader(new Uint8Array([0xc0, 0xbb, 0x78])).sleb()).toBe(-123456);
  });
  it("reads fixed-width little-endian integers and strings", () => {
    const r = new Reader(new Uint8Array([1, 2, 3, 4, 5, 6, 0, 0, 0x68, 0x69, 0]));
    expect(r.u16()).toBe(0x0201);
    expect(r.u24()).toBe(0x050403);
    expect(r.i8()).toBe(6);
    expect(r.u8()).toBe(0);
    r.pos = 0;
    expect(r.u64()).toBe(0x060504030201);
    expect(r.cstring()).toBe("hi");
    expect(r.done).toBe(true);
  });
});

describe("parseDebugInfo on the sample program", () => {
  it("finds both functions with their address ranges and declaration lines", () => {
    expect(info.functions.map((f) => [f.name, f.lowPc, f.highPc, f.declLine])).toEqual([
      ["main", 0x10044, 0x1009c, 12],
      ["scale", 0x1009c, 0x10150, 6],
    ]);
  });
  it("frame size comes from CFI and the frame base is the s0 register", () => {
    expect(fn("main").frameSize).toEqual({ bytes: 32, source: "cfi" });
    expect(fn("scale").frameSize).toEqual({ bytes: 48, source: "cfi" });
    expect(fn("scale").frameBase).toEqual({ kind: "reg", reg: 8 });
  });
  it("parameters and locals have fbreg locations and nested lexical scopes", () => {
    const vars = fn("scale").variables;
    expect(vars.map((v) => [v.name, v.isParameter, v.location])).toEqual([
      ["v", true, { kind: "fbreg", offset: -12 }],
      ["label", true, { kind: "fbreg", offset: -16 }],
      ["arr", false, { kind: "fbreg", offset: -32 }],
      ["p", false, { kind: "fbreg", offset: -40 }],
      ["i", false, { kind: "fbreg", offset: -44 }],
      ["sq", false, { kind: "fbreg", offset: -48 }],
    ]);
    const byName = Object.fromEntries(vars.map((v) => [v.name, v.scope]));
    expect(byName["arr"]).toEqual({ lowPc: 0x1009c, highPc: 0x10150 }); // whole function
    expect(byName["i"]).toEqual({ lowPc: 0x100c8, highPc: 0x1011c }); // for-loop block
    expect(byName["sq"]).toEqual({ lowPc: 0x100e0, highPc: 0x1010c }); // inner block
  });
  it("types: struct with field offsets, enum, typedef, pointer to const, array", () => {
    const pt = info.types.find((t) => t.kind === "struct" && t.name === "point")!;
    expect(pt).toMatchObject({ size: 8, incomplete: false });
    expect((pt as Extract<TypeInfo, { kind: "struct" | "union" }>).fields.map((f) => [f.name, f.offset])).toEqual([["x", 0], ["y", 4]]);
    expect(info.types.find((t) => t.kind === "enum")).toMatchObject({ name: "color", size: 4, values: [{ name: "RED", value: 0 }, { name: "GREEN", value: 4 }] });
    const td = info.types.find((t) => t.kind === "typedef")!;
    expect(td).toMatchObject({ name: "pt_t", target: pt.id });
    const label = fn("scale").variables.find((v) => v.name === "label")!;
    const ptr = type(label.typeId);
    expect(ptr.kind).toBe("pointer");
    const constChar = type((ptr as Extract<typeof ptr, { kind: "pointer" }>).target);
    expect(constChar).toMatchObject({ kind: "qualified", qualifiers: ["const"] });
    const arr = type(fn("scale").variables.find((v) => v.name === "arr")!.typeId);
    expect(arr).toMatchObject({ kind: "array", count: 4 });
  });
  it("globals are resolved through .debug_addr", () => {
    expect(info.globals).toEqual([{ name: "g_counter", address: 0x12000, typeId: expect.any(Number), declLine: 5 }]);
  });
  it("the line table maps addresses to source lines and ends each sequence", () => {
    expect(info.files).toEqual(["/w/main.c"]);
    expect(info.lineTable[0]).toMatchObject({ address: 0x10044, line: 12, column: 0, isStmt: true });
    expect(info.lineTable.some((l) => l.line === 9 && l.isStmt)).toBe(true);
    expect(info.lineTable.filter((l) => l.endSequence).length).toBe(1);
    expect(info.lineTable.at(-1)!.endSequence).toBe(true);
  });
  it("every DIE of the unit was read", () => {
    expect(info.dieCount).toBe(32);
  });
});

function renameSection(elf: Uint8Array, from: string, to: string): Uint8Array {
  const out = elf.slice();
  const a = new TextEncoder().encode(from), b = new TextEncoder().encode(to);
  for (let i = 0; i + a.length < out.length; i++) {
    if (a.every((x, k) => out[i + k] === x)) { out.set(b, i); return out; }
  }
  throw new Error(`section name ${from} not found`);
}

describe("when the information is incomplete", () => {
  it("without CFI the frame size is recovered from the `addi sp, sp, -N` prologue and says so", () => {
    const noCfi = parseDebugInfo(renameSection(fixture, ".debug_frame", ".debug_framx"));
    const f = (n: string) => noCfi.functions.find((x) => x.name === n)!;
    expect(f("main").frameSize).toEqual({ bytes: 32, source: "prologue" });
    expect(f("scale").frameSize).toEqual({ bytes: 48, source: "prologue" });
  });
  it("a location expression that is not fbreg/addr/reg is reported as unsupported with the operation named", () => {
    const patched = fixture.slice();
    let done = false;
    // exprloc for `q`: length 2, DW_OP_fbreg (0x91), sleb128 -20 (0x6c). Turn it into DW_OP_breg2.
    for (let i = 0; i + 2 < patched.length && !done; i++) {
      if (patched[i] === 0x02 && patched[i + 1] === 0x91 && patched[i + 2] === 0x6c) { patched[i + 1] = 0x72; done = true; }
    }
    expect(done).toBe(true);
    const q = parseDebugInfo(patched).functions.find((f) => f.name === "main")!.variables.find((v) => v.name === "q")!;
    expect(q.location.kind).toBe("unsupported");
    expect((q.location as { reason: string }).reason).toMatch(/DW_OP_breg2 \(register plus offset\)/);
  });
});

describe("error handling", () => {
  it("rejects data that is not an ELF", () => {
    expect(() => parseDebugInfo(new Uint8Array([1, 2, 3]))).toThrow(DebugInfoError);
  });
  it("reports a missing .debug_info clearly", () => {
    const noDebug = fixture.slice();
    // Rename the section so the parser cannot find it: ".debug_info" -> ".debug_inxo" in the string table.
    const text = new TextEncoder().encode(".debug_info");
    for (let i = 0; i + text.length < noDebug.length; i++) {
      if (text.every((b, k) => noDebug[i + k] === b)) { noDebug[i + 10] = "x".charCodeAt(0); break; }
    }
    expect(() => parseDebugInfo(noDebug)).toThrow(/no DWARF debug information/);
  });
  it("rejects a DWARF version other than 5 with an explicit message", () => {
    const v4 = fixture.slice();
    const dv = new DataView(v4.buffer);
    const shoff = dv.getUint32(32, true), shentsize = dv.getUint16(46, true), shnum = dv.getUint16(48, true);
    const names = dv.getUint32(shoff + dv.getUint16(50, true) * shentsize + 16, true);
    for (let i = 0; i < shnum; i++) {
      const o = shoff + i * shentsize;
      let n = "", p = names + dv.getUint32(o, true);
      while (v4[p] !== 0) n += String.fromCharCode(v4[p++]!);
      if (n === ".debug_info") dv.setUint16(dv.getUint32(o + 16, true) + 4, 4, true);
    }
    expect(() => parseDebugInfo(v4)).toThrow(/only DWARF 5/);
  });
});
