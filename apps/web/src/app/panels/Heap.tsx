import { hex32 } from "@itm/viz";
import type { HeapBlock } from "@itm/trace";
import { useController } from "../context";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";

function Blocks({ blocks, freed }: { blocks: HeapBlock[]; freed: boolean }) {
  const controller = useController();
  const sel = useApp((s) => s.selection3d);
  return (
    <table className="blocks">
      <thead><tr><th>address</th><th>bytes</th><th>created by</th><th>{freed ? "freed at" : "created at"}</th></tr></thead>
      <tbody>
        {blocks.map((b) => (
          <tr key={b.id} className={(freed ? "freed" : "live") + (sel?.type === "heap" && sel.id === b.id ? " selected" : "")} tabIndex={0} aria-current={sel?.type === "heap" && sel.id === b.id ? "true" : undefined}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); useApp.setState({ selection3d: { type: "heap", id: b.id } }); } }}
            onClick={() => useApp.setState({ selection3d: { type: "heap", id: b.id } })}>
            <td className="mono"><button type="button" className="link" onClick={() => useApp.setState({ memoryAddress: b.address })}>{hex32(b.address)}</button></td>
            <td className="mono">{b.size}</td>
            <td className="mono">{b.allocFn}</td>
            <td><button type="button" className="link" onClick={() => void controller.goTo(freed ? b.freeStep! : b.allocStep)}>step {freed ? b.freeStep : b.allocStep}</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Heap blocks alive and already freed at the current step, and the memory warnings found so far. */
export function Heap() {
  const controller = useController();
  const view = useApp((s) => s.view);
  if (!view) return <Panel id="heap" title="Heap"><Empty>Compile a program to see its dynamic memory.</Empty></Panel>;
  const { live, freed } = view.heap;
  return (
    <Panel id="heap" title="Heap">
      {live.length === 0 && freed.length === 0 && <Empty>The program has not asked for dynamic memory (malloc) up to this step.</Empty>}
      {live.length > 0 && <><h3>Live blocks ({live.length})</h3><Blocks blocks={live} freed={false} /></>}
      {freed.length > 0 && <><h3>Freed blocks ({freed.length})</h3><Blocks blocks={freed} freed /></>}
      {view.warnings.length > 0 && (
        <>
          <h3>Heuristic memory warnings</h3>
          <p className="muted small">These are suspicions found by a heuristic, not proven errors: a confirmed error stops the program.</p>
          <ul className="warnings" aria-live="polite">
            {view.warnings.map((w, i) => (
              <li key={i}>
                <strong><span aria-hidden="true">⚠ </span>warning: {w.message}</strong>{w.count > 1 && <span className="muted"> (×{w.count})</span>}
                <div className="muted">{w.evidence}</div>
                <button type="button" className="link" onClick={() => void controller.goTo(w.step)}>go to step {w.step}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
