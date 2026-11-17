import { describe, expect, it } from "vitest";
import { packSysroot, unpackSysroot } from "../src/sysroot-pack";

const bytes = (...n: number[]) => new Uint8Array(n);

describe("sysroot container", () => {
  it("round-trips files into the /sysroot and /usr mounts", () => {
    const packed = packSysroot({ "sys/include/a.h": bytes(1, 2, 3), "sys/lib/libc.a": bytes(9), "usr/include/b.h": bytes(), "sys/link.ld": bytes(7, 7) });
    const out = unpackSysroot(packed);
    expect(Object.keys(out.sys).sort()).toEqual(["include/a.h", "lib/libc.a", "link.ld"]);
    expect(Array.from(out.sys["include/a.h"]!)).toEqual([1, 2, 3]);
    expect(Array.from(out.sys["link.ld"]!)).toEqual([7, 7]);
    expect(Object.keys(out.usr)).toEqual(["include/b.h"]);
    expect(out.usr["include/b.h"]!.length).toBe(0);
  });
  it("is deterministic regardless of insertion order (needed for reproducible hashes)", () => {
    const a = packSysroot({ "sys/x": bytes(1), "sys/y": bytes(2) });
    const b = packSysroot({ "sys/y": bytes(2), "sys/x": bytes(1) });
    expect(Array.from(a)).toEqual(Array.from(b));
  });
  it("rejects entries outside sys/ and usr/", () => {
    expect(() => unpackSysroot(packSysroot({ "etc/passwd": bytes(1) }))).toThrow(/Invalid sysroot entry/);
  });
});

it("rejects a packed entry whose range extends beyond the container", () => {
  const packed = packSysroot({ "sys/x": new Uint8Array(16) });
  expect(() => unpackSysroot(packed.subarray(0, packed.length - 1))).toThrow(/bounded byte range/);
  expect(() => unpackSysroot(new Uint8Array(2))).toThrow(/Truncated sysroot header/);
  const extended = new Uint8Array(packed.length + 1);
  extended.set(packed);
  expect(() => unpackSysroot(extended)).toThrow(/after the sysroot/);
});
