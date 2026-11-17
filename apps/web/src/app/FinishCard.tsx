import { useEffect, useRef, useState } from "react";
import type { Controller, FinalSummary } from "./controller";
import { Icon } from "./Icon";
import { set, useApp } from "./store";

/** A small card that appears when the program ends: how it ended, what its variables held, what it printed. */
export function FinishCard({ controller }: { controller: Controller }) {
  const view = useApp((s) => s.view);
  const open = useApp((s) => s.finishCard);
  const [sum, setSum] = useState<FinalSummary | null>(null);
  const ended = !!view && view.finished && view.step >= view.frontier;
  const was = useRef(false);

  // It opens by itself the moment the run reaches its end, and closes when the student moves away from the end.
  useEffect(() => {
    if (ended && !was.current) set({ finishCard: true });
    if (!ended && was.current) set({ finishCard: false });
    was.current = ended;
  }, [ended]);

  useEffect(() => {
    if (!open || !ended) return;
    let live = true;
    void controller.finalSummary().then((s) => { if (live) setSum(s); });
    return () => { live = false; };
  }, [open, ended, controller, view?.step]);

  if (!open || !ended || !view) return null;
  const crashed = !!view.trap;
  const out = (sum?.stdout ?? view.output.stdout).trimEnd();
  const lines = out === "" ? [] : out.split("\n");
  const nothingHappened = !!sum && sum.functions.length === 0 && lines.length === 0 && !sum.stderr;
  return (
    <aside className={"finish-card" + (crashed ? " bad" : "")} role="status" aria-label="Program summary" data-testid="finish-card">
      <header>
        <span className="fc-icon"><Icon name={crashed ? "info" : "check"} size={15} /></span>
        <h2>{crashed ? "Your program stopped" : "Your program finished"}</h2>
        <button type="button" className="btn icon-btn" aria-label="Close the summary" onClick={() => set({ finishCard: false })}><Icon name="x" size={14} /></button>
      </header>
      {crashed && <p className="fc-trap">{view.trap!.explanation}</p>}
      <dl>
        {!crashed && view.state.exitCode !== null && (
          <><dt>Exit</dt><dd><span className={"fc-exit" + (view.state.exitCode === 0 ? " ok" : " bad")} title="The value main returned">code {view.state.exitCode}{view.state.exitCode === 0 ? " · success" : " · not zero"}</span></dd></>
        )}
        <dt>Variables</dt>
        <dd>
          {!sum ? <span className="muted">…</span> : sum.functions.length === 0 ? <span className="muted">No variables to show.</span> : sum.functions.map((f) => (
            <span className="fc-fn" key={f.name}><i>{f.name}</i>{f.vars.map((v) => <code key={v.name} title={v.type}>{v.name} = {v.text}</code>)}</span>
          ))}
        </dd>
        <dt>Console</dt>
        <dd>
          {lines.length === 0 && !sum?.stderr ? <span className="muted">Nothing was printed.</span> : <pre>{lines.slice(0, 4).join("\n")}{lines.length > 4 ? `\n… ${lines.length - 4} more lines` : ""}{sum?.stderr ? `\n${sum.stderr.trimEnd()}` : ""}</pre>}
        </dd>
        {sum && sum.heapEver > 0 && (
          <>
            <dt>Heap</dt>
            <dd>{sum.heapLive === 0 ? <span className="ok">Everything you allocated was freed.</span> : <span className="bad">{sum.heapLive} block{sum.heapLive > 1 ? "s" : ""} never freed (a leak).</span>}</dd>
          </>
        )}
      </dl>
      {nothingHappened && <p className="fc-none">Nothing has changed: no variables hold values and nothing was printed.</p>}
      <footer>
        <span className="fc-count">{sum?.steps ?? view.step} instructions executed</span>
        <button type="button" className="btn" onClick={() => { set({ finishCard: false }); void controller.reset(); }}><Icon name="restart" size={14} />Watch it again</button>
      </footer>
    </aside>
  );
}
