import { describe, expect, it } from "vitest";
import { compileStages, optimizationPasses, type AstNode, type Stages } from "../../packages/toolchain/src/index";
import { compile, toolchain } from "./support";

const SOURCE = `#include <stdio.h>
#define SQ(x) ((x)*(x))
int g = 3;
static int sq(int v) {
  return SQ(v) + g;
}
int main(void) { printf("%d é\\n", sq(4)); return 0; }
`;
const bytes = new TextEncoder().encode(SOURCE);
const slice = (r: { start: number; end: number }) => new TextDecoder().decode(bytes.subarray(r.start, r.end));

async function stages(source = SOURCE): Promise<Stages> {
  const { llvm, sysroot } = await toolchain();
  const built = await compile(source);
  return compileStages(llvm, sysroot, source, built.objdump);
}

const find = (n: AstNode, kind: string, name?: string): AstNode | undefined =>
  n.kind === kind && (name === undefined || n.attrs["name"] === name) ? n : n.children.map((c) => find(c, kind, name)).find(Boolean);

describe("tokens", () => {
  it("every token range points at exactly its own text in the source (byte offsets)", async () => {
    const s = await stages();
    if ("available" in s.tokens) throw new Error(s.tokens.reason);
    expect(s.tokens.length).toBeGreaterThan(30);
    for (const t of s.tokens) expect(slice(t.range), `${t.kind} ${t.text}`).toBe(t.text);
  });
  it("only tokens of the user's file are kept, not those of included headers", async () => {
    const s = await stages();
    if ("available" in s.tokens) throw new Error(s.tokens.reason);
    expect(s.tokens[0]).toMatchObject({ kind: "int", text: "int" });
    expect(s.tokens.map((t) => t.text).join(" ")).toContain("int g = 3 ;");
    expect(s.tokens.some((t) => t.text === "__printf_float")).toBe(false);
  });
  it("the kinds are the compiler's own (keyword, identifier, literal, punctuation)", async () => {
    const s = await stages();
    if ("available" in s.tokens) throw new Error(s.tokens.reason);
    const kinds = new Set(s.tokens.map((t) => t.kind));
    for (const k of ["int", "identifier", "numeric_constant", "string_literal", "l_paren", "semi", "return"]) expect(kinds.has(k), k).toBe(true);
  });
  it("non-ASCII text shifts byte offsets, not character offsets", async () => {
    const s = await stages();
    if ("available" in s.tokens) throw new Error(s.tokens.reason);
    const lit = s.tokens.find((t) => t.kind === "string_literal")!;
    expect(lit.range.end - lit.range.start).toBe(new TextEncoder().encode(lit.text).length);
    expect(lit.text).toContain("é");
  });
});

describe("AST", () => {
  it("contains only the user's declarations, not the thousands from the headers", async () => {
    const s = await stages();
    if ("available" in s.ast) throw new Error(s.ast.reason);
    expect(s.ast.children.map((c) => `${c.kind}:${c.attrs["name"]}`)).toEqual(["VarDecl:g", "FunctionDecl:sq", "FunctionDecl:main"]);
  });
  it("declaration ranges cover their source text", async () => {
    const s = await stages();
    if ("available" in s.ast) throw new Error(s.ast.reason);
    const main = find(s.ast, "FunctionDecl", "main")!;
    expect(slice(main.range!)).toMatch(/^int main\(void\) \{ printf\(.*return 0; \}$/s);
    expect(slice(find(s.ast, "VarDecl", "g")!.range!)).toBe("int g = 3");
    expect(slice(find(s.ast, "FunctionDecl", "sq")!.range!)).toMatch(/^static int sq\(int v\) \{\n {2}return SQ\(v\) \+ g;\n\}$/);
  });
  it("expression nodes carry their type and operator, and macro expansions map to the invocation site", async () => {
    const s = await stages();
    if ("available" in s.ast) throw new Error(s.ast.reason);
    const plus = find(s.ast, "BinaryOperator")!;
    expect(plus.attrs).toMatchObject({ opcode: "+", type: "int" });
    expect(slice(plus.range!)).toBe("SQ(v) + g");
    const call = find(s.ast, "CallExpr")!;
    expect(call.children.length).toBeGreaterThan(0);
    expect(find(s.ast, "DeclRefExpr", undefined)?.attrs["referencedDecl"]).toBeDefined();
  });
});

describe("IR, assembly and disassembly", () => {
  it("LLVM IR has the functions and readable value names", async () => {
    const s = await stages();
    if (typeof s.llvmIr !== "string") throw new Error(s.llvmIr.reason);
    expect(s.llvmIr).toMatch(/define .*i32 @main\(\)/);
    expect(s.llvmIr).toMatch(/define .*i32 @sq\(i32 .*%v\)/);
    expect(s.llvmIr).toContain("@g = ");
  });
  it("assembly has .loc directives that tie instructions to source lines", async () => {
    const s = await stages();
    if (typeof s.assembly !== "string") throw new Error(s.assembly.reason);
    expect(s.assembly).toMatch(/\.loc\s+\d+\s+4\b/); // the line of `static int sq`
    expect(s.assembly).toContain("main:");
  });
  it("the disassembly lists every 4-byte instruction with address and word", async () => {
    const s = await stages();
    if ("available" in s.disassembly) throw new Error(s.disassembly.reason);
    expect(s.disassembly.length).toBeGreaterThan(1000);
    expect(s.disassembly[0]).toMatchObject({ address: 0x10000 });
    for (const i of s.disassembly.slice(0, 50)) expect(i.word & 3).toBe(3);
    expect(s.disassembly.some((i) => i.text.startsWith("mul"))).toBe(true);
  });
  it("when the program does not compile, the stages that need valid code report Unavailable with a reason", async () => {
    const s = await stages("int main(void) { return +; }\n");
    for (const v of [s.ast, s.llvmIr, s.assembly, s.disassembly]) expect("available" in (v as object)).toBe(true);
    expect((s.ast as { reason: string }).reason).toMatch(/does not compile/);
  });
  it("tokens are still available for code with errors (the lexer does not need valid syntax)", async () => {
    const s = await stages("int main(void) { return +; }\n");
    if ("available" in s.tokens) throw new Error(s.tokens.reason);
    expect(s.tokens.map((t) => t.text).join(" ")).toBe("int main ( void ) { return + ; }");
  });
  it("oversized artifacts are truncated with a visible notice", async () => {
    const { llvm, sysroot } = await toolchain();
    const s = await compileStages(llvm, sysroot, SOURCE, undefined, { maxSourceBytes: 1e6, compileTimeoutMs: 1000, maxArtifactChars: 200 });
    expect(typeof s.llvmIr === "string" && s.llvmIr).toMatch(/truncated/);
    expect(s.notices.length).toBeGreaterThan(0);
  });
});

describe("optimisation pipeline (on demand)", () => {
  it("returns only the passes that changed the IR, with before/after text", async () => {
    const { llvm, sysroot } = await toolchain();
    const src = "int work(int n) { int s = 0; for (int i = 0; i < n; i++) s += i * 2; return s; }\nint main(void) { return work(10); }\n";
    const passes = await optimizationPasses(llvm, sysroot, src, ["work", "main"]);
    if ("available" in passes) throw new Error(passes.reason);
    expect(passes.length).toBeGreaterThan(2);
    for (const p of passes) {
      expect(p.before).not.toBe(p.after);
      for (const f of p.function.split(", ")) expect(["work", "main", "[module]"]).toContain(f); // [module]: passes that run on the whole module
    }
    expect(passes.map((p) => p.pass).join(" ")).toMatch(/SROA|Mem2Reg|InstCombine|LoopRotate/);
  });
  it("says why when there is nothing to analyse", async () => {
    const { llvm, sysroot } = await toolchain();
    expect(await optimizationPasses(llvm, sysroot, "int main(void){return 0;}", [])).toMatchObject({ available: false });
  });
});
