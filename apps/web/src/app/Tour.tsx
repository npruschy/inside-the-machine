import type { Controller } from "./controller";
import { set, useApp } from "./store";

interface TourStep { text: string; action: string; run: (c: Controller) => Promise<void> | void }

/** Each step of the guided tour performs a real action on the real execution, and says what to look at. */
const STEPS: TourStep[] = [
  { text: "This is the machine your program runs on. The instruction about to execute is shown below the board, with a plain-language explanation.", action: "Run the first line of C", run: (c) => c.stepLine() },
  { text: "One line of C is several instructions. Watch the CPU: what is read is cyan ◂, what is written is orange ✎. The numbers are the real values of this run.", action: "Run one instruction", run: (c) => c.stepInstruction() },
  { text: "One more. The detail card tells you step by step what just happened, and the memory regions that were touched light up.", action: "Run another instruction", run: (c) => c.stepInstruction() },
  { text: "Want to go back? Execution is reversible: registers and memory recover the values they had, taken from the recording.", action: "Step back one instruction", run: (c) => c.backInstruction() },
  { text: "Now it is your turn. Change the area with the view buttons (General, CPU, Registers, Memory, Heap, Stack), change the level at the top, or use the timeline to jump anywhere.", action: "Finish the tour", run: () => undefined },
];

export function Tour({ controller }: { controller: Controller }) {
  const step = useApp((s) => s.tour);
  const busy = useApp((s) => s.busy || s.running);
  if (step === null) return null;
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <aside className="tour" role="region" aria-label="Step-by-step tour" data-testid="tour">
      <p className="small muted">Tour · step {step + 1} of {STEPS.length}</p>
      <p>{s.text}</p>
      <div className="row">
        <button type="button" className="primary" disabled={busy && !last} onClick={async () => { await s.run(controller); set({ tour: last ? null : step + 1 }); }}>{s.action}</button>
        <button type="button" className="link" onClick={() => set({ tour: null })}>Close the tour</button>
      </div>
    </aside>
  );
}
