import { rangeOfLoc } from "@itm/viz";
import { useRef, useState } from "react";
import { useController } from "../context";
import { useApp } from "../store";
import { Empty } from "../panels/Panel";
import { matchNote, useRevealFirst } from "./labels";

/** Lines that are bookkeeping for tools rather than the program itself. */
function isNoise(which: "ir" | "asm", line: string, inDebug: boolean): boolean {
  if (inDebug) return true;
  if (which === "ir") return line.startsWith("!") || line.startsWith("attributes #") || /^\s*#dbg_/.test(line);
  return /^\s*\.(cfi_|attribute|addrsig|ident|p2align|size|type|file|loc)\b/.test(line) || /^\s*#/.test(line);
}

/** Where the debug-information part of the listing starts (metadata in IR, .debug_* sections in assembly). */
function debugStart(which: "ir" | "asm", lines: string[]): number {
  const i = lines.findIndex((l) => (which === "ir" ? l.startsWith("!llvm.dbg.cu") || /^!\d+ = /.test(l) : /^\s*\.section\s+\.debug_/.test(l)));
  return i < 0 ? lines.length : i;
}

/** LLVM IR or assembly, line by line; lines with a source location are clickable and linked to the selection. */
export function TextStage({ which }: { which: "ir" | "asm" }) {
  const controller = useController();
  const index = useApp((s) => s.compilerIndex)!;
  const linked = useApp((s) => s.linked);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useRevealFirst(box, linked);
  const lines = which === "ir" ? index.irLines : index.asmLines;
  const locs = which === "ir" ? index.irLocs : index.asmLocs;
  const match = which === "ir" ? linked?.ir : linked?.asm;
  if (!lines) return <Empty>{match?.reason ?? (which === "ir" ? "The IR is not available." : "The assembly is not available.")}</Empty>;
  const hits = new Set(match?.rows ?? []);
  const dbg = debugStart(which, lines);
  const shown = lines.map((text, i) => ({ text, i })).filter(({ text, i }) => all || !isNoise(which, text, i >= dbg));
  const note = matchNote(match);
  return (
    <>
      <div className="row small">
        <span className="muted">{lines.length} lines{all ? "" : `, ${lines.length - shown.length} of metadata and directives hidden`}.</span>
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show everything</label>
      </div>
      {note && <p className={match && match.rows.length === 0 ? "warn-note" : "muted small"} data-testid={`${which}-note`}>{note}</p>}
      <div className="listing mono" ref={box} data-testid={`${which}-listing`}>
        {shown.map(({ text, i }) => {
          const loc = locs[i];
          return loc
            ? <button key={i} type="button" className={`ln${hits.has(i) ? " hit" : ""}`} data-row={i} onClick={() => controller.selectSource(rangeOfLoc(index, loc))}
              title={`line ${loc.line}${loc.column ? `, column ${loc.column}` : ""} of the C code`}>
              <span className="lno">{loc.line}{loc.column ? `:${loc.column}` : ""}</span>{text}
            </button>
            : <div key={i} className="ln plain" data-row={i}><span className="lno" />{text}</div>;
        })}
      </div>
    </>
  );
}
