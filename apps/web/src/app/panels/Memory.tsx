import { asciiOf, formatByte, hex32 } from "@itm/viz";
import { useEffect, useState } from "react";
import { useController } from "../context";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";
import { parseAddress } from "./address";
import { isMemoryAddress, regionName, regionOf } from "./util";

const ROWS = 16, COLS = 16;

/** A hex dump of 256 bytes at the chosen address, at the current step, with the last write highlighted. */
export function Memory() {
  const controller = useController();
  const view = useApp((s) => s.view);
  const program = useApp((s) => s.program);
  const format = useApp((s) => s.format);
  const chosen = useApp((s) => s.memoryAddress);
  const [sample, setSample] = useState<{ base: number; view: typeof view; bytes: Uint8Array } | null>(null);
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const sp = view ? view.state.regs[2]! : 0;
  const base = ((chosen ?? (sp & ~15)) >>> 0) & ~15;

  const bytes = sample && sample.base === base && sample.view === view ? sample.bytes : null;

  useEffect(() => {
    let live = true;
    void controller.readMemory(base, ROWS * COLS)?.then((b) => { if (live) setSample({ base, view, bytes: b }); }).catch(() => { if (live) setSample(null); });
    return () => { live = false; };
  }, [controller, base, view]);

  if (!view || !program) return <Panel id="memory" title="Memory"><Empty>Compile a program to explore its memory.</Empty></Panel>;

  const written = new Set<number>();
  for (const w of view.previous?.memWrites ?? []) for (let i = 0; i < w.size; i++) written.add((w.addr + i) >>> 0);
  const sw = view.previous?.syscall?.memWrite;
  if (sw) for (let i = 0; i < sw.newBytes.length; i++) written.add((sw.addr + i) >>> 0);
  const go = (addr: number) => { useApp.setState({ memoryAddress: addr >>> 0 }); setSelected(null); };
  const offset = selected === null ? -1 : selected - base;
  const word = bytes && offset >= 0 && offset + 4 <= bytes.byteLength
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true) : null;
  const regions = program.bundle.memoryLayout.regions.filter((r) => r.name !== "null-page" && r.name !== "guard");

  return (
    <Panel id="memory" title="Memory">
      <form className="row" onSubmit={(e) => { e.preventDefault(); const a = parseAddress(draft); if (a !== null) go(a); }}>
        <label htmlFor="mem-addr">Address</label>
        <input id="mem-addr" className="mono" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="0x…" size={12} />
        <button type="submit">Go</button>
        <button type="button" onClick={() => go(sp)}>sp</button>
        {regions.map((r) => <button key={r.name} type="button" onClick={() => go(r.start)}>{r.name}</button>)}
      </form>
      <p className="muted">{hex32(base)} — {regionName(regionOf(program, base))}</p>
      <table className="hexdump" aria-label={`Memory from ${hex32(base)}`}>
        <tbody>
          {Array.from({ length: ROWS }, (_, r) => {
            const rowAddr = (base + r * COLS) >>> 0;
            const row = bytes?.subarray(r * COLS, (r + 1) * COLS);
            return (
              <tr key={r}>
                <th scope="row" className="mono muted">{hex32(rowAddr).slice(2)}</th>
                {Array.from({ length: COLS }, (_, c) => {
                  const a = (rowAddr + c) >>> 0;
                  const b = row?.[c] ?? 0;
                  const cls = [written.has(a) ? "written" : "", a === (sp >>> 0) ? "sp" : "", selected !== null && a >= selected && a < selected + 4 ? "selected" : ""].join(" ");
                  return <td key={c} className={`mono ${format} ${cls}`} onClick={() => setSelected(a & ~3)}>{formatByte(b, format)}</td>;
                })}
                <td className="mono ascii muted">{row ? Array.from(row, asciiOf).join("") : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {word !== null && selected !== null && (
        <p className="row">
          <span className="mono">word at {hex32(selected)} = {hex32(word)} ({word | 0})</span>
          {isMemoryAddress(program, word) && <button type="button" onClick={() => go(word)}>Follow pointer →</button>}
        </p>
      )}
    </Panel>
  );
}
