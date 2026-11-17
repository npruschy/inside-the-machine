// Section 7.4 invariants on the corpus: forward == backward, replay determinism, window regeneration, final state.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TraceSession, type TraceConfig } from "../../packages/trace/src/index";
import { ROOT, compile } from "./support";

interface Meta { kind: string; stdin?: string; maxSteps?: number }
const dir = path.join(ROOT, "corpus");
const ONLY = process.env.TRACE_ONLY?.split(",");
const programs = fs.readdirSync(dir).filter((n) => {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, n, "meta.json"), "utf8")) as Meta;
  return meta.kind === "ok" || meta.kind === "trap";
}).filter((n) => !ONLY || ONLY.includes(n)).sort();

async function session(name: string, extra: Partial<TraceConfig> = {}): Promise<TraceSession> {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, name, "meta.json"), "utf8")) as Meta;
  const built = await compile(fs.readFileSync(path.join(dir, name, "main.c"), "utf8"));
  const s = new TraceSession(built.elf!, {}, { checkpointInterval: 1000, windowRadius: 2000, ...extra, machine: meta.maxSteps ? { maxSteps: meta.maxSteps } : undefined });
  if (meta.stdin) s.feedInput(new TextEncoder().encode(fs.readFileSync(path.join(dir, name, meta.stdin), "utf8")));
  s.closeInput();
  return s;
}

/** Steps to check: every step for short runs, otherwise a spread that includes checkpoint boundaries and the ends. */
function samples(frontier: number, interval: number): number[] {
  if (frontier <= 2500) return Array.from({ length: frontier + 1 }, (_, i) => i);
  const set = new Set<number>([0, 1, 2, frontier, frontier - 1, frontier - 2]);
  for (let i = 0; i < 250; i++) set.add(Math.floor((i * frontier) / 250));
  for (let c = interval; c < frontier; c += Math.max(interval, Math.floor(frontier / 40))) { set.add(c - 1); set.add(c); set.add(c + 1); }
  return [...set].filter((s) => s >= 0 && s <= frontier).sort((a, b) => a - b);
}

describe.each(programs)("trace invariants: %s", (name) => {
  it("forward and backward reconstruction give identical states; replays are deterministic", { timeout: 300_000 }, async () => {
    const a = await session(name);
    a.extend();
    const frontier = a.frontier;
    expect(frontier).toBeGreaterThan(0);
    const finalHash = a.hashAt(frontier);
    const ks = samples(frontier, 1000);

    // Forward: a fresh session that only ever moves forward.
    const b = await session(name);
    b.extend();
    const forward = new Map<number, number>();
    b.seek(0);
    for (const k of ks) forward.set(k, b.hashAt(k));

    // Backward from the end, then in a scrambled order (checkpoint restores in every direction).
    for (const k of [...ks].reverse()) expect(a.hashAt(k), `backward to step ${k}`).toBe(forward.get(k));
    const shuffled = [...ks].sort((x, y) => ((x * 2654435761) >>> 0) - ((y * 2654435761) >>> 0));
    for (const k of shuffled) expect(a.hashAt(k), `random seek to step ${k}`).toBe(forward.get(k));

    // Re-executing from the start reaches the same final state; a second recording gives the same hashes.
    a.seek(0);
    expect(a.hashAt(frontier)).toBe(finalHash);
    expect(b.hashAt(frontier)).toBe(finalHash);
  });

  it("undoing window deltas gives the same state as checkpoint re-execution", async () => {
    const a = await session(name);
    a.extend();
    const f = a.frontier;
    const points = [...new Set([1, Math.floor(f / 3), Math.floor(f / 2), f - 1].filter((k) => k >= 0 && k < f))];
    for (const k of points) {
      const end = Math.min(f, k + 1500);
      a.getRecords(k, end);
      const viaCheckpoint = a.hashAt(k);
      a.seek(end);
      expect(a.seekByUndo(k), `undo from ${end} to ${k}`).toBe(true);
      const { stateHash } = await import("../../packages/trace/src/hash");
      expect(stateHash(a.machine), `undo state at ${k}`).toBe(viaCheckpoint);
    }
  });

  it("regenerating a window from a different checkpoint yields identical records", async () => {
    const a = await session(name);
    a.extend();
    const f = a.frontier;
    const from = Math.max(0, Math.floor(f / 2) - 50), to = Math.min(f, from + 100);
    const first = JSON.stringify(a.getRecords(from, to));
    a.buildWindow(from, to, Math.max(0, from - 1700)); // a different start => a different checkpoint and replay
    const second = JSON.stringify(a.getRecords(from, to));
    expect(second).toBe(first);
    expect(first.length).toBeGreaterThan(100);
  });
});
