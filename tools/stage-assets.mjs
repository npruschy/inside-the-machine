// Prepares the static assets served by the web app: stripped llvm.wasm, packed sysroot, manifest.
// usage: node tools/stage-assets.mjs --llvm llvm.wasm --sysroot dir --usr dir --out apps/web/public/assets
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const arg = (k) => {
  const at = process.argv.indexOf(k);
  const value = at < 0 ? undefined : process.argv[at + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing required argument ${k}.`);
  return value;
};
const [llvmPath, sysrootDir, usrDir, outDir] = ["--llvm", "--sysroot", "--usr", "--out"].map(arg);

function leb(buf, o) { let r = 0, s = 0, b; do { b = buf[o++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80); return [r, o]; }

/** Removes every custom section (names, producers, ...). They are not needed to run the module. */
function stripCustomSections(wasm) {
  const parts = [wasm.subarray(0, 8)];
  let o = 8;
  while (o < wasm.length) {
    const start = o; const id = wasm[o++]; let size; [size, o] = leb(wasm, o);
    const end = o + size;
    if (id !== 0) parts.push(wasm.subarray(start, end));
    o = end;
  }
  return Buffer.concat(parts);
}

function walk(dir, prefix, acc) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n); const rel = `${prefix}/${n}`;
    if (fs.statSync(p).isDirectory()) walk(p, rel, acc); else acc[rel] = new Uint8Array(fs.readFileSync(p));
  }
  return acc;
}

fs.mkdirSync(outDir, { recursive: true });
const { packSysroot } = await import("../packages/toolchain/src/sysroot-pack.ts");

const files = {};
const sysFiles = walk(sysrootDir, "sys", {});
for (const [k, v] of Object.entries(sysFiles)) {
  // Only what linking and compiling need: headers, libraries, our objects and linker script.
  if (/^sys\/lib\/(picolibc.*\.ld|picolibc_.*\.ld|libdummyhost\.a|libg\.a|libnosys\.a)$/.test(k)) continue;
  files[k] = v;
}
Object.assign(files, walk(usrDir, "usr", {}));

const stripped = stripCustomSections(fs.readFileSync(llvmPath));
const sysrootBin = Buffer.from(packSysroot(files));
fs.writeFileSync(path.join(outDir, "llvm.wasm"), stripped);
fs.writeFileSync(path.join(outDir, "sysroot.bin"), sysrootBin);

const info = (name, buf) => ({
  name, bytes: buf.length, brotliBytes: zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }).length,
  sha256: crypto.createHash("sha256").update(buf).digest("hex"),
});
const manifest = { assets: [info("llvm.wasm", stripped), info("sysroot.bin", sysrootBin)] };
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
