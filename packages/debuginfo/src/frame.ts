import { Reader } from "./reader";

export interface FrameInfo {
  /** Function start address -> largest CFA offset seen while the function runs (its frame size in bytes). */
  frameSizes: Map<number, number>;
}

interface Cie { codeAlign: number; dataAlign: number; initial: Uint8Array }

/** Reads a CFI instruction stream and returns the largest `CFA = reg + offset` offset it defines. */
function maxCfaOffset(instr: Uint8Array, codeAlign: number, dataAlign: number, start: number): number {
  const r = new Reader(instr);
  let offset = start;
  let max = start;
  const stack: number[] = [];
  const set = (v: number) => { offset = v; if (v > max) max = v; };
  while (!r.done) {
    const op = r.u8();
    const hi = op & 0xc0;
    if (hi === 0x40) continue; // advance_loc
    if (hi === 0x80) { r.uleb(); continue; } // offset
    if (hi === 0xc0) continue; // restore
    switch (op) {
      case 0x00: break;
      case 0x01: r.u32(); break;
      case 0x02: r.u8(); break;
      case 0x03: r.u16(); break;
      case 0x04: r.u32(); break;
      case 0x05: r.uleb(); r.uleb(); break;
      case 0x06: case 0x07: case 0x08: r.uleb(); break;
      case 0x09: r.uleb(); r.uleb(); break;
      case 0x0a: stack.push(offset); break;
      case 0x0b: offset = stack.pop() ?? offset; break;
      case 0x0c: r.uleb(); set(r.uleb()); break;
      case 0x0d: r.uleb(); break;
      case 0x0e: set(r.uleb()); break;
      case 0x0f: r.slice(r.uleb()); break;
      case 0x10: r.uleb(); r.slice(r.uleb()); break;
      case 0x11: r.uleb(); r.sleb(); break;
      case 0x12: r.uleb(); set(r.sleb() * dataAlign); break;
      case 0x13: set(r.sleb() * dataAlign); break;
      case 0x2e: r.uleb(); break;
      default: return max; // unknown instruction: stop rather than misparse
    }
  }
  void codeAlign;
  return max;
}

/** Parses .debug_frame (the section Clang emits for bare-metal RISC-V; .eh_frame is not used). */
export function parseFrames(debugFrame: Uint8Array | undefined): FrameInfo {
  const frameSizes = new Map<number, number>();
  if (!debugFrame) return { frameSizes };
  const cies = new Map<number, Cie>();
  const r = new Reader(debugFrame);
  while (!r.done) {
    const entryOffset = r.pos;
    const length = r.u32();
    if (length === 0) continue;
    const end = r.pos + length;
    const id = r.u32();
    if (id === 0xffffffff) {
      const version = r.u8();
      r.cstring(); // augmentation
      if (version >= 4) { r.u8(); r.u8(); }
      const codeAlign = r.uleb();
      const dataAlign = r.sleb();
      if (version === 1) r.u8(); else r.uleb(); // return address register
      cies.set(entryOffset, { codeAlign, dataAlign, initial: r.slice(end - r.pos) });
    } else {
      const cie = cies.get(id);
      const location = r.u32();
      r.u32(); // address range
      if (cie) {
        const initial = maxCfaOffset(cie.initial, cie.codeAlign, cie.dataAlign, 0);
        frameSizes.set(location, maxCfaOffset(r.slice(end - r.pos), cie.codeAlign, cie.dataAlign, initial));
      }
    }
    r.pos = end;
  }
  return { frameSizes };
}
