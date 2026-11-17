// The narrated walk through one instruction: the animated events of the executed instruction, shown one stage at a
// time. The student advances with the arrow keys; each stage is a card next to the unit that is working.
import type { DatapathEvent } from "@itm/datapath-model";
import { isAnimated, planStep, type Animation, type Mode } from "@itm/viz";
import type { StepRecord } from "@itm/trace";

export const STAGE_LABEL: Record<DatapathEvent["stage"], string> = {
  fetch: "Fetch", decode: "Decode", execute: "Execute", memory: "Memory", writeback: "Write back",
};

/** How many stages an instruction has in this mode. */
export function walkLength(events: DatapathEvent[], mode: Mode): number {
  return events.filter((e) => isAnimated(e, mode)).length;
}

/**
 * The plan to show while the student is on stage `index`: earlier stages are already done (their wires and units
 * stay lit), the current one plays, later ones do not exist yet.
 */
/** The camera arrives first: the data starts moving `LEAD_MS` after the stage begins. */
export const LEAD_MS = 800;

/** How long the machine animates one stage of the narrated walk, per speed (Slow, Normal, Fast, Maximum): never instant, the student is reading. */
export const STAGE_MS = [4600, 3400, 2300, 1300];

export function walkPlan(record: StepRecord, events: DatapathEvent[], mode: Mode, index: number, stageMs: number): Animation[] {
  const full = planStep(record.step, events, record.control, { mode, stepMs: events.length * 1000 });
  return full.slice(0, index + 1).map((a, k) => (k < index ? { ...a, startMs: -100_000, durationMs: 1 } : { ...a, startMs: LEAD_MS, durationMs: stageMs }));
}
