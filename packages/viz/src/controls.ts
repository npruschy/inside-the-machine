// Which execution controls are valid in a given state. A control is enabled only when its operation can do
// something: going back at step 0, or going forward after the program ended, would do nothing.

export interface ControlState {
  step: number;
  frontier: number;
  finished: boolean;
  busy: boolean;
  running: boolean;
  waitingInput: boolean;
  hasLines: boolean;
  breakpoints: number;
  /** A step marked for comparison, or null. */
  mark: number | null;
}

export interface Availability {
  run: boolean; pause: boolean; stepInstr: boolean; stepLine: boolean; stepOver: boolean;
  backInstr: boolean; backLine: boolean; backToPoint: boolean; reset: boolean; seek: boolean;
}

export function controlAvailability(s: ControlState): Availability {
  const idle = !s.busy && !s.running;
  const atEnd = s.finished && s.step >= s.frontier;
  const forward = idle && !atEnd;
  return {
    run: forward,
    pause: s.running,
    stepInstr: forward,
    stepLine: forward && s.hasLines,
    stepOver: forward && s.hasLines,
    backInstr: idle && s.step > 0,
    backLine: idle && s.step > 0 && s.hasLines,
    backToPoint: idle && s.step > 0 && (s.breakpoints > 0 || (s.mark !== null && s.mark < s.step)),
    reset: idle && s.step > 0,
    seek: !s.busy && s.frontier > 0,
  };
}

export type EmulatorStatus = "idle" | "running" | "busy" | "waiting-input" | "finished" | "trapped" | "step-limit";

/** The state shown to the student next to the timeline. */
export function emulatorStatus(s: ControlState & { trapped: boolean; stepLimit: boolean }): EmulatorStatus {
  if (s.running) return "running";
  if (s.busy) return "busy";
  if (s.waitingInput) return "waiting-input";
  if (s.finished && s.step >= s.frontier) return s.trapped ? "trapped" : s.stepLimit ? "step-limit" : "finished";
  return "idle";
}

export const STATUS_TEXT: Record<EmulatorStatus, string> = {
  idle: "Paused", running: "Running", busy: "Working…", "waiting-input": "Waiting for input",
  finished: "Program finished", trapped: "Stopped by an error", "step-limit": "Stopped: instruction limit",
};
