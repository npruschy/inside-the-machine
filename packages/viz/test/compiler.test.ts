import { describe, expect, it } from "vitest";
import { SourceText, asmLocations, diffLines, irLocations, locInRange } from "../src/index";

describe("SourceText", () => {
  it("converts between UTF-8 byte offsets, UTF-16 offsets and line/column", () => {
    const src = new SourceText("// año ñ 😀\nint x;\n");
    // "// año ñ 😀\n": ñ is 2 bytes, 😀 is 4 bytes and 2 UTF-16 units.
    expect(src.lineStarts).toEqual([0, 16, 23]);
    const xByte = src.offsetOf({ line: 2, column: 5 });
    expect(src.slice({ start: xByte, end: xByte + 1 })).toBe("x");
    expect(src.text[src.utf16(xByte)]).toBe("x");
    expect(src.utf8(src.utf16(xByte))).toBe(xByte);
    expect(src.utf16(src.bytes.length)).toBe(src.text.length);
    expect(src.lineAt(xByte)).toBe(2);
    expect(src.lineAt(0)).toBe(1);
  });

  it("matches locations exactly by column, or approximately by line when the column is 0", () => {
    const src = new SourceText("a = b + c;\nd = 1;\n");
    expect(locInRange(src, { line: 1, column: 7 }, { start: 4, end: 9 })).toBe("exact");
    expect(locInRange(src, { line: 1, column: 1 }, { start: 4, end: 9 })).toBe(false);
    expect(locInRange(src, { line: 1, column: 0 }, { start: 4, end: 9 })).toBe("line");
    expect(locInRange(src, { line: 2, column: 0 }, { start: 4, end: 9 })).toBe(false);
    expect(locInRange(src, { line: 9, column: 1 }, { start: 0, end: 30 })).toBe(false);
  });
});

describe("compiler stage locations", () => {
  it("resolves IR !dbg attachments and debug records through their DILocation", () => {
    const ir = [
      "define i32 @f(i32 %x) !dbg !5 {",
      "  %x.addr = alloca i32, align 4",
      "    #dbg_declare(ptr %x.addr, !9, !DIExpression(), !10)",
      "  %0 = load i32, ptr %x.addr, align 4, !dbg !11",
      "  ret i32 %0, !dbg !12",
      "}",
      "!10 = !DILocation(line: 1, column: 11, scope: !5)",
      "!11 = !DILocation(line: 2, column: 12, scope: !5)",
      "!12 = !DILocation(line: 2, scope: !5)",
    ].join("\n");
    expect(irLocations(ir)).toEqual([null, null, { line: 1, column: 11 }, { line: 2, column: 12 }, { line: 2, column: 0 }, null, null, null, null]);
  });

  it("gives assembly instructions the last .loc of the main file, and none before a function's first .loc", () => {
    const asm = [
      '\t.file\t0 "/" "/w/main.c" md5 0x00',
      '\t.file\t1 "/sysroot/include" "stdio.h"',
      "f:",
      "\taddi\tsp, sp, -16",
      "\t.loc\t0 3 13 prologue_end",
      "\tlw\ta0, -12(s0)",
      ".Ltmp0:",
      "\tmul\ta0, a0, a0   # comment",
      "\t.loc\t1 7 1",
      "\tret",
      "g:",
      "\tnop",
    ].join("\n");
    const locs = asmLocations(asm);
    expect(locs[3]).toBeNull();
    expect(locs[5]).toEqual({ line: 3, column: 13 });
    expect(locs[6]).toBeNull();
    expect(locs[7]).toEqual({ line: 3, column: 13 });
    expect(locs[9]).toBeNull(); // .loc of a header
    expect(locs[11]).toBeNull();
  });
});

describe("diffLines", () => {
  it("aligns unchanged lines and marks removals and additions", () => {
    const d = diffLines("a\nb\nc\nd", "a\nc\nx\nd");
    expect(d).toEqual([
      { op: "same", text: "a" }, { op: "del", text: "b" }, { op: "same", text: "c" }, { op: "add", text: "x" }, { op: "same", text: "d" },
    ]);
  });

  it("reproduces both sides exactly", () => {
    const a = Array.from({ length: 300 }, (_, i) => `l${i % 17}`).join("\n");
    const b = Array.from({ length: 280 }, (_, i) => `l${(i * 7) % 19}`).join("\n");
    const d = diffLines(a, b);
    expect(d.filter((l) => l.op !== "add").map((l) => l.text).join("\n")).toBe(a);
    expect(d.filter((l) => l.op !== "del").map((l) => l.text).join("\n")).toBe(b);
  });
});
