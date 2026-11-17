// Execution trace → educational event → visual animation. The datapath model turns a StepRecord into
// DatapathEvents; this module decides which of them a mode animates, in what order and colour, and, when the
// execution moves faster than animations can follow, aggregates them into activity per unit instead of
// dropping them silently. Every animation keeps the index of the event it comes from.
import type { DatapathEvent, Unit } from "@itm/datapath-model";

export type Mode = "beginner" | "intermediate" | "advanced";
export type Semantic = "read" | "write" | "current" | "ok" | "stack" | "error";

/** Event kinds animated in each mode; the others are still listed in the event log, only not animated. */
const ANIMATED: Record<Mode, ReadonlySet<DatapathEvent["kind"]>> = {
  beginner: new Set(["fetch", "regRead", "alu", "memRead", "memWrite", "writeback", "branchTarget", "branchDecision", "system", "trap"]),
  intermediate: new Set(["fetch", "regRead", "immGen", "alu", "branchTarget", "branchDecision", "memRead", "memWrite", "writeback", "system", "pcUpdate", "trap"]),
  advanced: new Set(["fetch", "pcIncrement", "decode", "regRead", "immGen", "alu", "branchTarget", "branchDecision", "memRead", "memWrite", "writeback", "system", "unmodelled", "pcUpdate", "trap"]),
};

export function isAnimated(e: DatapathEvent, mode: Mode): boolean {
  return ANIMATED[mode].has(e.kind);
}

/** Meaning of an event, from which its colour and symbol follow. */
export function semanticOf(e: DatapathEvent, control: "none" | "call" | "return" | "syscall" | "trap"): Semantic {
  switch (e.kind) {
    case "trap": return "error";
    case "fetch": case "regRead": case "memRead": return "read";
    case "memWrite": return "write";
    case "writeback": return e.reg === 0 ? "current" : "write";
    case "pcUpdate": return control === "call" || control === "return" ? "stack" : "write";
    case "system": return "stack";
    default: return "current";
  }
}

export interface Animation {
  /** Step of the instruction and index of the source event in datapathEvents(record). */
  step: number;
  eventIndex: number;
  kind: DatapathEvent["kind"];
  unit: Unit;
  semantic: Semantic;
  /** Values moving between units (empty: the unit itself is highlighted). */
  flows: DatapathEvent["flows"];
  label: string;
  startMs: number;
  durationMs: number;
  /** True when this restores state while going back in time. */
  backward: boolean;
}

export interface PlanOptions {
  mode: Mode;
  /** Total time for one instruction; 0 = show the end state at once. */
  stepMs: number;
  /**
   * "backward": the instruction is being un-done by restoring recorded state. The same events are shown in reverse
   * order and with the data flowing back; nothing is executed backwards.
   */
  direction?: "forward" | "backward";
}

/** The animations of one instruction, in event order, spread over `stepMs`. */
export function planStep(step: number, events: DatapathEvent[], control: "none" | "call" | "return" | "syscall" | "trap", opts: PlanOptions): Animation[] {
  const backward = opts.direction === "backward";
  const chosen = events.map((e, i) => ({ e, i })).filter(({ e }) => isAnimated(e, opts.mode));
  if (backward) chosen.reverse();
  const slot = chosen.length ? opts.stepMs / chosen.length : 0;
  return chosen.map(({ e, i }, k) => ({
    step, eventIndex: i, kind: e.kind, unit: e.unit, semantic: semanticOf(e, control),
    flows: backward ? e.flows.map((f) => ({ ...f, from: f.to, to: f.from })) : e.flows,
    label: e.text, startMs: k * slot, durationMs: slot, backward,
  }));
}

/** Activity of many instructions at once: how many animated events each unit took part in. */
export interface Activity { steps: number; events: number; perUnit: Map<Unit, number> }

export function aggregate(batch: DatapathEvent[][], mode: Mode): Activity {
  const perUnit = new Map<Unit, number>();
  let events = 0;
  for (const evs of batch) {
    for (const e of evs) {
      if (!isAnimated(e, mode)) continue;
      events++;
      perUnit.set(e.unit, (perUnit.get(e.unit) ?? 0) + 1);
    }
  }
  return { steps: batch.length, events, perUnit };
}
