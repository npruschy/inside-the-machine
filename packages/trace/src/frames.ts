/** A function activation reconstructed from call and return instructions. */
export interface Frame {
  function: string;
  /** Address the call jumped to. */
  entry: number;
  /** Step of the call instruction (-1 for the initial frame). */
  callStep: number;
  callPc: number;
  returnAddress: number;
  /** sp when the call instruction executed. */
  spAtCall: number;
  /** True when the entry matches the start of a function described by the debug information. */
  verified: boolean;
}

export interface CallEvent { kind: "call"; step: number; frame: Frame }
export interface ReturnEvent { kind: "return"; step: number; pc: number; target: number }
export type FrameEvent = CallEvent | ReturnEvent;

export function applyFrameEvent(stack: Frame[], e: FrameEvent): void {
  if (e.kind === "call") { stack.push(e.frame); return; }
  // Normally the top frame returns; if the stack got out of sync (longjmp-like code), unwind to the match.
  for (let i = stack.length - 1; i >= 1; i--) {
    if (stack[i]!.returnAddress === e.target) { stack.length = i; return; }
  }
}
