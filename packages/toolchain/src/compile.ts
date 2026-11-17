import { runLlvm, readFile, treeFromFiles, type Tree } from "./llvm-runner";
import { explainFailure } from "./explain";
import { DEFAULT_LIMITS, sourceTooLarge, type Limits } from "./limits";
import { verifyElf, type VerifyReport } from "./verifier";

export interface Diagnostic {
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning" | "note" | "fatal";
  message: string;
}

export interface CompileOptions {
  limits?: Limits;
  optLevel?: "0" | "1" | "2";
  debugInfo?: boolean;
}

export interface CompileResult {
  ok: boolean;
  stage: "compile" | "link" | "verify" | "done";
  elf?: Uint8Array;
  diagnostics: Diagnostic[];
  rawLog: string;
  /** Plain-language explanations (English) of why the build failed, when known. */
  explanations: string[];
  verify?: VerifyReport;
  objdump?: string;
  timingsMs: { compile: number; link: number; verify: number; objdump: number };
  /** Largest linear-memory size reached by the compiler module during this build, in bytes. */
  peakMemoryBytes: number;
}

/** Flat file maps that make up the static sysroot package (see tools/pack-sysroot). */
export interface Sysroot {
  /** Files mounted at /sysroot: include/, lib/, link.ld */
  sys: Record<string, Uint8Array>;
  /** Files mounted at /usr: clang resource headers (include/) */
  usr: Record<string, Uint8Array>;
}

const TARGET = ["--target=riscv32-unknown-elf", "-march=rv32im", "-mabi=ilp32"];
const DIAG = /^(.*?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/;

export function parseDiagnostics(log: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of log.split("\n")) {
    const m = DIAG.exec(line);
    if (!m) continue;
    out.push({
      file: m[1]!, line: Number(m[2]), column: Number(m[3]),
      severity: m[4] === "fatal error" ? "fatal" : (m[4] as Diagnostic["severity"]), message: m[5]!,
    });
  }
  return out;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export async function compileC(
  llvm: WebAssembly.Module,
  sysroot: Sysroot,
  source: string,
  options: CompileOptions = {},
): Promise<CompileResult> {
  const tooLarge = sourceTooLarge(source, options.limits ?? DEFAULT_LIMITS);
  if (tooLarge) {
    return { ok: false, stage: "compile", diagnostics: [], rawLog: "", explanations: [tooLarge], timingsMs: { compile: 0, link: 0, verify: 0, objdump: 0 }, peakMemoryBytes: 0 };
  }
  const sys = treeFromFiles(sysroot.sys);
  const usr = treeFromFiles(sysroot.usr);
  const work: Tree = treeFromFiles({ "main.c": new TextEncoder().encode(source) });
  const mounts = { "/w": work, "/tmp": new Map() as Tree, "/sysroot": sys, "/usr": usr };
  const timingsMs = { compile: 0, link: 0, verify: 0, objdump: 0 };
  const result: CompileResult = { ok: false, stage: "compile", diagnostics: [], rawLog: "", explanations: [], timingsMs, peakMemoryBytes: 0 };

  const opt = `-O${options.optLevel ?? "0"}`;
  const cc = ["clang", ...TARGET, "-nostdlibinc", "-isystem", "/sysroot/include", opt];
  if (options.debugInfo !== false) cc.push("-g");
  cc.push("-c", "/w/main.c", "-o", "/w/main.o");

  let t = now();
  const c = await runLlvm(llvm, cc, mounts);
  timingsMs.compile = now() - t;
  result.peakMemoryBytes = Math.max(result.peakMemoryBytes, c.memoryBytes);
  result.rawLog = c.stderr;
  result.diagnostics = parseDiagnostics(c.stderr);
  if (c.exitCode !== 0) {
    result.explanations = explainFailure(c.stderr);
    return result;
  }

  result.stage = "link";
  t = now();
  const l = await runLlvm(llvm, [
    "ld.lld", "-m", "elf32lriscv", "-T", "/sysroot/link.ld", "-o", "/w/main.elf",
    "/sysroot/lib/crt0.o", "/w/main.o", "/sysroot/lib/syscalls.o", "/sysroot/lib/stdio.o",
    "/sysroot/lib/libc.a", "/sysroot/lib/libm.a", "/sysroot/lib/libclang_rt.builtins.a",
  ], mounts);
  timingsMs.link = now() - t;
  result.peakMemoryBytes = Math.max(result.peakMemoryBytes, l.memoryBytes);
  result.rawLog += (result.rawLog && l.stderr ? "\n" : "") + l.stderr;
  if (l.exitCode !== 0) {
    result.explanations = explainFailure(l.stderr);
    return result;
  }
  const elf = readFile(work, "main.elf");
  if (!elf) {
    result.rawLog += "\nlinker reported success but produced no output file";
    return result;
  }

  result.stage = "verify";
  t = now();
  result.verify = verifyElf(elf);
  timingsMs.verify = now() - t;
  result.elf = elf;
  if (!result.verify.ok) {
    result.explanations = result.verify.violations.map((v) => v.message);
    return result;
  }

  t = now();
  const d = await runLlvm(llvm, ["objdump", "-d", "--mattr=+m", "/w/main.elf"], mounts);
  timingsMs.objdump = now() - t;
  result.peakMemoryBytes = Math.max(result.peakMemoryBytes, d.memoryBytes);
  if (d.exitCode === 0 && !d.stdoutTruncated) result.objdump = d.stdout;
  result.stage = "done";
  result.ok = true;
  return result;
}
