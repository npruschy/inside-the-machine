// Phase 7: the contextual explanations are generated from the trace. On every step of real programs they must
// mention the real values that the emulator recorded (register results, addresses, branch outcomes).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TraceSession, type StepRecord } from "../../packages/trace/src/index";
import { num } from "../../packages/datapath-model/src/index";
import { explainRecord, type ExplainMode } from "../../packages/viz/src/index";
import { ROOT, compile } from "./support";

const MODES: ExplainMode[] = ["beginner", "intermediate", "advanced"];
const PROGRAMS = ["factorial", "linked_list", "structs", "bubble_sort", "matrix_mul", "string_reverse", "double_math", "func_pointers", "scanf_ints", "div_zero", "null_deref"];
const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`;

function problems(r: StepRecord): string[] {
  const bad: string[] = [];
  const say = (what: string) => bad.push(`${r.instr.mnemonic}@${r.step}: ${what}`);
  const ex = Object.fromEntries(MODES.map((m) => [m, explainRecord(r, m)])) as Record<ExplainMode, ReturnType<typeof explainRecord>>;
  for (const m of MODES) if (ex[m].summary.length < 10) say(`${m} explanation is empty`);
  if (ex.advanced.details.length === 0) say("advanced adds no detail");
  if (ex.beginner.details.length !== 0) say("beginner has details");
  const t = ex.intermediate.summary;
  const w = r.regWrites.find((x) => x.reg !== 0);
  const m = r.instr.mnemonic;
  if (w && !r.trap && m !== "ecall") {
    const ok = /^(jal|jalr)$/.test(m) ? t.includes(hex(r.pc + 4)) : t.includes(num(w.new));
    if (!ok) say(`intermediate lacks the written value ${num(w.new)}: "${t}"`);
  }
  if (r.memWrites[0] && !r.trap && !t.includes(hex(r.memWrites[0].addr))) say(`store lacks address ${hex(r.memWrites[0].addr)}: "${t}"`);
  if (r.memReads[0] && !r.trap && !t.includes(hex(r.memReads[0].addr))) say(`load lacks address ${hex(r.memReads[0].addr)}: "${t}"`);
  if (r.branchTaken !== null && !t.includes(r.branchTaken ? "yes, it jumps" : "no, it carries on")) say(`branch outcome missing: "${t}"`);
  if (r.trap && !t.includes(r.trap.explanation)) say("trap explanation missing");
  return bad;
}

describe.each(PROGRAMS)("explanations from the trace: %s", (name) => {
  it("every step has a explanation that states its real values", async () => {
    const dir = path.join(ROOT, "corpus", name);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")) as { stdin?: string };
    const built = await compile(fs.readFileSync(path.join(dir, "main.c"), "utf8"));
    const s = new TraceSession(built.elf!, {}, { checkpointInterval: 20_000, windowRadius: 20_000 });
    if (meta.stdin) s.feedInput(new TextEncoder().encode(fs.readFileSync(path.join(dir, meta.stdin), "utf8")));
    s.closeInput();
    s.extend();
    const bad: string[] = [];
    let n = 0;
    for (let from = 0; from < s.frontier && bad.length < 10; from += 20_000) {
      for (const r of s.getRecords(from, Math.min(s.frontier, from + 20_000))) { n++; bad.push(...problems(r)); }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(n).toBeGreaterThan(100);
  });
});
