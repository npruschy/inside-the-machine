import { hex32 } from "@itm/viz";
import type { Value, VariableView } from "@itm/debuginfo";
import { useApp, type Program } from "../store";
import { Empty, Panel } from "./Panel";
import { pointerValue } from "./address";
import { isMemoryAddress } from "./util";

function ValueView({ value, program, typeName }: { value: Value; program: Program; typeName?: string }) {
  if (value.kind === "unavailable") return <span className="muted" title={value.reason}>not available ({value.reason})</span>;
  if (value.kind === "scalar") {
    const raw = pointerValue(typeName ?? "", value);
    return (
      <span className="mono">
        {value.text}
        {value.preview && <span className="muted"> {value.preview}</span>}
        {raw !== null && isMemoryAddress(program, raw) && (
          <button type="button" className="link" onClick={() => useApp.setState({ memoryAddress: raw })} aria-label={`View ${hex32(raw)} in memory`}>→ mem</button>
        )}
      </span>
    );
  }
  return (
    <details>
      <summary className="mono">{`{ ${value.elements.length}${value.truncated ? "+" : ""} elements }`}</summary>
      <ul className="tree">
        {value.elements.map((e, i) => <li key={i}><span className="mono muted">{e.label}</span> = <ValueView value={e.value} program={program} /></li>)}
        {value.truncated && <li className="muted">… (truncated)</li>}
      </ul>
    </details>
  );
}

function Variable({ v, program, frame }: { v: VariableView; program: Program; frame: number }) {
  const sel = useApp((s) => s.selection3d);
  const selected = sel?.type === "variable" && sel.frame === frame && sel.name === v.name;
  const pick = () => {
    if (v.address === null) return;
    useApp.setState({ selection3d: { type: "variable", frame, name: v.name, address: v.address, size: v.size ?? 4 }, memoryAddress: v.address & ~15 });
  };
  return (
    <li data-var={v.name} className={selected ? "selected" : ""} aria-current={selected ? "true" : undefined} tabIndex={v.address === null ? -1 : 0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }} onClick={pick} title={v.address === null ? "This variable has no address in memory" : "See where it lives in the 3D world"}>
      <span className="mono type">{v.typeName}</span> <strong className="mono">{v.name}</strong>
      {v.isParameter && <span className="tag">parameter</span>} = <ValueView value={v.value} program={program} typeName={v.typeName} />
      {v.address !== null && <span className="mono muted addr"> @ {hex32(v.address)}</span>}
    </li>
  );
}

const MAX_FRAMES = 60;

/** The call stack (innermost first) with each activation's variables, plus the globals. */
export function Stack() {
  const view = useApp((s) => s.view);
  const program = useApp((s) => s.program);
  const mode = useApp((s) => s.mode);
  if (!view || !program) return <Panel id="stack" title="Variables"><Empty>Compile a program to see its variables.</Empty></Panel>;
  // Only the student's own functions, except at the advanced level (where the library's frames are shown too).
  const all = view.stack.map((e, index) => ({ e, index })).reverse().filter(({ e }) => mode === "advanced" || e.view !== null);
  // A runaway recursion has tens of thousands of frames: the innermost ones are listed, the rest are counted.
  const frames = all.slice(0, MAX_FRAMES);
  const hidden = all.length - frames.length;
  return (
    <Panel id="stack" title="Variables">
      {frames.length === 0 && (view.finished && view.step >= view.frontier
        ? <Empty>The program has ended, so its local variables are gone. <button type="button" className="link" onClick={() => useApp.setState({ finishCard: true })}>Show the summary</button></Empty>
        : <Empty>No function of the program has been entered yet.</Empty>)}
      <ol className="frames">
        {frames.map(({ e, index }, i) => (
          <li key={`${e.frame.callStep}-${i}`} className={i === 0 ? "frame innermost" : "frame"} data-frame={e.frame.function}>
            <div className="frame-head">
              <strong className="mono">{e.frame.function}</strong>
              {e.view?.line != null && <span className="muted"> line {e.view.line}</span>}
              {mode === "advanced" && <span className="mono muted"> sp at call {hex32(e.frame.spAtCall)}</span>}
            </div>
            {e.view === null
              ? <p className="muted">Function without debug information (C library).</p>
              : e.view.variables.length === 0
                ? <p className="muted">No local variables.</p>
                : <ul className="vars">{e.view.variables.map((v) => <Variable key={v.name + (v.address ?? "")} v={v} program={program} frame={index} />)}</ul>}
          </li>
        ))}
      </ol>
      {hidden > 0 && <p className="muted small" data-testid="frames-hidden">… and {hidden.toLocaleString("en")} more calls further down the stack. Only the innermost {MAX_FRAMES} are listed.</p>}
      {view.globals.length > 0 && (
        <>
          <h3>Global variables</h3>
          <ul className="vars">{view.globals.map((v) => <Variable key={v.name} v={v} program={program} frame={-1} />)}</ul>
        </>
      )}
    </Panel>
  );
}
