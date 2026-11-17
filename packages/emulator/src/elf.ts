import { assertRiscvExecutable, ElfError, parseElf32, PF_R, PF_W, PF_X, PT_LOAD } from "@itm/binary";
import type { Segment } from "./layout";

export { EM_RISCV, ElfError as ElfLoadError } from "@itm/binary";

export interface LoadedElf {
  entry: number;
  segments: Segment[];
  /** File bytes backing each segment, parallel to `segments`. */
  data: Uint8Array[];
  symbols: Map<string, number>;
}

/** Parses an ELF32 little-endian RISC-V executable into loadable segments and a symbol table. */
export function parseElf(bytes: Uint8Array, userLimit?: number): LoadedElf {
  const elf = parseElf32(bytes);
  assertRiscvExecutable(elf, userLimit);
  const segments: Segment[] = [], data: Uint8Array[] = [];
  for (const p of elf.programHeaders) {
    if (p.type !== PT_LOAD || p.memsz === 0) continue;
    if (p.filesz > p.memsz) throw new ElfError("A segment has more file data than memory.");
    segments.push({
      vaddr: p.vaddr, memsz: p.memsz, filesz: p.filesz,
      readable: (p.flags & PF_R) !== 0, writable: (p.flags & PF_W) !== 0, executable: (p.flags & PF_X) !== 0,
    });
    data.push(bytes.subarray(p.offset, p.offset + p.filesz));
  }
  return { entry: elf.entry, segments, data, symbols: new Map(elf.symbols.filter((s) => s.name).map((s) => [s.name, s.value])) };
}
