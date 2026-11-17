// Program-specific checks at concrete steps (allowed by the brief for tests; production code knows no program).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeStackChecker, parseDebugInfo, type DebugInfoResult, type Value } from "../../packages/debuginfo/src/index";
import { TraceSession } from "../../packages/trace/src/index";
import { inspectGlobalsAt, inspectStack, pcsOfLine } from "../../apps/web/src/inspect";
import { ROOT, compile } from "./support";

async function trace(source: string, stdin?: string): Promise<{ s: TraceSession; info: DebugInfoResult; source: string }> {
  const built = await compile(source);
  expect(built.ok, built.rawLog).toBe(true);
  const info = parseDebugInfo(built.elf!);
  const fnStarts = new Set(info.functions.map((f) => f.lowPc));
  const s = new TraceSession(built.elf!, {
    functionStartAt: (pc) => (fnStarts.has(pc) ? pc : null),
    checkAccess: makeStackChecker(info),
  }, { checkpointInterval: 2000, windowRadius: 2000 });
  if (stdin) s.feedInput(new TextEncoder().encode(stdin));
  s.closeInput();
  s.extend();
  return { s, info, source };
}
const corpus = (n: string) => fs.readFileSync(path.join(ROOT, "corpus", n, "main.c"), "utf8");
const lineOf = (source: string, text: string) => source.split("\n").findIndex((l) => l.includes(text)) + 1;
const text = (v: Value | undefined): string => (v?.kind === "scalar" ? v.text : v?.kind === "unavailable" ? `<${v.reason}>` : JSON.stringify(v));

/** Every step at which the first instruction of `line` executes. */
function hits(s: TraceSession, info: DebugInfoResult, line: number): number[] {
  const first = Math.min(...pcsOfLine(info, line));
  const out: number[] = [];
  for (let k = s.findNextPc(0, new Set([first])); k >= 0; k = s.findNextPc(k + 1, new Set([first]))) out.push(k);
  return out;
}

describe("frames and locals: factorial", () => {
  it("each recursive activation of fact() has its own n, and the stack depth follows the recursion", async () => {
    const { s, info } = await trace(corpus("factorial"));
    // fact() is written on one line, so use the first instruction after its prologue rather than the line.
    const body = info.functions.find((f) => f.name === "fact")!.body as { start: number };
    const steps: number[] = [];
    for (let k = s.findNextPc(0, new Set([body.start])); k >= 0; k = s.findNextPc(k + 1, new Set([body.start]))) steps.push(k);
    // main calls fact(i) for i = 0..12; fact(i) recurses down to 1.
    const expected: { n: number; depth: number }[] = [];
    for (let i = 0; i <= 12; i++) for (let n = i; n >= 1 || n === i; n--) { expected.push({ n, depth: i - n + 1 }); if (n <= 1) break; }
    expect(steps.length).toBe(expected.length);
    steps.forEach((k, idx) => {
      const stack = inspectStack(s, info, k);
      const facts = stack.filter((e) => e.frame.function === "fact");
      expect(facts.length, `step ${k}`).toBe(expected[idx]!.depth);
      expect(stack.map((e) => e.frame.function).slice(0, 2)).toEqual(["_start", "main"]);
      const top = stack.at(-1)!.view!;
      expect(top.function).toBe("fact");
      expect(text(top.variables.find((v) => v.name === "n")?.value)).toBe(String(expected[idx]!.n));
      // Outer fact() activations keep their own, larger n (read through spAtCall + frame size).
      const outer = facts.slice(0, -1).map((e) => text(e.view!.variables.find((v) => v.name === "n")?.value));
      expect(outer).toEqual(facts.slice(0, -1).map((_, j) => String(expected[idx]!.n + facts.length - 1 - j)));
    });
  });

  it("in the prologue the variables are reported as not available, with the reason", async () => {
    const { s, info } = await trace(corpus("factorial"));
    const fact = info.functions.find((f) => f.name === "fact")!;
    const entry = s.findNextPc(0, new Set([fact.lowPc]));
    const top = inspectStack(s, info, entry).at(-1)!.view!;
    expect(top.function).toBe("fact");
    expect(top.variables.find((v) => v.name === "n")!.value).toEqual({ kind: "unavailable", reason: "the function frame is still being set up (prologue)" });
  });
});

describe("locals of several types", () => {
  it("pointers: swap() exchanges the caller's variables", async () => {
    const { s, info, source } = await trace(corpus("pointers"));
    const k = hits(s, info, lineOf(source, 'printf("%d %d\\n", x, y);'))[0]!;
    const main = inspectStack(s, info, k).at(-1)!.view!;
    expect(text(main.variables.find((v) => v.name === "x")!.value)).toBe("8");
    expect(text(main.variables.find((v) => v.name === "y")!.value)).toBe("3");
    // arr is initialised on the following line, so read it where it is first used.
    const k2 = hits(s, info, lineOf(source, "int *p = arr;"))[0]!;
    const arr = inspectStack(s, info, k2).at(-1)!.view!.variables.find((v) => v.name === "arr")!;
    expect(arr.typeName).toBe("int[5]");
    expect(arr.value.kind === "aggregate" && arr.value.elements.map((e) => text(e.value))).toEqual(["10", "20", "30", "40", "50"]);
  });

  it("structs: nested fields and a char array, read from the frame", async () => {
    const { s, info, source } = await trace(corpus("structs"));
    const k = hits(s, info, lineOf(source, 'printf("%s area=%d\\n"'))[0]!;
    const r = inspectStack(s, info, k).at(-1)!.view!.variables.find((v) => v.name === "r")!;
    expect(r.typeName).toBe("struct rect");
    if (r.value.kind !== "aggregate") throw new Error("aggregate expected");
    const field = (n: string) => r.value.kind === "aggregate" ? r.value.elements.find((e) => e.label === n)!.value : undefined;
    const pt = (v: Value | undefined) => (v?.kind === "aggregate" ? v.elements.map((e) => `${e.label}=${text(e.value)}`).join(",") : "");
    expect(pt(field("tl"))).toBe("x=1,y=2");
    expect(pt(field("br"))).toBe("x=6,y=9");
    const name = field("name");
    expect(name?.kind === "aggregate" && name.elements.slice(0, 4).map((e) => text(e.value))).toEqual(["98 'b'", "111 'o'", "120 'x'", "0 '\\0'"]);
  });

  it("globals, statics and a char* with a string preview", async () => {
    const { s, info } = await trace(corpus("static_globals"));
    const g = inspectGlobalsAt(s, info, s.frontier);
    const byName = Object.fromEntries(g.map((v) => [v.name, v]));
    expect(text(byName["counter"]!.value)).toBe("107");
    expect(byName["greeting"]!.value).toMatchObject({ kind: "scalar", preview: "global" });
    expect(byName["table"]!.value.kind === "aggregate" && byName["table"]!.value.elements.map((e) => text(e.value))).toEqual(["1", "2", "321", "4"]);
    const atStart = inspectGlobalsAt(s, info, 0);
    expect(text(atStart.find((v) => v.name === "counter")!.value)).toBe("100");
  });
});

describe("heap blocks", () => {
  it("linked_list: 8 live blocks of 8 bytes after building the list, all freed at the end", async () => {
    const { s, info, source } = await trace(corpus("linked_list"));
    const k = hits(s, info, lineOf(source, "list = reverse(list);"))[0]!;
    const live = s.liveBlocksAt(k);
    expect(live.length).toBe(8);
    expect(live.every((b) => b.size === 8 && b.allocFn === "malloc")).toBe(true);
    const list = inspectStack(s, info, k).at(-1)!.view!.variables.find((v) => v.name === "list")!;
    expect(list.value.kind === "scalar" && Number.parseInt(list.value.text, 16)).toBe(live.at(-1)!.address); // the last pushed node is the head
    expect(s.liveBlocksAt(s.frontier)).toEqual([]);
    expect(s.freedBlocksAt(s.frontier).length).toBe(8);
    expect(s.warnings).toEqual([]);
  });

  it("malloc_realloc: realloc moves or resizes, calloc is recorded with n * size", async () => {
    const { s } = await trace(corpus("malloc_realloc"));
    const fns = s.heap.ops.map((o) => o.fn);
    expect(fns).toEqual(["malloc", "realloc", "calloc", "malloc", "free", "free", "free"]);
    expect(s.heap.blocks.find((b) => b.allocFn === "calloc")!.size).toBe(64);
    expect(s.heap.blocks.find((b) => b.allocFn === "realloc")!.size).toBe(48);
    expect(s.liveBlocksAt(s.frontier)).toEqual([]);
  });
});

describe("memory warnings (heuristic: execution continues)", () => {
  it("use_after_free is detected with the evidence of when the block was freed", async () => {
    const { s } = await trace(corpus("use_after_free"));
    expect(s.frontierStop).toBe("exited");
    const w = s.warnings.find((x) => x.kind === "use-after-free")!;
    expect(w).toBeDefined();
    expect(w.message).toMatch(/use after free/);
    expect(w.evidence).toMatch(/of 16 bytes, freed at step \d+/);
    expect(s.outputAt(s.frontier)).toBe("finished\n");
  });

  it("double free is reported when free is called, before the allocator runs", async () => {
    const { s } = await trace("#include <stdlib.h>\nint main(void) { int *p = malloc(4); free(p); free(p); return 0; }\n");
    const w = s.warnings.find((x) => x.kind === "double-free")!;
    expect(w.evidence).toMatch(/malloc returned it at step \d+ and free freed it at step \d+/);
  });

  it("freeing a pointer that malloc never returned is reported even if the allocator then crashes", async () => {
    const { s } = await trace("#include <stdlib.h>\nint main(void) { int *p = malloc(16); free(p + 1); return 0; }\n");
    expect(s.warnings.some((x) => x.kind === "invalid-free")).toBe(true);
  });

  it("reading a local after its function returned is reported as below sp", async () => {
    const { s } = await trace("#include <stdio.h>\nstatic int *leak(void) { int local = 42; int *p = &local; return p; }\nint main(void) { int *p = leak(); volatile int v = *p; (void)v; return 0; }\n");
    expect(s.warnings.some((w) => w.kind === "below-sp")).toBe(true);
  });

  it("out_of_bounds: reading past a local array is reported when it does not land on another variable", async () => {
    const { s, info } = await trace(corpus("out_of_bounds"));
    const w = s.warnings.find((x) => x.kind === "stack-out-of-bounds");
    const frame = info.functions.find((f) => f.name === "main")!;
    expect(w, JSON.stringify({ warnings: s.warnings, vars: frame.variables.map((v) => [v.name, v.location]) })).toBeDefined();
    expect(w!.evidence).toMatch(/"a" \(int\[4\]\)/);
  });

  it("well-behaved programs produce no warnings", async () => {
    for (const n of ["binary_tree", "qsort_fp", "strings_basic", "matrix_mul", "stack_queue"]) {
      const { s } = await trace(corpus(n));
      expect(s.warnings, n).toEqual([]);
    }
  });
});

describe("console and syscalls in the trace", () => {
  it("output is attributed to the step of the write syscall", async () => {
    const { s } = await trace(corpus("hello"));
    expect(s.outputAt(s.frontier)).toBe("Hello, RISC-V!\n");
    const w = s.syscalls.find((e) => e.syscall.number === 64)!;
    expect(s.outputAt(w.step)).toBe("");
    expect(s.outputAt(w.step + 1)).toBe("Hello, RISC-V!\n");
  });

  it("stdin bytes are logged with the step that consumed them", async () => {
    const { s } = await trace(corpus("scanf_ints"), fs.readFileSync(path.join(ROOT, "corpus/scanf_ints/input.txt"), "utf8"));
    const reads = s.syscalls.filter((e) => e.syscall.number === 63 && e.syscall.io);
    expect(reads.length).toBeGreaterThan(0);
    expect(s.machine.inputLog.length).toBe(reads.reduce((n, e) => n + e.syscall.io!.bytes.length, 0));
    expect(s.outputAt(s.frontier)).toBe(fs.readFileSync(path.join(ROOT, "corpus/scanf_ints/expected.txt"), "utf8"));
  });
});
