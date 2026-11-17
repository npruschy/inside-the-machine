// Layer 2 composition for the UI: the trace's call frames (layer 1, from call/return instructions) plus DWARF
// (variables, types) give the stack with typed variables at any recorded step.
import { Types, inspectActivation, inspectGlobals, type ActivationView, type DebugInfoResult, type MemoryReader, type VariableView } from "@itm/debuginfo";
import type { Frame, TraceSession } from "@itm/trace";

export interface StackEntry {
  frame: Frame;
  /** null when the function has no debug information (for example inside the C library). */
  view: ActivationView | null;
}

/** Memory reader over the machine's current state; null for any unmapped byte. */
export function machineReader(session: TraceSession): MemoryReader {
  const mem = session.machine.mem;
  return {
    read(addr, length) {
      const limit = session.machine.layout!.memorySize;
      if (!Number.isSafeInteger(addr) || !Number.isSafeInteger(length) || addr < 0 || length < 0 || addr + length > limit) return null;
      for (let a = addr; a < addr + length; a = (a | 4095) + 1) if (!mem.isMapped(a >>> 0)) return null;
      return mem.peek(addr >>> 0, length);
    },
  };
}

/** The call stack at `step`, outermost first, each frame with its variables in scope. */
/** Frames (innermost first) whose variables are read; deeper ones are listed without them. */
const INSPECTED_FRAMES = 64;

export function inspectStack(session: TraceSession, info: DebugInfoResult, step: number): StackEntry[] {
  const frames = session.framesAt(step);
  const state = session.stateAt(step);
  const mem = machineReader(session);
  const types = new Types(info.types);
  // A runaway recursion can have tens of thousands of frames: only the innermost ones are inspected (and shown).
  const firstInspected = Math.max(0, frames.length - INSPECTED_FRAMES);
  return frames.map((frame, i) => {
    if (i < firstInspected) return { frame, view: null };
    const callee = frames[i + 1];
    const innermost = callee === undefined;
    const pc = innermost ? state.pc : callee.callPc;
    const view = inspectActivation(info, innermost ? { pc, s0: state.regs[8]! } : { pc, spAtCall: callee.spAtCall }, mem, types);
    return { frame, view };
  });
}

export function inspectGlobalsAt(session: TraceSession, info: DebugInfoResult, step: number): VariableView[] {
  session.seek(step);
  return inspectGlobals(info, machineReader(session));
}

/** All addresses whose instructions belong to `line` of the user's file. */
export function pcsOfLine(info: DebugInfoResult, line: number): Set<number> {
  const out = new Set<number>();
  const rows = info.lineTable;
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i]!;
    if (r.endSequence || r.line !== line) continue;
    if (!Number.isSafeInteger(r.address) || r.address < 4096 || r.address % 4 !== 0) continue;
    const end = Math.min(rows[i + 1]!.address, 16 << 20);
    for (let a = r.address; a < end && out.size < 262_144; a += 4) out.add(a);
    if (out.size >= 262_144) break;
  }
  return out;
}
