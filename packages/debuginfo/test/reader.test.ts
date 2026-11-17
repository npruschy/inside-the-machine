import { expect, it } from "vitest";
import { Reader } from "../src/reader";
import { formatValue, Types } from "../src/values";
import type { TypeInfo } from "../src/types";

it("rejects unterminated strings, truncated reads and unbounded LEB128", () => {
  expect(() => new Reader(Uint8Array.of(0x61)).cstring()).toThrow(/Unterminated/);
  expect(() => new Reader(Uint8Array.of(0)).u32()).toThrow(RangeError);
  expect(() => new Reader(new Uint8Array(11).fill(0x80)).uleb()).toThrow(/LEB128/);
  expect(() => new Reader(Uint8Array.of(0)).skip(-1)).toThrow(RangeError);
  expect(new Reader(Uint8Array.of(0xc3, 0xa9, 0)).cstring()).toBe("é");
});

it("shows signed char and unsigned enum according to their DWARF encodings", () => {
  const types = new Types([
    { id: 1, name: "char", kind: "base", encoding: "char", signed: false, size: 1 },
    { id: 2, name: "mode", kind: "enum", signed: false, size: 4, values: [{ name: "ALL", value: 0xffffffff }] },
  ]);
  const mem = { read: (_addr: number, len: number) => new Uint8Array(len).fill(255) };
  expect(formatValue(types, 1, 0x1000, mem)).toMatchObject({ text: "255 '\\xff'" });
  expect(formatValue(types, 2, 0x1000, mem)).toMatchObject({ text: "ALL (4294967295)" });
});

it("caps total expansion of nested aggregate values", () => {
  const entries: TypeInfo[] = [{ id: 1, kind: "base", name: "int", encoding: "signed", size: 4 }];
  for (let id = 2; id <= 7; id++) entries.push({ id, kind: "array", element: id - 1, count: 16 });
  let reads = 0;
  const value = formatValue(new Types(entries), 7, 4096, { read: () => { reads++; return new Uint8Array(4); } });
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(256);
  expect(value).toMatchObject({ kind: "aggregate", truncated: true });
});

it("decodes maximum safe DWARF integers and rejects an inexact 64-bit value", () => {
  const value = Uint8Array.of(255, 255, 255, 255, 255, 255, 31, 0);
  expect(new Reader(value).u64()).toBe(Number.MAX_SAFE_INTEGER);
  value[7] = 1;
  expect(() => new Reader(value).u64()).toThrow(/supported range/);
});
