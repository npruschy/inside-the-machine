import { datapathEvents, num, type ControlSignals, type DatapathEvent, type Stage, type Unit } from "@itm/datapath-model";
import { hex32 } from "@itm/viz";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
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

interface Layout { pos: Record<Unit, [number, number]>; width: number; height: number }
/** Data flowing from left to right. */
const WIDE: Layout = { pos: POS, width: 950, height: 290 };
/**
 * The same schematic turned for a narrow panel (a phone): the data flows from top to bottom, so it fits the width
 * and reads without scrolling sideways. The columns of the wide drawing become rows, and its rows columns.
 */
const ROW = 92, COL = 112, TOP = 30; // room above the first row for the value of the wire from the PC mux to the PC
const xs = [...new Set(Object.values(POS).map(([x]) => x))].sort((a, b) => a - b);
const ys = [...new Set(Object.values(POS).map(([, y]) => y))].sort((a, b) => a - b);
const TALL: Layout = {
  pos: Object.fromEntries((Object.entries(POS) as [Unit, [number, number]][]).map(([u, [x, y]]) => [u, [10 + ys.indexOf(y) * COL, TOP + xs.indexOf(x) * ROW]])) as Record<Unit, [number, number]>,
  width: 20 + (ys.length - 1) * COL + W,
  height: TOP + 10 + (xs.length - 1) * ROW + H,
};
/** Panels narrower than this get the tall drawing. */
const TALL_BELOW = 560;

const center = (l: Layout, u: Unit) => [l.pos[u][0] + W / 2, l.pos[u][1] + H / 2] as const;

/** Where the segment from the centre of `u` towards (tx, ty) leaves its box. */
function edge(l: Layout, u: Unit, tx: number, ty: number): [number, number] {
  const [cx, cy] = center(l, u), dx = tx - cx, dy = ty - cy;
  const t = Math.min(dx ? (W / 2) / Math.abs(dx) : Infinity, dy ? (H / 2) / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** Size of a value written on a wire (11 px monospaced text): width per character and height. */
const CHAR_W = 6.7, TEXT_H = 14;
interface Box { x: number; y: number; w: number; h: number }
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Where to write the value each wire carries (the middle of the text's baseline): on the wire, or just beside it,
 * at the first spot that neither hides under a unit nor covers another value; if there is none, where it covers the
 * least. Two values on the same wire, such as both source registers going to the ALU, would otherwise be written on
 * top of each other, and a short wire between two units has no room for its value on the wire itself.
 */
function placeValues(l: Layout, wires: { x1: number; y1: number; x2: number; y2: number; text: string }[]): [number, number][] {
  const taken: Box[] = Object.values(l.pos).map(([x, y]) => ({ x, y, w: W, h: H }));
  return wires.map(({ x1, y1, x2, y2, text }) => {
    const w = text.length * CHAR_W + 4;
    const spot = (t: number, dx: number, dy: number) => {
      const x = x1 + (x2 - x1) * t + dx, y = y1 + (y2 - y1) * t + dy;
      return { x, y, box: { x: x - w / 2, y: y - TEXT_H + 3, w, h: TEXT_H } }; // the text rises 11 px above its baseline
    };
    let best = spot(0.5, 0, -5), least = Infinity;
    search: for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      for (const [dx, dy] of [[0, -5], [0, 13], [w / 2 + 6, 4], [-w / 2 - 6, 4], [0, -18], [0, 26], [0, -31], [0, 39], [w / 2, -31], [-w / 2, -31], [w / 2, 39], [-w / 2, 39]] as const) {
        const s = spot(t, dx, dy);
        if (s.box.x < 0 || s.box.y < 0 || s.box.x + w > l.width || s.box.y + TEXT_H > l.height) continue;
        const covered = taken.reduce((sum, b) => sum + overlap(b, s.box), 0);
        if (covered < least) { best = s; least = covered; }
        if (covered === 0) break search;
      }
    }
    taken.push(best.box);
    return [best.x, best.y];
  });
}

/** Whether the element is narrower than `px` (0 while it is not laid out). */
function useNarrowerThan(ref: React.RefObject<HTMLElement | null>, px: number): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setNarrow(el.clientWidth > 0 && el.clientWidth < px);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, px]);
  return narrow;
}

const SIGNALS: [keyof ControlSignals, string][] = [
  ["regWrite", "RegWrite"], ["aluSrcA", "ALUSrcA"], ["aluSrcB", "ALUSrcB"], ["aluOp", "ALUOp"], ["memRead", "MemRead"],
  ["memWrite", "MemWrite"], ["memToReg", "MemToReg"], ["branch", "Branch"], ["jump", "Jump"], ["immType", "ImmSel"],
];

function Schematic({ events }: { events: DatapathEvent[] }) {
  const active = new Set(events.map((e) => e.unit));
  const flows = events.flatMap((e) => e.flows);
  for (const f of flows) { active.add(f.from); active.add(f.to); }
  const box = useRef<HTMLDivElement>(null);
  const tall = useNarrowerThan(box, TALL_BELOW);
  const l = tall ? TALL : WIDE;
  const wires = flows.map((f) => {
    const [cx1, cy1] = center(l, f.from), [cx2, cy2] = center(l, f.to);
    const [x1, y1] = edge(l, f.from, cx2, cy2), [x2, y2] = edge(l, f.to, cx1, cy1);
    return { x1, y1, x2, y2, text: `${f.label}: ${num(f.value)}` };
  });
  const values = placeValues(l, wires);
  return (
    <div className={`datapath-scroll${tall ? " tall" : ""}`} ref={box} role="region" {...(tall ? { "aria-label": "Datapath diagram" } : { tabIndex: 0, "aria-label": "Datapath diagram (scrollable)" })}>
    <svg className="datapath-svg" viewBox={`0 0 ${l.width} ${l.height}`} data-layout={tall ? "tall" : "wide"} role="img" aria-label="Datapath diagram with the units this instruction uses">
      <defs>
        <marker id="dp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="dp-arrowhead" /></marker>
      </defs>
      {wires.map((w, i) => (
        <g key={i} className="dp-flow">
          <line x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} markerEnd="url(#dp-arrow)" />
          <text x={values[i]![0]} y={values[i]![1]} className="dp-value">{w.text}</text>
        </g>
      ))}
      {(Object.keys(l.pos) as Unit[]).map((u) => (
        <g key={u} className={`dp-unit${active.has(u) ? " on" : ""}`} data-unit={u}>
          <rect x={l.pos[u][0]} y={l.pos[u][1]} width={W} height={H} rx={6} />
          <text x={l.pos[u][0] + W / 2} y={l.pos[u][1] + H / 2 + 4} textAnchor="middle">{NAME[u]}</text>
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
