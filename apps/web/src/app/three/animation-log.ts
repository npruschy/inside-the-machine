import type { Unit } from "@itm/datapath-model";

export interface AnimationLogEntry { step: number; eventIndex: number; kind: string; unit: Unit; startMs: number }
/** Debug record: every animation started, with the event it comes from (last 200). */
export const animationLog: AnimationLogEntry[] = [];
