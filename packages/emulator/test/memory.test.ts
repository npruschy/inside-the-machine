import { describe, expect, it } from "vitest";
import { MemFault, Memory, PERM_R, PERM_W, PERM_X } from "../src/memory";

describe("Memory", () => {
  it("unmapped pages fault for every access kind", () => {
    const m = new Memory();
    for (const f of [() => m.load8(0x5000), () => m.store8(0x5000, 1), () => m.fetch32(0x5000)]) {
      expect(f).toThrow(MemFault);
    }
    expect(m.isMapped(0x5000)).toBe(false);
  });
  it("permissions are enforced per page and per access kind", () => {
    const m = new Memory();
    m.map(0x1000, 4096, PERM_R);
    m.map(0x2000, 4096, PERM_R | PERM_W);
    m.map(0x3000, 4096, PERM_R | PERM_X);
    expect(() => m.store8(0x1000, 1)).toThrow(/permission/);
    expect(() => m.store8(0x2000, 1)).not.toThrow();
    expect(() => m.fetch32(0x2000)).toThrow(/permission/);
    expect(() => m.fetch32(0x3000)).not.toThrow();
    expect(() => m.store8(0x3000, 1)).toThrow(/permission/);
    m.setPermission(0x2000, 4096, PERM_R);
    expect(() => m.store8(0x2000, 1)).toThrow(MemFault);
    expect(m.permissionAt(0x2000)).toBe(PERM_R);
  });
  it("little-endian layout is consistent across access widths", () => {
    const m = new Memory();
    m.map(0x2000, 4096, PERM_R | PERM_W);
    m.store32(0x2000, 0x11223344);
    expect([m.load8(0x2000), m.load8(0x2001), m.load8(0x2002), m.load8(0x2003)]).toEqual([0x44, 0x33, 0x22, 0x11]);
    expect(m.load16(0x2000)).toBe(0x3344);
    expect(m.load16(0x2002)).toBe(0x1122);
    m.store16(0x2002, 0xbeef);
    expect(m.load32(0x2000)).toBe(0xbeef3344);
  });
  it("a misaligned access that crosses a page boundary works only under the 'allow' policy", () => {
    const m = new Memory("allow");
    m.map(0x2000, 8192, PERM_R | PERM_W);
    m.store32(0x2ffe, 0xaabbccdd);
    expect(m.load32(0x2ffe)).toBe(0xaabbccdd);
    expect(m.load8(0x3001)).toBe(0xaa);
    const strict = new Memory("trap");
    strict.map(0x2000, 8192, PERM_R | PERM_W);
    expect(() => strict.store32(0x2ffe, 1)).toThrow(/[Mm]isaligned/);
  });
  it("crossing into an unmapped page faults even when the first bytes are fine", () => {
    const m = new Memory("allow");
    m.map(0x2000, 4096, PERM_R | PERM_W);
    expect(() => m.store32(0x2ffe, 1)).toThrow(MemFault);
  });
  it("poke and peek bypass permissions; peek of unmapped memory reads zero", () => {
    const m = new Memory();
    m.map(0x1000, 4096, PERM_R);
    m.poke(0x1000, new Uint8Array([1, 2, 3]));
    expect(Array.from(m.peek(0x1000, 4))).toEqual([1, 2, 3, 0]);
    expect(Array.from(m.peek(0x9000, 2))).toEqual([0, 0]);
    expect(() => m.poke(0x9000, new Uint8Array([1]))).toThrow(/unmapped/);
  });
  it("map keeps existing contents when permissions change", () => {
    const m = new Memory();
    m.map(0x2000, 4096, PERM_R | PERM_W);
    m.store8(0x2000, 7);
    m.map(0x2000, 4096, PERM_R);
    expect(m.load8(0x2000)).toBe(7);
  });
  it("addresses near the top of the 32-bit space are handled without overflow", () => {
    const m = new Memory();
    m.map(0xfffff000, 4096, PERM_R | PERM_W);
    m.store32(0xfffffffc, 0xcafebabe);
    expect(m.load32(0xfffffffc)).toBe(0xcafebabe);
  });
});
