import type { LineEntry } from "@itm/trace";

interface LineSource { lineTable: LineEntry[]; functions: { lowPc: number; highPc: number }[] }
interface Range { start: number; end: number }
interface LineRange extends Range { line: number }

function containing<T extends Range>(ranges: T[], pc: number): T | undefined {
  let lo = 0, hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid]!.start <= pc) lo = mid + 1;
    else hi = mid;
  }
  const candidate = ranges[lo - 1];
  return candidate && pc < candidate.end ? candidate : undefined;
}

/** DWARF ranges are sparse; distant addresses consume no extra storage. */
export class LineMap {
  private readonly lines: LineRange[];
  private readonly prologues: Range[];

  constructor(info: LineSource) {
    const rows = info.lineTable;
    const lines: LineRange[] = [];
    const ends: LineEntry[] = [];
    for (let i = 0; i + 1 < rows.length; i++) {
      const r = rows[i]!, next = rows[i + 1]!;
      if (r.endSequence || r.address < 0x1000 || !Number.isSafeInteger(r.address) || !Number.isSafeInteger(next.address)) continue;
      if (r.prologueEnd) ends.push(r);
      if (next.address > r.address) lines.push({ start: r.address, end: next.address, line: r.line });
    }
    this.lines = lines.sort((a, b) => a.start - b.start);
    ends.sort((a, b) => a.address - b.address);
    this.prologues = [];
    for (const f of info.functions) {
      let lo = 0, hi = ends.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ends[mid]!.address < f.lowPc) lo = mid + 1;
        else hi = mid;
      }
      const end = ends[lo]?.address;
      if (end !== undefined && end > f.lowPc && end < f.highPc) this.prologues.push({ start: f.lowPc, end });
    }
    this.prologues.sort((a, b) => a.start - b.start);
  }

  stopLine(pc: number): number {
    return containing(this.prologues, pc) ? 0 : this.at(pc);
  }

  at(pc: number): number {
    return pc % 4 === 0 ? containing(this.lines, pc)?.line ?? 0 : 0;
  }
}
