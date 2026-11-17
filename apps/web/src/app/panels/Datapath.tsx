import { datapathEvents, num, type ControlSignals, type DatapathEvent, type Stage, type Unit } from "@itm/datapath-model";
import { hex32 } from "@itm/viz";
import { useMemo } from "react";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";

const W = 84, H = 40;
/** Top-left corner of each unit in the schematic. */
const POS: Record<Unit, [number, number]> = {
  pc: [10, 130], pcAdder: [170, 20], imem: [170, 130], control: [340, 20], regfile: [340, 130], immGen: [340, 240],
  branchAdder: [520, 20], alu: [520, 130], system: [520, 240], branchUnit: [690, 20], dmem: [690, 130], wbMux: [860, 130], pcMux: [10, 240],
};
const NAME: Record<Unit, string> = {
  pc: "PC", pcAdder: "PC + 4", imem: "Instr. mem.", control: "Control", regfile: "Registers", immGen: "Imm. gen.",
  branchAdder: "Branch adder", alu: "ALU", system: "System", branchUnit: "Branch?", dmem: "Data mem.", wbMux: "Write-back mux", pcMux: "PC mux",
};
const STAGES: [Stage, string][] = [["fetch", "Fetch"], ["decode", "Decode"], ["execute", "Execute"], ["memory", "Memory"], ["writeback", "Write back"]];
const center = (u: Unit) => [POS[u][0] + W / 2, POS[u][1] + H / 2] as const;

/** Where the segment from the centre of `u` towards (tx, ty) leaves its box. */
function edge(u: Unit, tx: number, ty: number): [number, number] {
  const [cx, cy] = center(u), dx = tx - cx, dy = ty - cy;
  const t = Math.min(dx ? (W / 2) / Math.abs(dx) : Infinity, dy ? (H / 2) / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

const SIGNALS: [keyof ControlSignals, string][] = [
  ["regWrite", "RegWrite"], ["aluSrcA", "ALUSrcA"], ["aluSrcB", "ALUSrcB"], ["aluOp", "ALUOp"], ["memRead", "MemRead"],
  ["memWrite", "MemWrite"], ["memToReg", "MemToReg"], ["branch", "Branch"], ["jump", "Jump"], ["immType", "ImmSel"],
];

function Schematic({ events }: { events: DatapathEvent[] }) {
  const active = new Set(events.map((e) => e.unit));
  const flows = events.flatMap((e) => e.flows);
  for (const f of flows) { active.add(f.from); active.add(f.to); }
  return (
    <div className="datapath-scroll" tabIndex={0} role="region" aria-label="Datapath diagram (scrollable)">
    <svg className="datapath-svg" viewBox="0 0 950 290" role="img" aria-label="Datapath diagram with the units this instruction uses">
      <defs>
        <marker id="dp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="dp-arrowhead" /></marker>
      </defs>
      {flows.map((f, i) => {
        const [cx1, cy1] = center(f.from), [cx2, cy2] = center(f.to);
        const [x1, y1] = edge(f.from, cx2, cy2), [x2, y2] = edge(f.to, cx1, cy1);
        return (
          <g key={i} className="dp-flow">
            <line x1={x1} y1={y1} x2={x2} y2={y2} markerEnd="url(#dp-arrow)" />
            <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 5} className="dp-value">{f.label}: {num(f.value)}</text>
          </g>
        );
      })}
      {(Object.keys(POS) as Unit[]).map((u) => (
        <g key={u} className={`dp-unit${active.has(u) ? " on" : ""}`} data-unit={u}>
          <rect x={POS[u][0]} y={POS[u][1]} width={W} height={H} rx={6} />
          <text x={POS[u][0] + W / 2} y={POS[u][1] + H / 2 + 4} textAnchor="middle">{NAME[u]}</text>
        </g>
      ))}
    </svg>
    </div>
  );
}

/** The instruction that just executed, through the didactic single-cycle datapath. */
export function Datapath() {
  const view = useApp((s) => s.view);
  const rec = view?.previous ?? null;
  const events = useMemo(() => (rec ? datapathEvents(rec) : []), [rec]);
  const title = "Datapath (teaching model)";
  if (!rec) return <Panel id="datapath" title={title}><Empty>Step one instruction to watch it go through the datapath.</Empty></Panel>;
  const decode = events.find((e) => e.kind === "decode");
  const control = decode?.kind === "decode" ? decode.control : null;
  return (
    <Panel id="datapath" title={title}>
      <p className="muted small" data-testid="datapath-disclaimer">
        A teaching model of a simple processor (one instruction per cycle, Patterson and Hennessy style), not the microarchitecture of a real chip.
        It shows the instruction that just executed: <span className="mono">{hex32(rec.pc)} {rec.instr.mnemonic}</span>.
      </p>
      <Schematic events={events} />
      {control && (
        <dl className="signals" aria-label="Control signals">
          {SIGNALS.map(([k, label]) => {
            const v = control[k];
            return (
              <div key={k} className={v === true ? "on" : ""} data-signal={k}>
                <dt>{label}</dt><dd className="mono">{v === null ? "—" : v === true ? "1" : v === false ? "0" : String(v)}</dd>
              </div>
            );
          })}
        </dl>
      )}
      <ol className="dp-stages">
        {STAGES.map(([stage, label]) => {
          const evs = events.filter((e) => e.stage === stage);
          return (
            <li key={stage} className={evs.length ? "" : "idle"}>
              <strong>{label}</strong>
              {evs.length === 0 ? <span className="muted"> — no activity</span>
                : <ul>{evs.map((e, i) => <li key={i} data-event={e.kind} className={e.kind === "trap" ? "bad" : ""}>{e.text}</li>)}</ul>}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
