import { ABI_NAMES, REGISTER_ROLES, formatWord, hex32 } from "@itm/viz";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";
import { isMemoryAddress } from "./util";

function BaseSelect() {
  const format = useApp((s) => s.format);
  return (
    <label className="small base-select">
      <span className="sr-only">Number base</span>
      <select aria-label="Number base" value={format} onChange={(e) => useApp.setState({ format: e.target.value as typeof format })}>
        <option value="hex">hexadecimal</option><option value="dec">decimal</option><option value="bin">binary</option>
      </select>
    </label>
  );
}

export function Registers() {
  const view = useApp((s) => s.view);
  const format = useApp((s) => s.format);
  const program = useApp((s) => s.program);
  const sel = useApp((s) => s.selection3d);
  if (!view) return <Panel id="registers" title="Registers" actions={<BaseSelect />}><Empty>Compile a program to see the registers.</Empty></Panel>;
  const written = new Map((view.previous?.regWrites ?? []).map((w) => [w.reg, w.old]));
  const read = new Set((view.previous?.regReads ?? []).map((r) => r.reg));
  const regs = view.state.regs;
  return (
    <Panel id="registers" title="Registers" actions={<BaseSelect />}>
      <table className="regs">
        <caption className="sr-only">CPU registers before step {view.step} runs</caption>
        <tbody>
          <tr className={view.previous ? "changed" : ""}>
            <th scope="row" title="program counter: address of the next instruction">pc</th>
            <td className="mono">{hex32(view.state.pc)}</td>
            <td />
          </tr>
          {Array.from(regs, (v, i) => {
            const cls = (written.has(i) ? "changed" : read.has(i) ? "read" : "") + (sel?.type === "register" && sel.reg === i ? " selected" : "");
            const old = written.get(i);
            return (
              <tr key={i} className={cls} data-reg={ABI_NAMES[i]} aria-selected={sel?.type === "register" && sel.reg === i} tabIndex={0}
                onClick={() => useApp.setState({ selection3d: { type: "register", reg: i } })}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); useApp.setState({ selection3d: { type: "register", reg: i } }); } }}>
                <th scope="row" title={`x${i}: ${REGISTER_ROLES[i]}`}>
                  <span className="mark" aria-label={cls.startsWith("changed") ? "written" : cls.startsWith("read") ? "read" : undefined}>{cls.startsWith("changed") ? "✎" : cls.startsWith("read") ? "◂" : ""}</span>
                  {ABI_NAMES[i]} <small>x{i}</small>
                </th>
                <td className="mono" title={old !== undefined ? `before: ${formatWord(old, format)}` : undefined}>{formatWord(v, format)}</td>
                <td>
                  {program && i !== 0 && isMemoryAddress(program, v) && (
                    <button type="button" className="link" onClick={() => useApp.setState({ memoryAddress: v & ~15 })} aria-label={`View ${ABI_NAMES[i]} in memory`}>→ mem</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
