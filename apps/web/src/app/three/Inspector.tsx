// The contextual inspector of the 3D world: details of the selected element, all from the real state. Each piece
// of information says what it is: an observed fact, something derived from facts, or a heuristic suspicion.
import { datapathEvents, type DatapathEvent, type Unit } from "@itm/datapath-model";
import { ABI_NAMES, REGISTER_ROLES, UNIT_NAME, blockContaining, explainRecord, formatWord, hex32, memoryScene } from "@itm/viz";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RecordWithNotes } from "../../emulation-service";
import { useController } from "../context";
import { pointerValue } from "../panels/address";
import { Empty, Panel } from "../panels/Panel";
import { regionName, regionOf } from "../panels/util";
import { Icon } from "../Icon";
import { useApp, type Selection3D } from "../store";
import { animationLog } from "./animation-log";
import { UNIT_ROLE } from "./unit-info";

type Nature = "fact" | "derived" | "heuristic";
const NATURE: Record<Nature, { label: string; help: string }> = {
  fact: { label: "observed fact", help: "The emulator recorded it while running the program." },
  derived: { label: "derived", help: "Computed from observed facts; the emulator did not observe it directly." },
  heuristic: { label: "heuristic", help: "A suspicion found with approximate rules; it may be a false positive." },
};

/** Marks a piece of information as observed, derived or heuristic (text, not only colour). */
function Tag({ nature }: { nature: Nature }) {
  return <span className={`nature n-${nature}`} title={NATURE[nature].help}>{NATURE[nature].label}</span>;
}

function Events({ events, unit }: { events: DatapathEvent[]; unit?: Unit }) {
  const list = unit ? events.filter((e) => e.unit === unit || e.flows.some((f) => f.from === unit || f.to === unit)) : events;
  if (list.length === 0) return <p className="muted">It took no part in the last instruction.</p>;
  return <ol className="insp-events">{list.map((e, i) => <li key={i} className={e.kind === "trap" ? "bad" : ""}>{e.text}</li>)}</ol>;
}

function RegisterDetails({ reg, record }: { reg: number; record: RecordWithNotes | null }) {
  const controller = useController();
  const view = useApp((s) => s.view)!;
  const [last, setLast] = useState<RecordWithNotes | null | "none">(null);
  useEffect(() => {
    let live = true;
    setLast(null);
    void controller.lastWrite(reg)?.then((r) => { if (live) setLast(r ?? "none"); });
    return () => { live = false; };
  }, [controller, reg, view]);
  const v = view.state.regs[reg]!;
  const role = reg === 0 ? "always 0: writes are discarded" : REGISTER_ROLES[reg];
  const touched = record?.regWrites.some((w) => w.reg === reg) ? "written" : record?.regReads.some((r) => r.reg === reg) ? "read" : null;
  const ptr = view.heap.live.length ? blockContaining(view.heap.live, v) : null;
  return (
    <>
      <h3 className="mono">{ABI_NAMES[reg]} <span className="muted">(x{reg})</span></h3>
      <p className="muted">{role}</p>
      <dl className="kv">
        <dt>hex</dt><dd className="mono">{formatWord(v, "hex")} <Tag nature="fact" /></dd>
        <dt>decimal</dt><dd className="mono">{formatWord(v, "dec")}</dd>
        <dt>binary</dt><dd className="mono small">{formatWord(v, "bin")}</dd>
      </dl>
      {touched && <p>The last instruction {touched === "written" ? "wrote" : "read"} <strong className={touched === "written" ? "write" : "read"}>this register</strong>.</p>}
      <p>
        Last changed: {last === null ? "searching…" : last === "none" ? "no instruction has written it yet (initial value)." : (
          <>step {last.step}, <span className="mono">{last.instr.mnemonic}</span> at {hex32(last.pc)}{" "}
            <button type="button" className="link" onClick={() => void controller.goTo(last.step + 1)}>go</button></>
        )}
      </p>
      {ptr && <p>Its value falls inside a {ptr.block.size}-byte heap block (+{ptr.offset}). <Tag nature="derived" /></p>}
    </>
  );
}

function PageDetails({ page }: { page: number }) {
  const controller = useController();
  const view = useApp((s) => s.view)!;
  const program = useApp((s) => s.program)!;
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const addr = page << 12;
  const access = [...(view.previous?.memReads ?? []), ...(view.previous?.memWrites ?? [])].find((m) => m.addr >>> 12 === page);
  const at = (access?.addr ?? addr) & ~15;
  useEffect(() => { let live = true; void controller.readMemory(at, 32)?.then((b) => { if (live) setBytes(b); }); return () => { live = false; }; }, [controller, at, view]);
  const region = regionOf(program, addr);
  return (
    <>
      <h3>Page {hex32(addr)}–{hex32(addr + 0xfff)}</h3>
      <dl className="kv">
        <dt>region</dt><dd>{regionName(region)}</dd>
        <dt>permissions</dt><dd className="mono">{region?.permission ?? "—"}</dd>
        <dt>size</dt><dd>4096 bytes</dd>
      </dl>
      {access && <p>The last instruction accessed {hex32(access.addr)} ({access.size} bytes). <Tag nature="fact" /></p>}
      {bytes && <pre className="mono small">{hex32(at)}: {Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join(" ")}{"\n"}{hex32(at + 16)}: {Array.from(bytes.subarray(16), (b) => b.toString(16).padStart(2, "0")).join(" ")}</pre>}
      <button type="button" className="link" onClick={() => useApp.setState({ memoryAddress: at, workspace: "debugger", mode: "advanced" })}>Open in the memory panel (2D)</button>
    </>
  );
}

function VariableDetails({ sel }: { sel: Extract<Selection3D, { type: "variable" }> }) {
  const controller = useController();
  const view = useApp((s) => s.view)!;
  const program = useApp((s) => s.program)!;
  const [around, setAround] = useState<{ before: number; after: number } | null>(null);
  useEffect(() => {
    let live = true;
    setAround(null);
    void controller.accessAround(sel.address, sel.size)?.then((a) => { if (live) setAround(a); });
    return () => { live = false; };
  }, [controller, sel.address, sel.size, view]);
  const entry = sel.frame >= 0 ? view.stack[sel.frame] : undefined;
  const v = entry?.view?.variables.find((x) => x.name === sel.name);
  const ptr = v ? pointerValue(v.typeName, v.value) : null;
  const target = ptr !== null ? blockContaining(view.heap.live, ptr) : null;
  const region = regionOf(program, sel.address);
  return (
    <>
      <h3 className="mono">{v?.typeName} {sel.name}</h3>
      <dl className="kv">
        <dt>value</dt><dd className="mono">{v ? (v.value.kind === "scalar" ? v.value.text : v.value.kind === "unavailable" ? `not available (${v.value.reason})` : "{…}") : "—"} <Tag nature="fact" /></dd>
        <dt>address</dt><dd className="mono">{hex32(sel.address)} ({sel.size} B) <Tag nature="derived" /></dd>
        <dt>region</dt><dd>{regionName(region)}</dd>
      </dl>
      <p className="muted small">The address is computed from the debug information (DWARF) and the function's frame.</p>
      {ptr !== null && (
        <p>Points to {hex32(ptr)}: {target ? <>inside a {target.block.size}-byte heap block (+{target.offset}). <Tag nature="derived" /></> : "no live heap block contains that address."}</p>
      )}
      <h4>Accesses to this variable</h4>
      {around === null ? <p className="muted">searching…</p> : (
        <ul className="vars">
          <li>Previous: {around.before >= 0 ? <>step {around.before} <button type="button" className="link" onClick={() => void controller.goTo(around.before + 1)}>go</button></> : "none yet"}</li>
          <li>Next: {around.after >= 0 ? <>step {around.after} <button type="button" className="link" onClick={() => void controller.goTo(around.after)}>go</button></> : "none in the recording"}</li>
        </ul>
      )}
    </>
  );
}

function Compare() {
  const controller = useController();
  const mark = useApp((s) => s.mark);
  const diff = useApp((s) => s.diff);
  const view = useApp((s) => s.view);
  if (!view) return null;
  return (
    <details className="compare" open={mark !== null}>
      <summary>Compare two states</summary>
      {mark === null ? (
        <p className="muted">Use "Mark this step" in the player's More menu to pin this step; then move forward or back and you will see here what changed between the mark and the current step.</p>
      ) : !diff ? <p className="muted">Computing differences with step {mark}…</p> : (
        <>
          <p>Step <strong>{diff.a}</strong> ↔ step <strong>{diff.b}</strong> ({Math.abs(diff.b - diff.a)} instructions). <Tag nature="fact" />
            {" "}<button type="button" className="link" onClick={() => void controller.goTo(diff.a)}>go to the mark</button></p>
          <h4>Registers that differ ({diff.regs.length})</h4>
          {diff.regs.length === 0 ? <p className="muted">None.</p> : (
            <table className="diff-table"><tbody>{diff.regs.slice(0, 40).map((r) => (
              <tr key={r.reg}><th scope="row" className="mono">{ABI_NAMES[r.reg]}</th><td className="mono">{formatWord(r.a, "hex")}</td><td aria-hidden="true">→</td><td className="mono write">{formatWord(r.b, "hex")}</td></tr>
            ))}</tbody></table>
          )}
          <h4>Memory that differs ({diff.memory.length} ranges)</h4>
          {diff.memory.length === 0 ? <p className="muted">No bytes.</p> : (
            <ul className="vars mono small">{diff.memory.slice(0, 20).map((m) => (
              <li key={m.addr}><button type="button" className="link" onClick={() => useApp.setState({ memoryAddress: m.addr & ~15, selection3d: { type: "page", page: m.addr >>> 12 } })}>{hex32(m.addr)}</button>
                {" "}{m.a.slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join(" ")} → {m.b.slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join(" ")}{m.length > 8 ? " …" : ""}</li>
            ))}</ul>
          )}
          {diff.truncated && <p className="warn-note">Only part of the writes were examined: the memory list may be incomplete.</p>}
          {(diff.heapAllocated.length > 0 || diff.heapFreed.length > 0) && (
            <p>Heap: {diff.heapAllocated.length} blocks allocated and {diff.heapFreed.length} freed between the two steps.</p>
          )}
        </>
      )}
    </details>
  );
}

function Details({ sel, record, events }: { sel: Selection3D; record: RecordWithNotes | null; events: DatapathEvent[] }) {
  const controller = useController();
  const view = useApp((s) => s.view)!;
  const program = useApp((s) => s.program)!;
  switch (sel.type) {
    case "unit": {
      const u = sel.unit as Unit;
      return <><h3>{UNIT_NAME[u]}</h3><p className="muted">{UNIT_ROLE[u]}</p><h4>In the last instruction</h4><Events events={events} unit={u} /></>;
    }
    case "register": return <RegisterDetails reg={sel.reg} record={record} />;
    case "page": return <PageDetails page={sel.page} />;
    case "variable": return <VariableDetails sel={sel} />;
    case "forbidden": {
      const scene = memoryScene(program.bundle.memoryLayout.regions, view.state.brk, view.state.regs[2]!);
      const z = scene.forbidden.find((x) => x.name === sel.name);
      return (
        <>
          <h3 className="bad">⚠ {sel.name === "null-page" ? "Null page" : "Guard zone"}</h3>
          {z && <p className="mono">{hex32(z.start)}–{hex32(z.end - 1)}</p>}
          <p>{sel.name === "null-page"
            ? "It is never mapped: using a NULL pointer (or a small offset from it) to read or write causes an error and stops the program."
            : "It separates the heap from the stack and is not mapped: if the stack or the heap grows into it, the program stops with an error instead of corrupting data."} <Tag nature="fact" /></p>
        </>
      );
    }
    case "frame": {
      const e = view.stack[sel.index];
      if (!e) return <Empty>That frame no longer exists at this step.</Empty>;
      return (
        <>
          <h3 className="mono stack">{e.frame.function}</h3>
          <p className="muted">Stack frame of a call. It is detected from the call instruction and validated with the debug information. <Tag nature="derived" /></p>
          <dl className="kv"><dt>sp at call</dt><dd className="mono">{hex32(e.frame.spAtCall)}</dd><dt>returns to</dt><dd className="mono">{hex32(e.frame.returnAddress)}</dd></dl>
          {e.view === null ? <p className="muted">Function without debug information (C library): its variables cannot be shown.</p>
            : <ul className="vars">{e.view.variables.map((v) => (
              <li key={v.name}><button type="button" className="link mono" disabled={v.address === null}
                onClick={() => v.address !== null && useApp.setState({ selection3d: { type: "variable", frame: sel.index, name: v.name, address: v.address, size: v.size ?? 4 } })}>{v.typeName} {v.name}</button>
              {" = "}<span className="mono">{v.value.kind === "scalar" ? v.value.text : v.value.kind === "unavailable" ? `not available (${v.value.reason})` : "{…}"}</span></li>
            ))}</ul>}
        </>
      );
    }
    case "heap": {
      const b = [...view.heap.live, ...view.heap.freed].find((x) => x.id === sel.id);
      if (!b) return <Empty>That block does not exist at this step.</Empty>;
      return (
        <>
          <h3>Heap block</h3>
          <dl className="kv">
            <dt>address</dt><dd className="mono">{hex32(b.address)}</dd><dt>size</dt><dd>{b.size} bytes</dd>
            <dt>created by</dt><dd className="mono">{b.allocFn}</dd>
            <dt>state</dt><dd>{b.freeStep === null || b.freeStep > view.step ? "allocated" : `freed by ${b.freeFn} at step ${b.freeStep}`}</dd>
          </dl>
          <p className="muted small">Detected from the calls to malloc, calloc, realloc and free. <Tag nature="derived" /></p>
          <button type="button" className="link" onClick={() => void controller.goTo(b.allocStep)}>go to the step that created it ({b.allocStep})</button>
        </>
      );
    }
  }
}

function Warnings() {
  const view = useApp((s) => s.view);
  const controller = useController();
  if (!view || view.warnings.length === 0) return null;
  return (
    <div className="insp-warnings">
      <h4>Memory warnings <Tag nature="heuristic" /></h4>
      <ul className="warnings">{view.warnings.slice(0, 5).map((w, i) => (
        <li key={i}><strong><span aria-hidden="true">⚠ </span>warning: {w.message}</strong><div className="muted small">{w.evidence}</div>
          <button type="button" className="link" onClick={() => void controller.goTo(w.step)}>go to step {w.step}</button></li>
      ))}</ul>
    </div>
  );
}

export function Inspector({ children, onClose }: { children?: ReactNode; onClose?: () => void }) {
  const view = useApp((s) => s.view);
  const sel = useApp((s) => s.selection3d);
  const mode = useApp((s) => s.mode);
  const program = useApp((s) => s.program);
  const record = view?.previous ?? null;
  const events = useMemo(() => (record ? datapathEvents(record) : []), [record]);
  const options: [string, string][] = [
    ...(Object.keys(UNIT_NAME) as Unit[]).map((u): [string, string] => [`unit:${u}`, `Unit: ${UNIT_NAME[u]}`]),
    ...ABI_NAMES.map((n, i): [string, string] => [`register:${i}`, `Register ${n} (x${i})`]),
    ...(view?.stack ?? []).map((e, i): [string, string] => [`frame:${i}`, `Frame: ${e.frame.function}`]).slice(-200),
    ...(view?.heap.live ?? []).map((b): [string, string] => [`heap:${b.id}`, `Heap block ${hex32(b.address)}`]),
    ["forbidden:null-page", "No-access zone: null page"], ["forbidden:guard", "No-access zone: guard"],
  ];
  const keyOf = (x: Selection3D): string => {
    switch (x.type) {
      case "unit": return `unit:${x.unit}`;
      case "register": return `register:${x.reg}`;
      case "frame": return `frame:${x.index}`;
      case "heap": return `heap:${x.id}`;
      case "page": return `page:${x.page}`;
      case "variable": return `variable:${x.frame}:${x.name}`;
      case "forbidden": return `forbidden:${x.name}`;
    }
  };
  const value = sel ? keyOf(sel) : "";
  const choose = (v: string) => {
    if (!v) { useApp.setState({ selection3d: null }); return; }
    const [type, raw] = v.split(":") as [Selection3D["type"], string];
    const n = Number(raw);
    useApp.setState({
      selection3d: type === "unit" ? { type, unit: raw } : type === "register" ? { type, reg: n } : type === "frame" ? { type, index: n } : type === "heap" ? { type, id: n } : { type: "forbidden", name: raw },
    });
  };
  const explanation = record ? explainRecord(record, mode) : null;
  return (
    <Panel id="inspector" title="Detail" className="floating" actions={onClose && (
      <button type="button" className="btn icon-btn" onClick={onClose} aria-label="Close the detail" data-testid="detail-close"><Icon name="x" size={15} /></button>
    )}>
      <label className="row small">Element
        <select value={value} onChange={(e) => choose(e.target.value)} aria-label="Inspected element">
          <option value="">(the last instruction)</option>
          {sel && !options.some(([v]) => v === value) && <option value={value}>{sel.type === "page" ? `Page ${hex32(sel.page << 12)}` : sel.type === "variable" ? `Variable ${sel.name}` : value}</option>}
          {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      {!view || !program ? <Empty>Compile a program to inspect it.</Empty>
        : sel ? <Details sel={sel} record={record} events={events} />
          : record ? (
            <>
              <h3 className="mono">{hex32(record.pc)} {record.instr.mnemonic}</h3>
              <p className="explain" data-testid="explanation">{explanation!.summary} <Tag nature="fact" /></p>
              <details className="steps" open={mode === "advanced"}>
                <summary>Step by step through the CPU ({events.length})</summary>
                <Events events={events} />
              </details>
            </>
          ) : <Empty>No instruction has run yet: press Forward.</Empty>}
      <Warnings />
      <Compare />
      {children}
      {mode === "advanced" && (
        <details className="small">
          <summary>Animation log (debugging)</summary>
          <ol className="mono anim-log">{animationLog.slice(-30).map((a, i) => <li key={i}>step {a.step} · event {a.eventIndex} ({a.kind}) → {a.unit} @ {Math.round(a.startMs)} ms</li>)}</ol>
        </details>
      )}
    </Panel>
  );
}

