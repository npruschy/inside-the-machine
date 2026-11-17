// Intermediate compiler stages for the "inside the compiler" views: tokens, AST, LLVM IR, assembly, disassembly
// and (on demand) the optimisation pipeline. All ranges are byte offsets into the UTF-8 source text.
import { DEFAULT_LIMITS, truncateArtifact, type Limits } from "./limits";
import { readFile, runLlvm, treeFromFiles, type Tree } from "./llvm-runner";
import type { Sysroot } from "./compile";

export interface Unavailable { available: false; reason: string }
export interface SourceRange { start: number; end: number }
export interface Token { kind: string; text: string; range: SourceRange }
export interface AstNode {
  kind: string;
  range: SourceRange | null;
  attrs: Record<string, string | number | boolean>;
  children: AstNode[];
}
export interface DisassembledRaw { address: number; word: number; text: string }
export interface OptimizationPass {
  pass: string;
  /** Function the pass ran on ("[module]" for passes that run on the whole module). */
  function: string;
  /** What the pass operated on: the function, the module, or a loop / region inside a function. */
  scope: string;
  before: string;
  after: string;
}

export interface Stages {
  tokens: Token[] | Unavailable;
  ast: AstNode | Unavailable;
  llvmIr: string | Unavailable;
  assembly: string | Unavailable;
  disassembly: DisassembledRaw[] | Unavailable;
  /** Visible notices (for example that an artifact was truncated). */
  notices: string[];
}

const MAIN = "/w/main.c";
const TARGET = ["--target=riscv32-unknown-elf", "-march=rv32im", "-mabi=ilp32", "-nostdlibinc", "-isystem", "/sysroot/include"];

const unavailable = (reason: string): Unavailable => ({ available: false, reason });

function mounts(sysroot: Sysroot, source: string): Record<string, Tree> {
  return {
    "/w": treeFromFiles({ "main.c": new TextEncoder().encode(source) }),
    "/tmp": new Map() as Tree,
    "/sysroot": treeFromFiles(sysroot.sys),
    "/usr": treeFromFiles(sysroot.usr),
  };
}

/** Byte offset of the start of every line (1-based line numbers index `starts[line - 1]`). */
function lineStarts(bytes: Uint8Array): number[] {
  const starts = [0];
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0x0a) starts.push(i + 1);
  return starts;
}

/** Parses `clang -Xclang -dump-tokens` output, keeping only tokens spelled in the user's file. */
export function parseTokens(dump: string, source: string): Token[] {
  const bytes = new TextEncoder().encode(source);
  const starts = lineStarts(bytes);
  const out: Token[] = [];
  for (const line of dump.split("\n")) {
    // Macro-expanded tokens read `Loc=<expansion-site <Spelling=where-it-is-written>>`; a token belongs to the
    // text where it is written. Tokens spelled in headers (e.g. NULL, EOF) have no place in the user's source.
    const loc = /\tLoc=<(\S+?)(?: <Spelling=(\S+?)>)?>$/.exec(line);
    const where = loc ? (loc[2] ?? loc[1]!) : undefined;
    if (!where || !where.startsWith(`${MAIN}:`)) continue;
    const pos = /:(\d+):(\d+)$/.exec(where);
    const head = /^(\w+) '(.*)'\t/.exec(line);
    if (!pos || !head || head[1] === "eof") continue; // `eof` is the lexer's end marker, not source text
    const start = (starts[Number(pos[1]) - 1] ?? 0) + Number(pos[2]) - 1;
    out.push({ kind: head[1]!, text: head[2]!, range: { start, end: start + new TextEncoder().encode(head[2]!).length } });
  }
  return out;
}

interface JsonNode { kind?: string; isImplicit?: boolean; loc?: unknown; range?: { begin?: JsonLoc; end?: JsonLoc }; inner?: JsonNode[]; [k: string]: unknown }
interface JsonLoc { offset?: number; tokLen?: number; file?: string; spellingLoc?: JsonLoc; expansionLoc?: JsonLoc }

/** Follows clang's JSON elision rules: `file` is only written when it changes, in document order. */
function trackFile(value: unknown, state: { file: string }): void {
  if (Array.isArray(value)) { for (const v of value) trackFile(v, state); return; }
  if (typeof value !== "object" || value === null) return;
  const o = value as Record<string, unknown>;
  if (typeof o["file"] === "string") state.file = o["file"] as string;
  for (const [k, v] of Object.entries(o)) if (k !== "includedFrom") trackFile(v, state);
}

const ATTRS = ["name", "opcode", "value", "castKind", "valueCategory", "storageClass", "tagUsed", "isUsed"] as const;

function convert(n: JsonNode): AstNode {
  const attrs: AstNode["attrs"] = {};
  for (const k of ATTRS) { const v = n[k]; if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") attrs[k] = v; }
  const type = (n["type"] as { qualType?: string } | undefined)?.qualType;
  if (type) attrs["type"] = type;
  const ref = n["referencedDecl"] as { name?: string; kind?: string } | undefined;
  if (ref?.name) attrs["referencedDecl"] = ref.name;
  const begin = n.range?.begin, end = n.range?.end;
  const startLoc = begin?.expansionLoc ?? begin, endLoc = end?.expansionLoc ?? end;
  const range = startLoc?.offset !== undefined && endLoc?.offset !== undefined
    ? { start: startLoc.offset, end: endLoc.offset + (endLoc.tokLen ?? 0) } : null;
  return { kind: n.kind ?? "?", range, attrs, children: (n.inner ?? []).map(convert) };
}

/** Prunes the AST dump to the declarations written in the user's file (headers and implicit decls are dropped). */
export function parseAst(json: string): AstNode {
  const root = JSON.parse(json) as JsonNode;
  const state = { file: "" };
  const kept: AstNode[] = [];
  for (const decl of root.inner ?? []) {
    trackFile(decl.loc, state);
    const fileOfDecl = state.file;
    trackFile(decl.range, state);
    trackFile(decl.inner, state);
    if (decl.isImplicit || fileOfDecl !== MAIN) continue;
    kept.push(convert(decl));
  }
  return { kind: "TranslationUnitDecl", range: null, attrs: {}, children: kept };
}

/** Parses `llvm-objdump -d` text into instructions (RV32IM has only 4-byte instructions). */
export function parseDisassembly(objdump: string): DisassembledRaw[] {
  const out: DisassembledRaw[] = [];
  for (const line of objdump.split("\n")) {
    const m = /^\s*([0-9a-f]+):\s+([0-9a-f]{8})\s+(.+)$/.exec(line);
    if (m) out.push({ address: parseInt(m[1]!, 16), word: parseInt(m[2]!, 16), text: m[3]!.replace(/\s+/g, " ").trim() });
  }
  return out;
}

/** Runs the compiler once per stage. Each stage failing independently becomes `Unavailable` with its reason. */
export async function compileStages(
  llvm: WebAssembly.Module, sysroot: Sysroot, source: string, objdump: string | undefined, limits: Limits = DEFAULT_LIMITS,
): Promise<Stages> {
  const m = mounts(sysroot, source);
  const notices: string[] = [];
  const run = (args: string[]) => runLlvm(llvm, ["clang", ...TARGET, ...args], m);
  const stage = async <T>(name: string, fn: () => Promise<T>): Promise<T | Unavailable> => {
    try { return await fn(); } catch (e) { return unavailable(`${name}: ${e instanceof Error ? e.message : String(e)}`); }
  };

  const tokens = await stage("tokens", async () => {
    const r = await run(["-fsyntax-only", "-Xclang", "-dump-tokens", MAIN]);
    if (r.exitCode !== 0) throw new Error("the source does not compile");
    if (r.stderrTruncated) throw new Error("token dump exceeds the output limit");
    return parseTokens(r.stderr, source);
  });
  const ast = await stage("ast", async () => {
    const r = await run(["-fsyntax-only", "-Xclang", "-ast-dump=json", MAIN]);
    if (r.exitCode !== 0) throw new Error("the source does not compile");
    if (r.stdoutTruncated) throw new Error("syntax tree exceeds the output limit");
    return parseAst(r.stdout);
  });
  const text = async (name: string, args: string[], file: string): Promise<string | Unavailable> => stage(name, async () => {
    const r = await run([...args, MAIN, "-o", file]);
    const out = readFile(m["/w"]!, file.replace("/w/", ""));
    if (r.exitCode !== 0 || !out) throw new Error("the source does not compile");
    const t = truncateArtifact(new TextDecoder().decode(out.subarray(0, limits.maxArtifactChars * 4)), limits);
    if (t.truncated) notices.push(`${name} was truncated because it exceeded the size limit`);
    return t.text;
  });
  const llvmIr = await text("llvmIr", ["-S", "-emit-llvm", "-O0", "-g", "-fno-discard-value-names"], "/w/main.ll");
  const assembly = await text("assembly", ["-S", "-O0", "-g"], "/w/main.s");
  const disassembly: Stages["disassembly"] = objdump === undefined ? unavailable("no objdump output (the program did not link)") : parseDisassembly(objdump);
  return { tokens, ast, llvmIr, assembly, disassembly, notices };
}

const PASS = /^;? ?\*\*\* IR Dump After (.+?) on (.+?) \*\*\*\s*$/;

/**
 * The -O2 pipeline, pass by pass, for the user's functions: only passes that changed the IR are returned. This
 * is expensive, so it is generated on demand; the program that runs always uses the level the student chose.
 */
export async function optimizationPasses(
  llvm: WebAssembly.Module, sysroot: Sysroot, source: string, functions: string[], limits: Limits = DEFAULT_LIMITS,
): Promise<OptimizationPass[] | Unavailable> {
  if (functions.length === 0) return unavailable("no functions to analyse");
  const r = await runLlvm(llvm, ["clang", ...TARGET, "-O2", "-S", "-emit-llvm", MAIN, "-o", "/w/opt.ll",
    "-mllvm", "-print-after-all", "-mllvm", `-filter-print-funcs=${functions.join(",")}`], mounts(sysroot, source));
  if (r.exitCode !== 0) return unavailable("the source does not compile at -O2");
  if (r.stderrTruncated) return unavailable("the optimization pipeline exceeds the output limit");
  const passes: OptimizationPass[] = [];
  const last = new Map<string, string>();
  let current: { pass: string; fn: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const after = current.lines.join("\n").trim();
    // A loop's dump only holds that loop, so it is only comparable with the previous dump of the same scope.
    const before = last.get(current.fn);
    // Scopes look like: work, [module], (work, main) for call-graph SCCs, or "loop %x in function work".
    const fn = /in function (\S+)$/.exec(current.fn)?.[1] ?? /^\((.*)\)$/.exec(current.fn)?.[1] ?? current.fn;
    if (before !== undefined && before !== after) passes.push({ pass: current.pass, function: fn, scope: current.fn, before, after });
    last.set(current.fn, after);
    current = null;
  };
  for (const line of r.stderr.split("\n")) {
    const m = PASS.exec(line);
    if (m) { flush(); current = { pass: m[1]!, fn: m[2]!, lines: [] }; } else current?.lines.push(line);
  }
  flush();
  const total = passes.reduce((n, p) => n + p.before.length + p.after.length, 0);
  if (total > limits.maxArtifactChars) return passes.slice(0, Math.max(1, Math.floor(passes.length * limits.maxArtifactChars / total)));
  return passes;
}
