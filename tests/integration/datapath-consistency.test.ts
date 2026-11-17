// Phase 6: the didactic datapath model computes its own values (ALU, immediates, loaded values, next pc). On every
// step of the corpus programs they must equal what the emulator recorded.
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TraceSession, type StepRecord } from "../../packages/trace/src/index";
import { datapathEvents, type DatapathEvent } from "../../packages/datapath-model/src/index";
import { ROOT, compile } from "./support";

interface Meta { kind: string; stdin?: string; maxSteps?: number }
const dir = path.join(ROOT, "corpus");
const programs = fs.readdirSync(dir).filter((n) => {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, n, "meta.json"), "utf8")) as Meta;
  return (meta.kind === "ok" || meta.kind === "trap") && !meta.maxSteps; // step-limit programs run for millions of steps
}).sort();

const SHIFT_IMM = new Set(["slli", "srli", "srai"]);
const le = (v: number, size: number) => Array.from({ length: size }, (_, i) => (v >>> (8 * i)) & 0xff);
const get = <K extends DatapathEvent["kind"]>(ev: DatapathEvent[], k: K) => ev.find((e) => e.kind === k) as Extract<DatapathEvent, { kind: K }> | undefined;

/** Every mismatch between the model and the record, as readable strings (empty when consistent). */
function check(r: StepRecord): string[] {
  const ev = datapathEvents(r);
  const bad: string[] = [];
  const say = (what: string, model: unknown, trace: unknown) => { if (model !== trace) bad.push(`${r.instr.mnemonic} @${r.step}: ${what} model=${String(model)} trace=${String(trace)}`); };
  const trapped = r.trap !== null;
  say("ends in trap", ev.at(-1)!.kind === "trap", trapped);

  const unmodelled = get(ev, "unmodelled");
  const wb = get(ev, "writeback");
  for (const w of r.regWrites) {
    if (unmodelled) continue;
    say("writeback reg", wb?.reg, w.reg);
    say("writeback value", wb?.value, w.new);
  }
  if (wb && wb.reg !== 0 && !trapped) say("register written", r.regWrites.length, 1);

  const mw = get(ev, "memWrite");
  say("memory writes", mw ? 1 : 0, r.memWrites.length);
  if (mw && r.memWrites[0]) {
    say("store address", mw.addr, r.memWrites[0].addr);
    say("store bytes", le(mw.value, mw.size).join(","), r.memWrites[0].newBytes.join(","));
  }
  const mr = get(ev, "memRead");
  if (mr) say("load address", mr.addr, r.memReads[0]?.addr);
  if (!trapped) say("memory reads", mr ? 1 : 0, r.memReads.length);

  const imm = get(ev, "immGen");
  if (imm && r.instr.imm !== null) say("immediate", SHIFT_IMM.has(r.instr.mnemonic) ? imm.imm & 31 : imm.imm | 0, r.instr.imm | 0);
  const alu = get(ev, "alu");
  if (alu && /^(add|sub|sll|slt|sltu|xor|srl|sra|or|and|mul|mulh|mulhsu|mulhu|div|divu|rem|remu)i?u?$/.test(r.instr.mnemonic) && r.instr.opcode !== 0x63) {
    say("alu operation", alu.op, r.instr.mnemonic.replace(/i(u?)$/, "$1"));
  }
  const bd = get(ev, "branchDecision");
  if (bd || r.branchTaken !== null) say("branch taken", bd?.taken, r.branchTaken);

  const pu = get(ev, "pcUpdate");
  const exited = r.syscall?.number === 93;
  if (!trapped && !exited && !unmodelled) say("next pc", pu?.to, r.nextPc >>> 0);
  return bad;
}

let checked = 0;
const mnemonics = new Set<string>();

describe("datapath model vs recorded trace", () => {
  afterAll(() => console.log(`Datapath model: ${checked} steps of ${programs.length} programs checked, ${mnemonics.size} distinct instructions`));

  it("covers a non-trivial set of programs", () => expect(programs.length).toBeGreaterThan(40));

  it.each(programs)("%s: every step is consistent", { timeout: 150_000 }, async (name) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, name, "meta.json"), "utf8")) as Meta;
    const built = await compile(fs.readFileSync(path.join(dir, name, "main.c"), "utf8"));
    const s = new TraceSession(built.elf!, {}, { checkpointInterval: 20_000, windowRadius: 20_000 });
    if (meta.stdin) s.feedInput(new TextEncoder().encode(fs.readFileSync(path.join(dir, name, meta.stdin), "utf8")));
    s.closeInput();
    s.extend();
    const classes = new Set<string>();
    const bad: string[] = [];
    for (let from = 0; from < s.frontier; from += 20_000) {
      for (const r of s.getRecords(from, Math.min(s.frontier, from + 20_000))) {
        classes.add(r.instr.mnemonic);
        mnemonics.add(r.instr.mnemonic);
        checked++;
        bad.push(...check(r));
        if (bad.length > 20) break;
      }
    }
    expect(bad).toEqual([]);
    expect(classes.size).toBeGreaterThan(5);
  });
});
