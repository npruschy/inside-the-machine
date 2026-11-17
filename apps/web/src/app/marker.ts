// Which instruction the panels mark as "the one on screen": during the narrated walk it is the instruction that is
// running, and it moves on to the next one when the program counter advances (the last stage); otherwise it is the
// instruction that runs next. The assembly panel and the C editor both read it, so they never disagree.
import { datapathEvents } from "@itm/datapath-model";
import { walkLength } from "./three/walk";
import type { AppState } from "./store";

export function markerPc(s: Pick<AppState, "view" | "walk" | "mode">): { pc: number; running: boolean } | null {
  const view = s.view;
  if (!view) return null;
  const walking = !!view.previous && s.walk !== null && s.walk.step === view.step;
  const running = walking && s.walk!.index < walkLength(datapathEvents(view.previous!), s.mode) - 1;
  return { pc: running ? view.previous!.pc : view.state.pc, running };
}

/**
 * The C line to mark in the editor for the marked instruction. Inside the C library (printf, scanf…) there is no
 * line of the user's code, so the line is the one of the call that led there, found through the call stack.
 */
export function markerLine(s: Pick<AppState, "view" | "walk" | "mode" | "program">): number {
  const m = markerPc(s);
  const lines = s.program?.lines;
  if (!m || !lines) return 0;
  const own = lines.at(m.pc);
  if (own) return own;
  const stack = s.view?.stack ?? [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const l = lines.at(stack[i]!.frame.callPc);
    if (l) return l;
  }
  return 0;
}
