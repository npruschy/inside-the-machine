import { hex32 } from "@itm/viz";
import { useEffect, useRef } from "react";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";
import { markerPc } from "../marker";
import { functionAt, revealInContainer } from "./util";

/**
 * The disassembly of one function: the one the user is looking at (selected C line or instruction), else the
 * one executing. Rows of the selected C line are linked to the editor, and the next instruction is marked.
 */
export function Assembly() {
  const program = useApp((s) => s.program);
  const view = useApp((s) => s.view);
  const selectedLine = useApp((s) => s.selectedLine);
  const selectedAddress = useApp((s) => s.selectedAddress);
  const current = useRef<HTMLTableRowElement>(null);
  const walk = useApp((s) => s.walk);
  const mode = useApp((s) => s.mode);
  const marker = markerPc({ view, walk, mode });
  const running = marker?.running ?? false;
  const pc = marker?.pc ?? null;

  useEffect(() => { revealInContainer(current.current, current.current?.closest(".panel-body") ?? null); }, [pc]);

  if (!program || !view) return <Panel id="assembly" title="Assembly"><Empty>Compile a program to see its instructions.</Empty></Panel>;
  if (program.disassembly.length === 0) return <Panel id="assembly" title="Assembly"><Empty>Disassembly is not available for this program.</Empty></Panel>;

  const lineOfSelection = selectedAddress !== null ? program.lines?.at(selectedAddress) ?? 0 : selectedLine ?? 0;
  const linked = new Set(lineOfSelection ? program.lineAddresses.get(lineOfSelection) ?? [] : []);
  const focusPc = selectedAddress ?? (linked.size > 0 ? [...linked][0]! : pc!);
  const fn = functionAt(program, focusPc) ?? functionAt(program, pc!);
  const from = fn ? program.byAddress.get(fn.start) ?? 0 : Math.max(0, (program.byAddress.get(pc!) ?? 0) - 20);
  const rows = [];
  for (let i = from; i < program.disassembly.length; i++) {
    const d = program.disassembly[i]!;
    if (fn ? d.address >= fn.end : i >= from + 40) break;
    rows.push(d);
  }

  return (
    <Panel id="assembly" title={`Assembly${fn ? ` — ${fn.name}` : ""}`} actions={<span className="pc-chip mono" data-testid="pc-chip" title="Program counter: the address of the instruction the CPU is on">PC {hex32(pc!)}</span>}>
      <table className="asm">
        <caption className="sr-only">Instructions of {fn?.name ?? "this area"}; the marked one runs next</caption>
        <thead><tr><th>address</th><th>code</th><th>instruction</th><th>C line</th></tr></thead>
        <tbody>
          {rows.map((d) => {
            const isPc = d.address === pc;
            const line = program.lines?.at(d.address) || null;
            const cls = [isPc ? "current" : "", isPc && running ? "running" : "", linked.has(d.address) ? "linked" : "", d.address === selectedAddress ? "selected" : ""].join(" ");
            return (
              <tr key={d.address} ref={isPc ? current : undefined} className={cls} data-addr={d.address}
                aria-current={isPc ? "step" : undefined} tabIndex={0}
                onClick={() => useApp.setState({ selectedAddress: d.address, selectedLine: line })}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); useApp.setState({ selectedAddress: d.address, selectedLine: line }); } }}>
                <td className="mono muted">{isPc ? (running ? "⚙ " : "▶ ") : ""}{hex32(d.address).slice(2)}</td>
                <td className="mono muted">{(d.word >>> 0).toString(16).padStart(8, "0")}</td>
                <td className="mono">{d.text}</td>
                <td className="mono muted">{line ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
