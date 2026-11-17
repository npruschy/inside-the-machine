// Assembles the versioned ElfBundle. This is the one place where the toolchain output, the DWARF
// parser and the emulator's layout come together; the packages themselves do not depend on each other.
import { DebugInfoError, parseDebugInfo } from "@itm/debuginfo";
import { computeLayout, decode, parseElf } from "@itm/emulator";
import {
  compileC, compileFailure, compileStages, optimizationPasses,
  type CompileOptions, type CompileResult, type Sysroot,
} from "@itm/toolchain";
import { SCHEMA_VERSION, isUnavailable, type DebugInfo, type DisassembledInstr, type ElfBundle, type MaybeAvailable, type OptimizationPass } from "@itm/trace";

export type BuildOutcome =
  | { ok: true; bundle: ElfBundle; compile: CompileResult }
  | { ok: false; compile: CompileResult };

/** What the client returns when it interrupts a build (timeout or cancel). */
export const buildFailure = (explanation: string): BuildOutcome => ({ ok: false, compile: compileFailure(explanation) });

function disassemble(raw: { address: number; word: number; text: string }[]): DisassembledInstr[] {
  return raw.map((r) => {
    const decoded = decode(r.word | 0);
    if (!decoded) throw new Error(`instruction 0x${r.word.toString(16)} at 0x${r.address.toString(16)} passed the verifier but cannot be decoded`);
    return { address: r.address, word: r.word, text: r.text, decoded };
  });
}

export async function buildElfBundle(
  llvm: WebAssembly.Module, sysroot: Sysroot, source: string, options: CompileOptions = {},
): Promise<BuildOutcome> {
  const compile = await compileC(llvm, sysroot, source, options);
  if (!compile.ok || !compile.elf) return { ok: false, compile };

  const stages = await compileStages(llvm, sysroot, source, compile.objdump, options.limits);
  const warnings = [...stages.notices];

  let debugInfo: MaybeAvailable<DebugInfo>;
  if (options.debugInfo === false) {
    debugInfo = { available: false, reason: "the program was compiled without debug information (-g)" };
  } else {
    try {
      debugInfo = parseDebugInfo(compile.elf);
    } catch (e) {
      const reason = e instanceof DebugInfoError ? e.message : `could not read the debug information: ${e instanceof Error ? e.message : String(e)}`;
      debugInfo = { available: false, reason };
      warnings.push(reason);
    }
  }
  if (options.optLevel && options.optLevel !== "0") {
    warnings.push(`Compiled with -O${options.optLevel}: variable information may be incomplete (some will show as "value not available").`);
  }
  for (const [name, stage] of Object.entries(stages)) {
    if (name !== "notices" && !Array.isArray(stage) && typeof stage === "object" && isUnavailable(stage as MaybeAvailable<unknown>)) {
      warnings.push(`${name}: ${(stage as { reason: string }).reason}`);
    }
  }

  const loaded = parseElf(compile.elf);
  const bundle: ElfBundle = {
    schemaVersion: SCHEMA_VERSION,
    elf: compile.elf,
    diagnostics: compile.diagnostics,
    stages: {
      tokens: stages.tokens,
      ast: stages.ast,
      llvmIr: stages.llvmIr,
      optimization: { available: false, reason: "generated on demand (the program runs at the chosen optimization level)" },
      assembly: stages.assembly,
      disassembly: Array.isArray(stages.disassembly) ? disassemble(stages.disassembly) : stages.disassembly,
    },
    debugInfo,
    memoryLayout: computeLayout(loaded.segments),
    warnings,
  };
  return { ok: true, bundle, compile };
}

/** The -O2 pass-by-pass view; expensive, so it is requested explicitly. */
export async function buildOptimization(
  llvm: WebAssembly.Module, sysroot: Sysroot, source: string, bundle: ElfBundle,
): Promise<MaybeAvailable<OptimizationPass[]>> {
  const names = isUnavailable(bundle.debugInfo) ? [] : bundle.debugInfo.functions.map((f) => f.name);
  return optimizationPasses(llvm, sysroot, source, names);
}
