// The asynchronous query API of the emulation worker (section 7.2), exercised through a fake worker that
// structured-clones every message in both directions, exactly as postMessage does.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDebugInfo } from "../../packages/debuginfo/src/index";
import type { WorkerLike } from "../../packages/toolchain/src/index";
import { EmulationClient } from "../../apps/web/src/emulation-client";
import { EmulationService, type EmuRequest, type RecordWithNotes, type StateDiff, type Summary, type Timeline, type View } from "../../apps/web/src/emulation-service";
import type { StackEntry } from "../../apps/web/src/inspect";
import { ROOT, compile } from "./support";

function fakeWorker(): WorkerLike {
  const service = new EmulationService();
  const w: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(m) {
      const { id, req } = structuredClone(m) as { id: number; req: EmuRequest };
      queueMicrotask(() => {
        let reply;
        try { reply = { id, ok: true, value: service.handle(req) }; } catch (e) { reply = { id, ok: false, error: (e as Error).message }; }
        w.onmessage?.({ data: structuredClone(reply) });
      });
    },
    terminate() {},
  };
  return w;
}

async function load(source: string): Promise<{ api: EmulationClient; source: string }> {
  const built = await compile(source);
  const api = new EmulationClient(fakeWorker());
  await api.request<Summary>({ op: "load", elf: built.elf!, debugInfo: parseDebugInfo(built.elf!), config: { checkpointInterval: 5000, windowRadius: 5000 } });
  return { api, source };
}
const corpus = (n: string) => fs.readFileSync(path.join(ROOT, "corpus", n, "main.c"), "utf8");
const lineOf = (src: string, t: string) => src.split("\n").findIndex((l) => l.includes(t)) + 1;

describe("emulation worker API", () => {
  it("fails clearly before a program is loaded", async () => {
    const api = new EmulationClient(fakeWorker());
    await expect(api.request({ op: "summary" })).rejects.toThrow(/no program loaded/);
  });

  it("extend, getState, getRecords, output and summary", async () => {
    const { api } = await load(corpus("hello"));
    expect(await api.request({ op: "extend" })).toBe("exited");
    const sum = await api.request<Summary>({ op: "summary" });
    expect(sum.finished).toBe(true);
    expect(sum.frontier).toBeGreaterThan(100);
    const st = await api.request<{ pc: number; regs: Uint32Array }>({ op: "getState", step: 0 });
    expect(st.pc).toBe(0x10000);
    const recs = await api.request<RecordWithNotes[]>({ op: "getRecords", from: 0, to: 10 });
    expect(recs.map((r) => r.step)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(recs[0]!.instr.mnemonic).toBe("auipc");
    expect(await api.request({ op: "output", step: sum.frontier })).toEqual({ stdout: "Hello, RISC-V!\n", stderr: "" });
  });

  it("line queries find every entry into a line, including each iteration of a loop written on one line", async () => {
    const { api, source } = await load(corpus("factorial"));
    const line = lineOf(source, "printf(\"%u! = %u\\n\"");
    const first = await api.request<number>({ op: "runUntil", query: { kind: "line", line } });
    expect(first).toBeGreaterThan(0);
    await api.request({ op: "extend" });
    expect(await api.request<number>({ op: "findNext", from: 0, query: { kind: "line", line } })).toBe(first);
    const second = await api.request<number>({ op: "findNext", from: first + 1, query: { kind: "line", line } });
    expect(await api.request<number>({ op: "findPrev", before: second, query: { kind: "line", line } })).toBe(first);
    let entries = 0;
    for (let k = first; k >= 0; k = await api.request<number>({ op: "findNext", from: k + 1, query: { kind: "line", line } })) entries++;
    // The loop line is entered once at the start and once after every return from printf/fact: >= 13 iterations.
    expect(entries).toBeGreaterThanOrEqual(13);
    const stack = await api.request<StackEntry[]>({ op: "stack", step: second });
    expect(stack.at(-1)!.frame.function).toBe("main");
  });

  it("control and syscall queries, and a watchpoint on a global", async () => {
    const { api } = await load(corpus("static_globals"));
    await api.request({ op: "extend" });
    const call = await api.request<number>({ op: "findNext", from: 0, query: { kind: "control", control: "call" } });
    const recs = await api.request<RecordWithNotes[]>({ op: "getRecords", from: call, to: call + 1 });
    expect(recs[0]!.control).toBe("call");
    const write = await api.request<number>({ op: "findNext", from: 0, query: { kind: "syscall", number: 64 } });
    expect(write).toBeGreaterThan(call);
    const globals = await api.request<{ name: string; address: number }[]>({ op: "globals", step: 0 });
    const counter = globals.find((g) => g.name === "counter")!;
    const hit = await api.request<number>({ op: "findNext", from: 0, query: { kind: "memWrite", addr: counter.address, size: 4 } });
    const rec = (await api.request<RecordWithNotes[]>({ op: "getRecords", from: hit, to: hit + 1 }))[0]!;
    expect(rec.memWrites[0]!.addr).toBe(counter.address);
    expect(rec.memWrites[0]!.newBytes).toEqual([107, 0, 0, 0]); // counter += hidden (100 + 7)
  });

  it("interactive stdin: the run waits for input, then continues deterministically", async () => {
    const { api } = await load(corpus("scanf_strings"));
    expect(await api.request({ op: "extend" })).toBe("waiting-input");
    await api.request({ op: "feedInput", bytes: new TextEncoder().encode("ada 36 Q\n") });
    await api.request({ op: "feedInput", bytes: new TextEncoder().encode("the rest of the line\n") });
    await api.request({ op: "closeInput" });
    expect(await api.request({ op: "extend" })).toBe("exited");
    const sum = await api.request<Summary>({ op: "summary" });
    expect(await api.request({ op: "output", step: sum.frontier })).toEqual({ stdout: fs.readFileSync(path.join(ROOT, "corpus/scanf_strings/expected.txt"), "utf8"), stderr: "" });
    // Going back and forth after interactive input is still exact.
    const a = await api.request<{ regs: Uint32Array }>({ op: "getState", step: Math.floor(sum.frontier / 2) });
    await api.request({ op: "getState", step: 0 });
    const b = await api.request<{ regs: Uint32Array }>({ op: "getState", step: Math.floor(sum.frontier / 2) });
    expect(Array.from(b.regs)).toEqual(Array.from(a.regs));
  });

  it("records carry didactic notes, e.g. for a division by zero", async () => {
    const { api } = await load(corpus("div_zero"));
    await api.request({ op: "extend" });
    const sum = await api.request<Summary>({ op: "summary" });
    let notes: string[] = [];
    for (let from = 0; from < sum.frontier && notes.length === 0; from += 5000) {
      const recs = await api.request<RecordWithNotes[]>({ op: "getRecords", from, to: Math.min(sum.frontier, from + 5000) });
      notes = recs.flatMap((r) => r.notes.map((n) => n.kind));
    }
    expect(notes).toContain("division-by-zero");
  });

  it("heap and memory queries", async () => {
    const { api } = await load(corpus("linked_list"));
    await api.request({ op: "extend" });
    const sum = await api.request<Summary>({ op: "summary" });
    const mid = await api.request<{ live: { address: number }[] }>({ op: "heap", step: Math.floor(sum.frontier / 2) });
    expect(mid.live.length).toBeGreaterThan(0);
    const bytes = await api.request<Uint8Array>({ op: "readMemory", step: 0, addr: 0x10000, length: 4 });
    expect(Array.from(bytes)).toEqual([0x97, 0x61, 0x00, 0x00]); // auipc gp, 0x6: the first instruction of crt0
  });

  describe("debugger stepping", () => {
    const src = [
      "#include <stdio.h>",
      "int sq(int x) {",
      "    int y = x * x;",
      "    return y;",
      "}",
      "int main(void) {",
      "    int a = 3;",
      "    int b = sq(a) + sq(a + 1);",
      "    printf(\"%d\\n\", b);",
      "    return 0;",
      "}",
    ].join("\n");
    const lineAt = async (api: EmulationClient, step: number) => (await api.request<View>({ op: "view", step })).line;
    const next = (api: EmulationClient, from: number, maxDepth?: number) =>
      api.request<number>({ op: "locate", from, direction: "forward", query: { kind: "lineChange", maxDepth } });

    it("step into, step over (a line with two calls), and the view of a step", async () => {
      const { api } = await load(src);
      // locate extends the live run by itself: nothing was recorded yet.
      const l7 = await api.request<number>({ op: "locate", from: 0, direction: "forward", query: { kind: "lines", lines: [7] } });
      const v7 = await api.request<View>({ op: "view", step: l7 });
      expect(v7.line).toBe(7);
      expect(v7.stack.at(-1)!.frame.function).toBe("main");
      const l8 = await next(api, l7 + 1);
      expect(await lineAt(api, l8)).toBe(8);
      // Step into: line 3 of sq, one frame deeper.
      const into = await next(api, l8 + 1);
      const vInto = await api.request<View>({ op: "view", step: into });
      expect(vInto.line).toBe(3);
      expect(vInto.depth).toBe(v7.depth + 1);
      expect(vInto.stack.at(-1)!.frame.function).toBe("sq");
      // Step over from line 8: both calls run, and returning into the middle of line 8 is not a new entry.
      const over = await next(api, l8 + 1, v7.depth);
      expect(await lineAt(api, over)).toBe(9);
      const vOver = await api.request<View>({ op: "view", step: over });
      const b = vOver.stack.at(-1)!.view!.variables.find((v) => v.name === "b")!;
      expect(b.value).toMatchObject({ kind: "scalar", text: "25" });
      expect(vOver.output.stdout).toBe("");
      const l10 = await next(api, over + 1, v7.depth);
      expect(await lineAt(api, l10)).toBe(10);
      expect((await api.request<View>({ op: "view", step: l10 })).output.stdout).toBe("25\n");
      // Stepping back by line returns exactly to the previous entries.
      expect(await api.request<number>({ op: "locate", from: l10, direction: "backward", query: { kind: "lineChange", maxDepth: v7.depth } })).toBe(over);
      expect(await api.request<number>({ op: "locate", from: over, direction: "backward", query: { kind: "lineChange", maxDepth: v7.depth } })).toBe(l8);
    });

    it("line breakpoints hit once per entry, not when a call returns into the line", async () => {
      const { api } = await load(src);
      const hits = async (lines: number[]) => {
        const out: number[] = [];
        for (let k = await api.request<number>({ op: "locate", from: 0, direction: "forward", query: { kind: "lines", lines } }); k >= 0;
          k = await api.request<number>({ op: "locate", from: k + 1, direction: "forward", query: { kind: "lines", lines } })) out.push(k);
        return out;
      };
      expect((await hits([4])).length).toBe(2);
      expect((await hits([8])).length).toBe(1);
      expect((await hits([3, 9])).length).toBe(3);
      const end = await api.request<View>({ op: "view", step: (await api.request<Summary>({ op: "summary" })).frontier });
      expect(end.finished).toBe(true);
      expect(end.next).toBeNull();
      expect(end.output.stdout).toBe("25\n");
    });

    it("a trap is reported in the view of the final step", async () => {
      const { api } = await load(corpus("null_deref"));
      expect(await api.request<number>({ op: "locate", from: 0, direction: "forward", query: { kind: "trap" } })).toBeGreaterThan(0);
      const sum = await api.request<Summary>({ op: "summary" });
      const v = await api.request<View>({ op: "view", step: sum.frontier });
      expect(v.trap?.explanation).toMatch(/0x0|NULL|nulo/i);
    });
  });
});

describe("timeline, diff and access queries", () => {
  const src = [
    "#include <stdio.h>", "#include <stdlib.h>",
    "int sq(int x) { return x * x; }",
    "int main(void) {",
    "    int *p = malloc(8);",
    "    p[0] = sq(3);",
    "    p[1] = 7;",
    "    printf(\"%d\\n\", p[0] + p[1]);",
    "    free(p);",
    "    return 0;",
    "}",
  ].join("\n");

  it("the timeline marks calls, returns, syscalls, checkpoints and counts every event once", async () => {
    const { api } = await load(src);
    await api.request({ op: "extend" });
    const t = await api.request<Timeline>({ op: "timeline", buckets: 50 });
    const sum = (v: number[]) => v.reduce((x, y) => x + y, 0);
    expect(t.calls).toHaveLength(50);
    expect(sum(t.calls)).toBeGreaterThan(3);
    expect(sum(t.returns)).toBeGreaterThan(3);
    expect(sum(t.syscalls)).toBeGreaterThanOrEqual(2); // write and exit
    expect(sum(t.traps)).toBe(0);
    expect(t.firstCall.filter((n) => n === "sq")).toHaveLength(1);
    expect(t.width * 50).toBeGreaterThanOrEqual(t.frontier);
    const crash = await load(corpus("null_deref"));
    await crash.api.request({ op: "extend" });
    expect(sum((await crash.api.request<Timeline>({ op: "timeline", buckets: 20 })).traps)).toBe(1);
  });

  it("diff reports registers, the bytes that really changed, and heap blocks created between two states", async () => {
    const { api } = await load(src);
    await api.request({ op: "extend" });
    const sum = await api.request<Summary>({ op: "summary" });
    const globals = await api.request<number>({ op: "findNext", from: 0, query: { kind: "line", line: 6 } });
    const d = await api.request<StateDiff>({ op: "diff", a: 0, b: sum.frontier });
    expect(d.regs.length).toBeGreaterThan(3);
    expect(d.heapAllocated.length + d.heapFreed.length).toBe(0); // allocated and freed again by the end
    const mid = await api.request<StateDiff>({ op: "diff", a: 0, b: globals + 1 });
    expect(mid.heapAllocated).toHaveLength(1);
    expect(mid.heapAllocated[0]!.size).toBe(8);
    const same = await api.request<StateDiff>({ op: "diff", a: 5, b: 5 });
    expect(same.regs).toEqual([]);
    expect(same.memory).toEqual([]);
    // Symmetric: swapping the steps swaps the sides.
    const back = await api.request<StateDiff>({ op: "diff", a: globals + 1, b: 0 });
    expect(back.regs.map((r) => [r.reg, r.a, r.b])).toEqual(mid.regs.map((r) => [r.reg, r.b, r.a]));
    for (const m of mid.memory) expect(m.a).not.toEqual(m.b);
  });

  it("memAccess finds the reads and the writes of a byte range", async () => {
    const { api } = await load(src);
    await api.request({ op: "extend" });
    const blockAt = await api.request<{ live: { address: number }[]; freed: { address: number }[] }>({ op: "heap", step: (await api.request<number>({ op: "findNext", from: 0, query: { kind: "line", line: 8 } })) });
    const addr = blockAt.live[0]!.address;
    // malloc zero-fills the block itself; the program's own first access is p[0] = sq(3), after line 6 is entered.
    const line6 = await api.request<number>({ op: "findNext", from: 0, query: { kind: "line", line: 6 } });
    const first = await api.request<number>({ op: "findNext", from: line6, query: { kind: "memAccess", addr, size: 4 } });
    const rec = (await api.request<RecordWithNotes[]>({ op: "getRecords", from: first, to: first + 1 }))[0]!;
    expect(rec.memWrites[0]).toMatchObject({ addr, size: 4, newBytes: [9, 0, 0, 0] });
    const reads: number[] = [];
    for (let k = first + 1; k >= 0 && reads.length < 10; k = await api.request<number>({ op: "findNext", from: k + 1, query: { kind: "memAccess", addr, size: 4 } })) reads.push(k);
    expect(reads.length).toBeGreaterThanOrEqual(2); // the printf argument reads it again
  });
});

describe("user-code queries", () => {
  it("userCode skips library code in both directions and finds every instruction without debug info", async () => {
    const src = ["#include <stdio.h>", "int main(void) {", "    int x = 6 * 7;", "    printf(\"%d\\n\", x);", "    return x - 42;", "}"].join("\n");
    const { api } = await load(src);
    await api.request({ op: "extend" });
    const sum = await api.request<Summary>({ op: "summary" });
    const user = async (k: number) => (await api.request<View>({ op: "view", step: k })).line !== null;
    // Walk forward through the user's code only: the steps visited are exactly those whose pc has a source line.
    const visited: number[] = [];
    for (let k = await api.request<number>({ op: "findNext", from: 0, query: { kind: "userCode" } }); k >= 0 && visited.length < 400; k = await api.request<number>({ op: "findNext", from: k + 1, query: { kind: "userCode" } })) visited.push(k);
    expect(visited.length).toBeGreaterThan(10);
    expect(visited.length).toBeLessThan(sum.frontier / 3); // most of the run is the library and start-up code
    for (const k of visited.slice(0, 60)) expect(await user(k)).toBe(true);
    // A gap in the visited steps is a call into the library (printf), and it is skipped as a single move.
    const gap = visited.findIndex((k, i) => i > 0 && k - visited[i - 1]! > 20);
    expect(gap).toBeGreaterThan(0);
    // Backwards from after the gap lands on the instruction before it.
    expect(await api.request<number>({ op: "findPrev", before: visited[gap]!, query: { kind: "userCode" } })).toBe(visited[gap - 1]);
  });
});
