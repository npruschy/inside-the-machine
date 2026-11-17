import { describe, expect, it } from "vitest";
import { assertRiscvExecutable, decodeUtf8, ElfError, parseElf32 } from "../src/index";

function elf(): Uint8Array {
  const bytes = new Uint8Array(4100);
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
  const v = new DataView(bytes.buffer);
  for (const [at, value] of [[16, 2], [18, 243], [40, 52], [42, 32], [44, 1]]) v.setUint16(at!, value!, true);
  for (const [at, value] of [[24, 4096], [28, 52], [52, 1], [56, 4096], [60, 4096], [68, 4], [72, 4], [76, 5]]) v.setUint32(at!, value!, true);
  return bytes;
}

describe("ELF32", () => {
  it("accepts an entry and its complete instruction inside an executable segment", () => {
    expect(() => assertRiscvExecutable(parseElf32(elf()), 8192)).not.toThrow();
  });

  it.each([[42, 16], [44, 200], [56, 4099], [72, 1]])("rejects malformed field at byte %d", (offset, value) => {
    const bytes = elf();
    const view = new DataView(bytes.buffer);
    if (offset < 52) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    expect(() => parseElf32(bytes)).toThrow(ElfError);
  });

  it.each([[24, 1], [24, 4100], [60, 0], [76, 7]])("rejects invalid guest layout field at byte %d", (offset, value) => {
    const bytes = elf();
    new DataView(bytes.buffer).setUint32(offset, value, true);
    expect(() => assertRiscvExecutable(parseElf32(bytes), 8192)).toThrow(ElfError);
  });
});

describe("UTF-8", () => {
  it.each([[0x61, 0xc3, 0xa9], [0xf0, 0x9f, 0x90, 0x88], [0xf0, 0x9f], [0xed, 0xa0, 0x80], [0xe1, 0x80, 0x41], [0xef, 0xbb, 0xbf]])(
    "matches the platform decoder for edge case %#", (...octets) => {
      const bytes = Uint8Array.from(octets);
      expect(decodeUtf8(bytes)).toBe(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes));
    },
  );
});
