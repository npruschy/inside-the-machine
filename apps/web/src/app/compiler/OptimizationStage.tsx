import { diffLines } from "@itm/viz";
import { useMemo, useState } from "react";
import { useController } from "../context";
import { useApp } from "../store";

/** The -O2 pipeline: every pass that changed the IR, with a before/after diff. */
export function OptimizationStage() {
  const controller = useController();
  const opt = useApp((s) => s.optimization);
  const busy = useApp((s) => s.compiler.phase !== "ready");
  const [selected, setSelected] = useState(0);
  const passes = opt.status === "done" ? opt.passes : [];
  const pass = passes[Math.min(selected, passes.length - 1)];
  const diff = useMemo(() => (pass ? diffLines(pass.before, pass.after) : []), [pass]);

  if (opt.status === "idle" || opt.status === "running") {
    return (
      <div className="opt-intro">
        <p>
          The program runs exactly as you wrote it (-O0). Here you can see what the LLVM optimizer would do with -O2:
          each pass receives the IR and transforms it (removes repeated computations, keeps variables in registers, simplifies repetition…).
        </p>
        <p className="muted small">The -O2 passes are not linked to the editor selection: optimized code reorders and merges instructions.</p>
        <button type="button" className="primary" disabled={opt.status === "running" || busy} onClick={() => void controller.optimize()}>
          {opt.status === "running" ? "Generating…" : "Generate the -O2 passes"}
        </button>
      </div>
    );
  }
  if (opt.status === "unavailable") return <p className="warn-note">Could not generate the passes: {opt.reason}</p>;
  if (passes.length === 0) return <p className="muted">No -O2 pass changed the IR of your functions.</p>;
  const added = diff.filter((d) => d.op === "add").length, removed = diff.filter((d) => d.op === "del").length;
  return (
    <div className="opt">
      <ol className="passes" aria-label="Passes that changed the IR">
        {passes.map((p, i) => (
          <li key={i}>
            <button type="button" className={i === selected ? "on" : ""} aria-current={i === selected} onClick={() => setSelected(i)} title={`${p.pass} (${p.scope})`}>
              <span className="mono">{p.pass}</span> <small className="muted">{p.function}</small>
            </button>
          </li>
        ))}
      </ol>
      <div className="diff-box">
        {pass && <p className="small"><strong className="mono">{pass.pass}</strong> on <span className="mono">{pass.scope}</span>: <span className="add-n">+{added}</span> <span className="del-n">−{removed}</span> lines</p>}
        <div className="listing mono diff" data-testid="diff">
          {diff.map((d, i) => <div key={i} className={`ln ${d.op}`}><span className="lno">{d.op === "add" ? "+" : d.op === "del" ? "−" : " "}</span>{d.text}</div>)}
        </div>
      </div>
    </div>
  );
}
