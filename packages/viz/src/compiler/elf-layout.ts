// Sections and loadable segments of an ELF32 executable, for the "loading into memory" view: where each
// section is in the file, where it goes in memory, and which bytes the loader copies or fills with zeros.

export interface ElfSection {
  name: string;
  /** Address in memory (0 for sections that are not loaded, such as debug information). */
  addr: number;
  /** Offset and size in the file; a NOBITS section (.bss) occupies no file bytes. */
  offset: number;
  size: number;
  nobits: boolean;
  alloc: boolean;
  write: boolean;
  exec: boolean;
}

export interface ElfSegment { offset: number; vaddr: number; filesz: number; memsz: number; r: boolean; w: boolean; x: boolean }

export interface ElfLayout {
  fileSize: number;
  entry: number;
  sections: ElfSection[];
  segments: ElfSegment[];
}

const SHT_NOBITS = 8, SHF_WRITE = 1, SHF_ALLOC = 2, SHF_EXECINSTR = 4, PT_LOAD = 1;

export function elfLayout(bytes: Uint8Array): ElfLayout {
  if (bytes.length < 52 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46 || bytes[4] !== 1 || bytes[5] !== 1) {
    throw new Error("not a 32-bit little-endian ELF file");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => dv.getUint16(o, true), u32 = (o: number) => dv.getUint32(o, true);
  const phoff = u32(28), shoff = u32(32), phentsize = u16(42), phnum = u16(44), shentsize = u16(46), shnum = u16(48), shstrndx = u16(50);
  const headers = Array.from({ length: shnum }, (_, i) => {
    const o = shoff + i * shentsize;
    return { name: u32(o), type: u32(o + 4), flags: u32(o + 8), addr: u32(o + 12), offset: u32(o + 16), size: u32(o + 20) };
  });
  const strtab = headers[shstrndx];
  const nameAt = (off: number) => {
    if (!strtab) return "";
    let e = strtab.offset + off;
    const start = e;
    while (e < bytes.length && bytes[e] !== 0) e++;
    return new TextDecoder().decode(bytes.subarray(start, e));
  };
  const sections = headers.slice(1).map((h): ElfSection => ({
    name: nameAt(h.name), addr: h.addr, offset: h.offset, size: h.size, nobits: h.type === SHT_NOBITS,
    alloc: (h.flags & SHF_ALLOC) !== 0, write: (h.flags & SHF_WRITE) !== 0, exec: (h.flags & SHF_EXECINSTR) !== 0,
  }));
  const segments: ElfSegment[] = [];
  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    if (u32(o) !== PT_LOAD) continue;
    const flags = u32(o + 24);
    segments.push({ offset: u32(o + 4), vaddr: u32(o + 8), filesz: u32(o + 16), memsz: u32(o + 20), r: (flags & 4) !== 0, w: (flags & 2) !== 0, x: (flags & 1) !== 0 });
  }
  return { fileSize: bytes.length, entry: u32(24), sections, segments };
}

/** The loadable segment that holds a section in memory, if any. */
export function segmentOf(layout: ElfLayout, s: ElfSection): ElfSegment | null {
  if (!s.alloc || s.size === 0) return null;
  return layout.segments.find((p) => s.addr >= p.vaddr && s.addr + s.size <= p.vaddr + p.memsz) ?? null;
}
