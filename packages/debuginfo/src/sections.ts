/** Finds the DWARF sections (and symbols) inside an ELF32 file. */
export interface ElfSections {
  sections: Map<string, Uint8Array>;
  /** Symbol name -> address, for resolving globals by name. */
  symbols: Map<string, number>;
  /** Contents of the loadable code, to analyse prologues when CFI is missing. */
  readCode(addr: number, length: number): Uint8Array | null;
}

export class DebugInfoError extends Error {}

export function readElfSections(bytes: Uint8Array): ElfSections {
  if (bytes.length < 52 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46 || bytes[4] !== 1 || bytes[5] !== 1) {
    throw new DebugInfoError("not a 32-bit little-endian ELF file");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shoff = dv.getUint32(32, true);
  const shentsize = dv.getUint16(46, true);
  const shnum = dv.getUint16(48, true);
  const shstrndx = dv.getUint16(50, true);
  const phoff = dv.getUint32(28, true);
  const phentsize = dv.getUint16(42, true);
  const phnum = dv.getUint16(44, true);

  const raw = Array.from({ length: shnum }, (_, i) => {
    const o = shoff + i * shentsize;
    return { name: dv.getUint32(o, true), type: dv.getUint32(o + 4, true), offset: dv.getUint32(o + 16, true), size: dv.getUint32(o + 20, true), link: dv.getUint32(o + 24, true) };
  });
  const str = (base: number, off: number): string => {
    let e = base + off, s = "";
    while (bytes[e] !== 0 && e < bytes.length) s += String.fromCharCode(bytes[e++]!);
    return s;
  };
  const shstr = raw[shstrndx];
  const sections = new Map<string, Uint8Array>();
  const symbols = new Map<string, number>();
  for (const s of raw) {
    const name = shstr ? str(shstr.offset, s.name) : "";
    if (name.startsWith(".debug_")) sections.set(name, bytes.subarray(s.offset, s.offset + s.size));
    if (s.type === 2) {
      const names = raw[s.link]!;
      for (let o = s.offset; o + 16 <= s.offset + s.size; o += 16) {
        const n = str(names.offset, dv.getUint32(o, true));
        if (n) symbols.set(n, dv.getUint32(o + 4, true));
      }
    }
  }
  const segments = Array.from({ length: phnum }, (_, i) => {
    const o = phoff + i * phentsize;
    return { type: dv.getUint32(o, true), offset: dv.getUint32(o + 4, true), vaddr: dv.getUint32(o + 8, true), filesz: dv.getUint32(o + 16, true) };
  }).filter((p) => p.type === 1);
  return {
    sections, symbols,
    readCode(addr, length) {
      const seg = segments.find((p) => addr >= p.vaddr && addr + length <= p.vaddr + p.filesz);
      return seg ? bytes.subarray(seg.offset + (addr - seg.vaddr), seg.offset + (addr - seg.vaddr) + length) : null;
    },
  };
}
