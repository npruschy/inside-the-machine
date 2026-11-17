import { Reader, cstringAt } from "./reader";

export interface LineRow {
  address: number;
  file: number;
  line: number;
  column: number;
  isStmt: boolean;
  endSequence: boolean;
  prologueEnd: boolean;
}

export interface LineProgram {
  /** File names by DWARF 5 file index, with the directory prepended when it is not the compilation directory. */
  files: string[];
  rows: LineRow[];
}

const DW_LNCT_PATH = 1, DW_LNCT_DIRECTORY_INDEX = 2;
const DW_FORM_string = 0x08, DW_FORM_line_strp = 0x1f, DW_FORM_strp = 0x0e, DW_FORM_udata = 0x0f, DW_FORM_data1 = 0x0b, DW_FORM_data2 = 0x05, DW_FORM_data4 = 0x06, DW_FORM_data8 = 0x07, DW_FORM_data16 = 0x1e, DW_FORM_block = 0x09;

interface Strings { lineStr: Uint8Array; str: Uint8Array }

function readEntryFormats(r: Reader): [number, number][] {
  const n = r.u8();
  return Array.from({ length: n }, () => [r.uleb(), r.uleb()] as [number, number]);
}

function readForm(r: Reader, form: number, strings: Strings): string | number {
  switch (form) {
    case DW_FORM_string: return r.cstring();
    case DW_FORM_line_strp: return cstringAt(strings.lineStr, r.u32());
    case DW_FORM_strp: return cstringAt(strings.str, r.u32());
    case DW_FORM_udata: return r.uleb();
    case DW_FORM_data1: return r.u8();
    case DW_FORM_data2: return r.u16();
    case DW_FORM_data4: return r.u32();
    case DW_FORM_data8: return r.u64();
    case DW_FORM_data16: r.skip(16); return 0;
    case DW_FORM_block: r.skip(r.uleb()); return 0;
    default: throw new Error(`unsupported form 0x${form.toString(16)} in line table header`);
  }
}

function readEntries(r: Reader, formats: [number, number][], strings: Strings): { path: string; dir: number }[] {
  const count = r.uleb();
  if (count > 65_536 || (count && !formats.length)) throw new RangeError("Invalid DWARF line table entry count.");
  const out: { path: string; dir: number }[] = [];
  for (let i = 0; i < count; i++) {
    let path = "", dir = 0;
    for (const [type, form] of formats) {
      const v = readForm(r, form, strings);
      if (type === DW_LNCT_PATH) path = String(v);
      else if (type === DW_LNCT_DIRECTORY_INDEX) dir = Number(v);
    }
    out.push({ path, dir });
  }
  return out;
}

/** Parses one DWARF 5 line number program starting at `offset` of .debug_line. */
export function parseLineProgram(debugLine: Uint8Array, offset: number, strings: Strings): LineProgram {
  const r = new Reader(debugLine, offset);
  const unitLength = r.u32();
  const end = r.pos + unitLength;
  if (unitLength < 8 || end > debugLine.length) throw new RangeError("Invalid DWARF line record length.");
  r.limit = end;
  const version = r.u16();
  if (version !== 5) throw new Error(`unsupported line table version ${version} (only DWARF 5 is supported)`);
  if (r.u8() !== 4 || r.u8() !== 0) throw new Error("Unsupported DWARF line table address format.");
  const headerLength = r.u32();
  const programStart = r.pos + headerLength;
  if (programStart > end) throw new RangeError("DWARF line table header exceeds its unit.");
  r.limit = programStart;
  const minInst = r.u8();
  r.u8(); // maximum operations per instruction (VLIW only)
  const defaultIsStmt = r.u8() !== 0;
  const lineBase = r.i8();
  const lineRange = r.u8();
  const opcodeBase = r.u8();
  if (!minInst || !lineRange || !opcodeBase) throw new RangeError("Invalid DWARF line table opcode parameters.");
  const stdLengths = Array.from({ length: opcodeBase - 1 }, () => r.u8());
  const dirs = readEntries(r, readEntryFormats(r), strings);
  const files = readEntries(r, readEntryFormats(r), strings).map((f) => {
    const d = dirs[f.dir]?.path;
    return f.path.startsWith("/") || !d || f.dir === 0 ? f.path : `${d}/${f.path}`;
  });

  r.limit = end;
  r.pos = programStart;
  const rows: LineRow[] = [];
  let address = 0, file = 1, line = 1, column = 0, isStmt = defaultIsStmt, prologueEnd = false;
  const emit = (endSequence: boolean) => {
    if (rows.length >= 262_144) throw new RangeError("DWARF line table has too many rows.");
    rows.push({ address, file, line, column, isStmt, endSequence, prologueEnd });
    prologueEnd = false;
  };
  const reset = () => { address = 0; file = 1; line = 1; column = 0; isStmt = defaultIsStmt; prologueEnd = false; };

  while (r.pos < end) {
    const op = r.u8();
    if (op >= opcodeBase) {
      const adj = op - opcodeBase;
      address += Math.floor(adj / lineRange) * minInst;
      line += lineBase + (adj % lineRange);
      emit(false);
    } else if (op === 0) {
      const len = r.uleb();
      const next = r.pos + len;
      if (len < 1 || next > end) throw new RangeError("Invalid extended DWARF line opcode length.");
      r.limit = next;
      const sub = r.u8();
      if (sub === 1) { emit(true); reset(); }
      else if (sub === 2) address = r.u32();
      r.pos = next;
      r.limit = end;
    } else {
      switch (op) {
        case 1: emit(false); break;
        case 2: address += r.uleb() * minInst; break;
        case 3: line += r.sleb(); break;
        case 4: file = r.uleb(); break;
        case 5: column = r.uleb(); break;
        case 6: isStmt = !isStmt; break;
        case 7: break;
        case 8: address += Math.floor((255 - opcodeBase) / lineRange) * minInst; break;
        case 9: address += r.u16(); break;
        case 10: prologueEnd = true; break;
        case 11: break;
        case 12: r.uleb(); break;
        default: for (let i = 0; i < (stdLengths[op - 1] ?? 0); i++) r.uleb();
      }
    }
  }
  return { files, rows };
}
