// Single-file sysroot container: [u32 indexLength][index JSON][blob]. Paths start with "sys/" or "usr/".
import type { Sysroot } from "./compile";

interface IndexEntry { path: string; offset: number; size: number }

export function packSysroot(files: Record<string, Uint8Array>): Uint8Array {
  const entries: IndexEntry[] = [];
  let offset = 0;
  for (const [path, data] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
    entries.push({ path, offset, size: data.length });
    offset += data.length;
  }
  const index = new TextEncoder().encode(JSON.stringify(entries));
  const out = new Uint8Array(4 + index.length + offset);
  new DataView(out.buffer).setUint32(0, index.length, true);
  out.set(index, 4);
  const base = 4 + index.length;
  for (const e of entries) out.set(files[e.path]!, base + e.offset);
  return out;
}

export function unpackSysroot(bytes: Uint8Array): Sysroot {
  if (bytes.length < 4) throw new Error("Truncated sysroot header.");
  const indexLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  if (indexLen > Math.min(bytes.length - 4, 4 << 20)) throw new Error("Invalid sysroot index length.");
  const entries: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + indexLen)));
  if (!Array.isArray(entries) || entries.length > 16_384) throw new Error("Invalid sysroot index.");
  const base = 4 + indexLen;
  const sysroot: Sysroot = { sys: Object.create(null), usr: Object.create(null) };
  let end = 0;
  for (const e of entries as IndexEntry[]) {
    if (!e || typeof e.path !== "string" || !/^(sys|usr)\/[\w.+@/-]+$/.test(e.path) ||
        e.path.split("/").some((s) => !s || s === "." || s === "..") ||
        !Number.isSafeInteger(e.offset) || !Number.isSafeInteger(e.size) || e.size < 0 ||
        e.offset !== end || base + end + e.size > bytes.length) {
      throw new Error("Invalid sysroot entry: expected a valid path within sys/ or usr/ and a bounded byte range.");
    }
    const files = e.path.startsWith("sys/") ? sysroot.sys : sysroot.usr;
    const name = e.path.slice(4);
    if (Object.hasOwn(files, name)) throw new Error("Duplicate sysroot path.");
    files[name] = bytes.subarray(base + end, base + end + e.size);
    end += e.size;
  }
  if (base + end !== bytes.length) throw new Error("Unexpected data after the sysroot files.");
  return sysroot;
}
