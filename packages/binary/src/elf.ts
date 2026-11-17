import { decodeUtf8 } from "./utf8";

// Minimal ELF32 little-endian reader: only what the verifier and the loader need.

export const PT_LOAD = 1;
export const PF_X = 1;
export const PF_W = 2;
export const PF_R = 4;
export const EM_RISCV = 243;

export interface ProgramHeader {
  type: number;
  offset: number;
  vaddr: number;
  filesz: number;
  memsz: number;
  flags: number;
  align: number;
}

export interface SectionHeader {
  name: string;
  type: number;
  addr: number;
  offset: number;
  size: number;
}

export interface ElfSymbol {
  name: string;
  value: number;
  size: number;
  type: number; // STT_*
}

export interface Elf32 {
  entry: number;
  type: number;
  machine: number;
  programHeaders: ProgramHeader[];
  sections: SectionHeader[];
  symbols: ElfSymbol[];
}

export class ElfError extends Error {}

const SHT_STRTAB = 3;
const SHT_NOBITS = 8;
const SHT_SYMTAB = 2;

function cstr(bytes: Uint8Array, table: { offset: number; size: number }, offset: number): string {
  if (offset >= table.size) throw new ElfError("String offset is outside its ELF string table.");
  const start = table.offset + offset;
  const view = bytes.subarray(start, table.offset + table.size);
  const end = view.indexOf(0);
  if (end < 0) throw new ElfError("Unterminated ELF string.");
  return decodeUtf8(view.subarray(0, end));
}

export function parseElf32(bytes: Uint8Array): Elf32 {
  if (bytes.length < 52 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new ElfError("not an ELF file (bad magic)");
  }
  if (bytes[4] !== 1) throw new ElfError("not a 32-bit ELF (EI_CLASS != ELFCLASS32)");
  if (bytes[5] !== 1) throw new ElfError("not little-endian (EI_DATA != ELFDATA2LSB)");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => dv.getUint16(o, true);
  const u32 = (o: number) => dv.getUint32(o, true);

  const type = u16(16);
  const machine = u16(18);
  const entry = u32(24);
  const phoff = u32(28);
  const shoff = u32(32);
  const phentsize = u16(42);
  const phnum = u16(44);
  const shentsize = u16(46);
  const shnum = u16(48);
  const shstrndx = u16(50);

  if (bytes[6] !== 1 || u16(40) !== 52) throw new ElfError("Invalid ELF32 header version or size.");
  if (phnum && (phentsize !== 32 || phoff < 52 || phoff + phnum * phentsize > bytes.length)) throw new ElfError("Invalid ELF program header table.");
  if (shnum && (shentsize !== 40 || shoff < 52 || shoff + shnum * shentsize > bytes.length)) throw new ElfError("Invalid ELF section header table.");
  if ((!shnum && shstrndx !== 0) || (shnum && shstrndx >= shnum)) throw new ElfError("Invalid ELF section string table.");

  const programHeaders: ProgramHeader[] = [];
  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    if (o + 32 > bytes.length) throw new ElfError("program header table is truncated");
    const header = {
      type: u32(o), offset: u32(o + 4), vaddr: u32(o + 8), filesz: u32(o + 16),
      memsz: u32(o + 20), flags: u32(o + 24), align: u32(o + 28),
    };
    if (header.type === PT_LOAD && (header.offset + header.filesz > bytes.length ||
        header.filesz > header.memsz || header.vaddr + header.memsz > 0x1_0000_0000)) {
      throw new ElfError("Invalid ELF load segment range.");
    }
    programHeaders.push(header);
  }

  const raw: { nameOff: number; type: number; addr: number; offset: number; size: number; link: number; entsize: number }[] = [];
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * shentsize;
    if (o + 40 > bytes.length) throw new ElfError("section header table is truncated");
    const section = { nameOff: u32(o), type: u32(o + 4), addr: u32(o + 12), offset: u32(o + 16), size: u32(o + 20), link: u32(o + 24), entsize: u32(o + 36) };
    if (section.type !== SHT_NOBITS && section.offset + section.size > bytes.length) throw new ElfError("ELF section points outside the file.");
    raw.push(section);
  }
  const strtab = shstrndx ? raw[shstrndx] : undefined;
  if (strtab && strtab.type !== SHT_STRTAB) throw new ElfError("Invalid ELF section string table.");
  const sections: SectionHeader[] = raw.map((s) => ({
    name: strtab ? cstr(bytes, strtab, s.nameOff) : "",
    type: s.type, addr: s.addr, offset: s.offset, size: s.size,
  }));

  const symbols: ElfSymbol[] = [];
  raw.forEach((s) => {
    if (s.type !== SHT_SYMTAB) return;
    const names = raw[s.link];
    if (names?.type !== SHT_STRTAB || s.entsize !== 16 || s.size % 16 || s.size / 16 > 65_536) {
      throw new ElfError("Invalid ELF symbol table.");
    }
    for (let o = s.offset; o + 16 <= s.offset + s.size; o += 16) {
      symbols.push({
        name: cstr(bytes, names, u32(o)),
        value: u32(o + 4), size: u32(o + 8), type: bytes[o + 12]! & 0xf,
      });
    }
  });

  return { entry, type, machine, programHeaders, sections, symbols };
}


/** Checks the executable profile shared by the verifier and the user-mode loader. */
export function assertRiscvExecutable(elf: Elf32, userLimit?: number): void {
  if (elf.type !== 2) throw new ElfError("ELF is not an executable (ET_EXEC).");
  if (elf.machine !== EM_RISCV) throw new ElfError("ELF is not a RISC-V executable.");
  if (userLimit === undefined) return; // The ISA test harness uses machine-mode addresses.
  const loads = elf.programHeaders.filter((p) => p.type === PT_LOAD && p.memsz > 0).sort((a, b) => a.vaddr - b.vaddr);
  let end = 4096, hasEntry = false;
  for (const p of loads) {
    if ((p.flags & (PF_W | PF_X)) === (PF_W | PF_X)) throw new ElfError("ELF load segment is writable and executable (W+X).");
    if (p.vaddr % 4096 || p.vaddr < end || p.vaddr + p.memsz > userLimit) {
      throw new ElfError("ELF load segments overlap or fall outside the user address space.");
    }
    end = Math.ceil((p.vaddr + p.memsz) / 4096) * 4096;
    if (p.flags & PF_X) {
      if (p.filesz % 4) throw new ElfError("Executable ELF segment ends with a partial instruction.");
      if (elf.entry >= p.vaddr && elf.entry + 4 <= p.vaddr + p.filesz) hasEntry = true;
    }
  }
  if (elf.entry % 4 || !hasEntry) throw new ElfError("ELF entry point is outside executable file data or is misaligned.");
}
