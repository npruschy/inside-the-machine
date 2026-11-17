// Compiles a C program with the Wasm toolchain, links it against the HTIF runtime, runs it on Spike
// (in Docker) and compares stdout with the output of the same program compiled natively on the host.
// usage: tsx tools/spike/run-spike-test.mts <program.c> <assets dir> <work dir>
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { runLlvm, treeFromFiles, readFile, unpackSysroot } from "../../packages/toolchain/src/index";

const [src, assets, work] = process.argv.slice(2) as [string, string, string];
fs.mkdirSync(work, { recursive: true });
const llvm = await WebAssembly.compile(fs.readFileSync(path.join(assets, "llvm.wasm")));
const sysroot = unpackSysroot(new Uint8Array(fs.readFileSync(path.join(assets, "sysroot.bin"))));
const w = treeFromFiles({
  "main.c": new Uint8Array(fs.readFileSync(src)),
  "htif.c": new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, "syscalls_htif.c"))),
});
const mounts = { "/w": w, "/tmp": new Map() as never, "/sysroot": treeFromFiles(sysroot.sys), "/usr": treeFromFiles(sysroot.usr) };
const T = ["--target=riscv32-unknown-elf", "-march=rv32im", "-mabi=ilp32", "-nostdlibinc", "-isystem", "/sysroot/include"];

for (const [file, out] of [["main", "main"], ["htif", "htif"]] as const) {
  const r = await runLlvm(llvm, ["clang", ...T, "-O0", "-g", "-c", `/w/${file}.c`, "-o", `/w/${out}.o`], mounts);
  if (r.exitCode !== 0) { console.error(r.stderr); process.exit(1); }
}
const l = await runLlvm(llvm, ["ld.lld", "-m", "elf32lriscv", "-T", "/sysroot/link.ld", "-o", "/w/spike.elf",
  "/sysroot/lib/crt0.o", "/w/main.o", "/w/htif.o", "/sysroot/lib/stdio.o",
  "/sysroot/lib/libc.a", "/sysroot/lib/libm.a", "/sysroot/lib/libclang_rt.builtins.a"], mounts);
if (l.exitCode !== 0) { console.error(l.stderr); process.exit(1); }
fs.writeFileSync(path.join(work, "spike.elf"), readFile(w, "spike.elf")!);

// Reference: the same C compiled natively on the host.
execFileSync("clang", ["-O0", "-w", src, "-o", path.join(work, "host.bin")]);
const expected = execFileSync(path.join(work, "host.bin")).toString();

const spike = execFileSync("docker", ["run", "--rm", "-v", `${path.resolve(work)}:/t`, "im-spike",
  "spike", "--isa=rv32im", "-m0x10000:0xff0000", "/t/spike.elf"], { timeout: 60_000 }).toString();

console.log("expected:", JSON.stringify(expected));
console.log("spike   :", JSON.stringify(spike));
if (spike !== expected) { console.error("MISMATCH"); process.exit(2); }
console.log("OK: Spike output matches the native reference");
