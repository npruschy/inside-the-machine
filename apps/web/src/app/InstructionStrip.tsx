// "What is happening now", in words, from the real operands and values: the instruction about to execute and what
// it does (the detail of the explanation follows the educational level).
import { explainRecord, hex32 } from "@itm/viz";
import { useApp } from "./store";

export function InstructionStrip() {
  const view = useApp((s) => s.view);
  const program = useApp((s) => s.program);
  const mode = useApp((s) => s.mode);
  const walk = useApp((s) => s.walk);
  if (!view || !program) {
    return (
      <section className="now empty" aria-label="Current instruction" data-testid="strip">
        <p className="now-text muted">Write your C program and press <strong>Compile</strong>. Then step through it and watch the machine run it.</p>
      </section>
    );
  }
  const walking = walk !== null && walk.step === view.step && view.previous !== null;
  const next = walking ? view.previous : view.next;
  const text = (pc: number) => program.disassembly[program.byAddress.get(pc) ?? -1]?.text;
  const ended = view.finished && view.step >= view.frontier && !walking;
  const explain = next ? explainRecord(next, mode) : null;
  return (
    <section className="now" aria-label="Current instruction" data-testid="strip">
      <h2 className="sr-only">Current instruction</h2>
      {view.trap ? (
        <p className="now-text bad" role="alert"><strong>⚠ The program stopped:</strong> {view.trap.explanation}</p>
      ) : ended ? (
        <p className="now-text ok"><strong>✓ The program finished</strong>{view.state.exitCode !== null ? ` with exit code ${view.state.exitCode}` : ""}. <button type="button" className="link" onClick={() => useApp.setState({ finishCard: true })}>Show summary</button></p>
      ) : (
        <>
          <p className="now-instr mono" data-testid="strip-instr"><span className="addr">{hex32(walking ? view.previous!.pc : view.state.pc)}</span><strong>{text(walking ? view.previous!.pc : view.state.pc) ?? next?.instr.mnemonic ?? "…"}</strong>{walking && <span className="pill s-running">running now</span>}</p>
          <p className="now-text" data-testid="strip-explain">{explain ? explain.summary : "Press Forward to run it and see what it does with the real values."}</p>
          {mode === "advanced" && explain?.details.map((d, i) => <p key={i} className="muted small mono">{d}</p>)}
        </>
      )}
    </section>
  );
}
