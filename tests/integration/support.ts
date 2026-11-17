// Shared helpers for integration tests that need the compiled toolchain (llvm.wasm + sysroot.bin).
// Build them with tools/stage-assets.mjs; tests FAIL, they do not skip, when the assets are missing.
import fs from "node:fs";
import path from "node:path";
import { compileC, unpackSysroot, type CompileOptions, type CompileResult, type Sysroot } from "../../packages/toolchain/src/index";
import { Machine, parseElf, type MachineConfig, type StopReason } from "../../packages/emulator/src/index";

export const ROOT = path.resolve(import.meta.dirname, "../..");
const ASSETS = process.env.ITM_ASSETS ?? path.join(ROOT, "apps/web/public/assets");

let cached: { llvm: WebAssembly.Module; sysroot: Sysroot } | undefined;

export async function toolchain(): Promise<{ llvm: WebAssembly.Module; sysroot: Sysroot }> {
  if (cached) return cached;
  const wasm = path.join(ASSETS, "llvm.wasm");
  const pack = path.join(ASSETS, "sysroot.bin");
  if (!fs.existsSync(wasm) || !fs.existsSync(pack)) {
    throw new Error(`toolchain assets not found in ${ASSETS}; run tools/build-assets.sh (see docs/development.md)`);
  }
  cached = {
    llvm: await WebAssembly.compile(fs.readFileSync(wasm)),
    sysroot: unpackSysroot(new Uint8Array(fs.readFileSync(pack))),
  };
  return cached;
}

export async function compile(source: string, options?: CompileOptions): Promise<CompileResult> {
  const { llvm, sysroot } = await toolchain();
  return compileC(llvm, sysroot, source, options);
}

export interface RunResult {
  stop: StopReason;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  machine: Machine;
}

export function execute(elf: Uint8Array, opts: { stdin?: string; machine?: MachineConfig } = {}): RunResult {
  const m = Machine.load(elf, opts.machine);
  let stdout = "";
  let stderr = "";
  const dec = new TextDecoder();
  m.onOutput = (fd, b) => (fd === 1 ? (stdout += dec.decode(b)) : (stderr += dec.decode(b)));
  m.feedInput(new TextEncoder().encode(opts.stdin ?? ""));
  m.closeInput();
  const stop = m.run();
  return { stop, exitCode: m.cpu.exitCode, stdout, stderr, machine: m };
}

// ---- Spike differential support -------------------------------------------------------------------------------

import { execFileSync } from "node:child_process";
import { runLlvm, treeFromFiles as filesToTree, readFile } from "../../packages/toolchain/src/index";

/**
 * Builds a program for Spike: the same C, linked against the HTIF runtime (no ecall; the program ends by
 * writing `tohost`). Console I/O is removed with macros so the instruction stream depends only on the program.
 */
export async function compileForSpike(source: string): Promise<Uint8Array> {
  const { llvm, sysroot } = await toolchain();
  const lines = source.split("\n");
  let last = -1;
  lines.forEach((l, i) => { if (/^#include/.test(l)) last = i; });
  lines.splice(last + 1, 0, "#undef printf", "#define printf(...) ((void)0)", "#undef puts", "#define puts(s) 0", "#undef putchar", "#define putchar(c) (c)");
  const htif = fs.readFileSync(path.join(ROOT, "tools/spike/syscalls_htif.c"));
  const work = filesToTree({ "main.c": new TextEncoder().encode(lines.join("\n")), "htif.c": new Uint8Array(htif) });
  const mounts = { "/w": work, "/tmp": new Map() as never, "/sysroot": filesToTree(sysroot.sys), "/usr": filesToTree(sysroot.usr) };
  const target = ["--target=riscv32-unknown-elf", "-march=rv32im", "-mabi=ilp32", "-nostdlibinc", "-isystem", "/sysroot/include", "-O0"];
  for (const f of ["main", "htif"]) {
    const r = await runLlvm(llvm, ["clang", ...target, "-c", `/w/${f}.c`, "-o", `/w/${f}.o`], mounts);
    if (r.exitCode !== 0) throw new Error(r.stderr);
  }
  const l = await runLlvm(llvm, ["ld.lld", "-m", "elf32lriscv", "-T", "/sysroot/link.ld", "-o", "/w/p.elf",
    "/sysroot/lib/crt0.o", "/w/main.o", "/w/htif.o", "/sysroot/lib/stdio.o",
    "/sysroot/lib/libc.a", "/sysroot/lib/libm.a", "/sysroot/lib/libclang_rt.builtins.a"], mounts);
  if (l.exitCode !== 0) throw new Error(l.stderr);
  return new Uint8Array(readFile(work, "p.elf")!);
}

/** Runs each ELF on Spike (Docker image `im-spike`, or the binary in $SPIKE) and returns its commit log. */
export function runSpike(elfs: Map<string, Uint8Array>): Map<string, string> {
  const parent = path.join(ROOT, "build-out");
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, "spike-"));
  const filter = '/^core/ { print; if ($0 ~ " mem " addr " 0x[0-9a-f]*[13579bdf]$") { done=1; exit } } END { if (!done) exit 1 }';
  try {
    const manifest: string[] = [];
    for (const [name, bytes] of elfs) {
      if (!/^[a-z0-9_]+$/.test(name)) throw new Error("Invalid Spike fixture name.");
      const addr = parseElf(bytes).symbols.get("tohost");
      if (addr === undefined) throw new Error(`${name}: no tohost symbol`);
      fs.writeFileSync(path.join(dir, `${name}.elf`), bytes);
      manifest.push(`${name} 0x${addr.toString(16).padStart(8, "0")}`);
    }
    fs.writeFileSync(path.join(dir, "targets"), manifest.join("\n") + "\n");
    const script = `cd "$1"
      while read -r name addr; do
        if ! "$2" --isa=rv32im -m0x10000:0xff0000 --log-commits -l "$name.elf" 2>&1 1>/dev/null |
          awk -v addr="$addr" "$3" > "$name.log"; then
          printf 'Spike did not reach the exit store for %s\n' "$name" >&2
          tail -n 10 "$name.log" >&2
          exit 1
        fi
      done < targets`;
    if (process.env.SPIKE) {
      execFileSync("sh", ["-ec", script, "spike", dir, process.env.SPIKE, filter], { timeout: 300_000 });
    } else {
      execFileSync("docker", ["run", "--rm", "-v", `${dir}:/t`, "im-spike", "timeout", "120",
        "sh", "-ec", script, "spike", "/t", "spike", filter], { timeout: 130_000 });
    }
    return new Map([...elfs.keys()].map((n) => [n, fs.readFileSync(path.join(dir, `${n}.log`), "utf8")]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
