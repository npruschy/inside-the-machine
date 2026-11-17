import type { MemoryRegion } from "@itm/trace";
import { elfLayout, hex32, segmentOf, type ElfLayout, type ElfSection } from "@itm/viz";
import { useMemo, useState } from "react";
import { useApp } from "../store";
import { Empty } from "../panels/Panel";
import { regionName } from "../panels/util";

const ROW = 30, GAP = 6, LEFT_W = 250, RIGHT_X = 430, RIGHT_W = 270, TOP = 34;
const hex = (n: number) => `0x${n.toString(16)}`;
const perms = (s: { write: boolean; exec: boolean }) => `R${s.write ? "W" : "-"}${s.exec ? "X" : "-"}`;

const NON_LOADED: Record<string, string> = {
  ".symtab": "symbol table", ".strtab": "symbol names", ".shstrtab": "section names",
  ".riscv.attributes": "RISC-V attributes (extensions used)", ".comment": "compiler comment",
};
const describeNonLoaded = (name: string) => NON_LOADED[name] ?? (name.startsWith(".debug_") ? "debug information (DWARF)" : "metadata");

/** What the loader does with one section, in one sentence. */
function stepText(layout: ElfLayout, s: ElfSection): string {
  const seg = segmentOf(layout, s);
  const p = seg ? `${seg.r ? "R" : "-"}${seg.w ? "W" : "-"}${seg.x ? "X" : "-"}` : perms(s);
  if (s.nobits) {
    return `${s.name}: ${s.size} bytes are reserved from ${hex32(s.addr)} and filled with zeros (permissions ${p}). ` +
      `It takes no space in the file: its global variables start at 0.`;
  }
  return `${s.name}: ${s.size} bytes are copied from byte ${hex(s.offset)} of the file to address ${hex32(s.addr)} (permissions ${p}).`;
}

/** The ELF file next to the memory map, with the loader's work shown section by section. */
export function LoadStage() {
  const build = useApp((s) => s.build);
  const [step, setStep] = useState(-1);
  const layout = useMemo(() => (build?.ok ? elfLayout(build.bundle.elf) : null), [build]);
  if (!build?.ok || !layout) return <Empty>Compile a program to see how it is loaded into memory.</Empty>;

  const regions: MemoryRegion[] = build.bundle.memoryLayout.regions;
  const fileRows = [...layout.sections.filter((s) => s.size > 0 || s.nobits)].sort((a, b) => a.offset - b.offset || a.addr - b.addr);
  const loaded = layout.sections.filter((s) => s.alloc && s.size > 0).sort((a, b) => a.addr - b.addr);
  const regionOf = (s: ElfSection) => regions.findIndex((r) => s.addr >= r.start && s.addr < Math.max(r.end, r.start + 1));
  const active = step >= 0 && step < loaded.length ? loaded[step]! : null;
  const done = step >= loaded.length;
  const height = TOP + Math.max(fileRows.length + 1, regions.length) * (ROW + GAP) + 10;
  const leftY = (i: number) => TOP + (i + 1) * (ROW + GAP);
  const rightY = (i: number) => TOP + i * (ROW + GAP);
  const isLoadedYet = (s: ElfSection) => done || (step >= 0 && loaded.indexOf(s) <= step);

  return (
    <div className="load">
      <div className="row">
        <button type="button" className="primary" onClick={() => setStep((k) => (k >= loaded.length ? -1 : k + 1))} data-testid="load-step">
          {step < 0 ? "Load step by step" : done ? "Start over" : "Next section"}
        </button>
        <button type="button" onClick={() => setStep(loaded.length)} disabled={done}>Load everything</button>
        <span className="muted small">{layout.fileSize}-byte file · {layout.segments.length} loadable segments · entry at {hex32(layout.entry)}</span>
      </div>
      <p className="load-explain" aria-live="polite" data-testid="load-text">
        {step < 0 && "The executable file (ELF) does not run as it is: the loader reads its segment table and puts each part in its place in memory."}
        {active && stepText(layout, active)}
        {done && `Done: pc = ${hex32(layout.entry)} (the entry point, _start) and sp points to the end of the stack. ` +
          "The heap starts empty right after the data and grows with malloc; the stack grows downwards. Debug sections are not loaded."}
      </p>
      <svg className="load-svg" viewBox={`0 0 ${RIGHT_X + RIGHT_W} ${height}`} role="img"
        aria-label="Sections of the ELF file and their position in the memory map">
        <text x={0} y={18} className="col-title">ELF file (by position in the file)</text>
        <text x={RIGHT_X} y={18} className="col-title">Memory (by address)</text>
        <g>
          <rect x={0} y={TOP} width={LEFT_W} height={ROW} rx={4} className="sec header" />
          <text x={8} y={TOP + 19} className="sec-label">ELF header + segment table</text>
        </g>
        {fileRows.map((s, i) => {
          const y = leftY(i);
          const cls = s.alloc ? (s.exec ? "code" : s.write ? "data" : "rodata") : "meta";
          return (
            <g key={s.name + s.offset} className={active === s ? "active" : ""} data-section={s.name}>
              <rect x={0} y={y} width={LEFT_W} height={ROW} rx={4} className={`sec ${cls}${s.nobits ? " nobits" : ""}`} />
              <text x={8} y={y + 13} className="sec-label mono">{s.name}</text>
              <text x={8} y={y + 25} className="sec-sub">{s.alloc ? `${s.nobits ? "0 bytes in the file" : `${s.size} B @ ${hex(s.offset)}`} · ${perms(s)}` : describeNonLoaded(s.name)}</text>
            </g>
          );
        })}
        {regions.map((r, i) => {
          const y = rightY(i);
          const filled = loaded.some((s) => regionOf(s) === i && isLoadedYet(s));
          return (
            <g key={r.name} data-region={r.name}>
              <rect x={RIGHT_X} y={y} width={RIGHT_W} height={ROW} rx={4} className={`region r-${r.name}${filled ? " filled" : ""}`} />
              <text x={RIGHT_X + 8} y={y + 13} className="sec-label">{regionName(r)}</text>
              <text x={RIGHT_X + 8} y={y + 25} className="sec-sub mono">{hex32(r.start)}–{hex32(r.end)} · {r.permission}</text>
            </g>
          );
        })}
        {loaded.map((s) => {
          const from = fileRows.indexOf(s), to = regionOf(s);
          if (from < 0 || to < 0 || !isLoadedYet(s) && active !== s) return null;
          const y1 = leftY(from) + ROW / 2, y2 = rightY(to) + ROW / 2;
          return <path key={s.name} d={`M ${LEFT_W} ${y1} C ${LEFT_W + 90} ${y1}, ${RIGHT_X - 90} ${y2}, ${RIGHT_X} ${y2}`} className={`link${active === s ? " active" : ""}${s.nobits ? " nobits" : ""}`} />;
        })}
      </svg>
      <table className="blocks">
        <caption className="sr-only">ELF sections</caption>
        <thead><tr><th>section</th><th>offset</th><th>bytes</th><th>address</th><th>permissions</th><th>on load</th></tr></thead>
        <tbody>
          {fileRows.map((s) => (
            <tr key={s.name + s.offset} className={active === s ? "hit" : ""}>
              <td className="mono">{s.name}</td><td className="mono">{hex(s.offset)}</td><td className="mono">{s.size}</td>
              <td className="mono">{s.alloc ? hex32(s.addr) : "—"}</td><td className="mono">{s.alloc ? perms(s) : "—"}</td>
              <td>{!s.alloc ? "not loaded" : s.nobits ? "filled with zeros" : "copied"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
