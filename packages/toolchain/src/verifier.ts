import { assertRiscvExecutable, PF_X, PT_LOAD, parseElf32, type Elf32, ElfError } from "@itm/binary";
import { classify } from "./rv32im";

export interface Violation {
  kind: "instruction" | "segment" | "attribute" | "format";
  address?: number;
  word?: number;
  symbol?: string;
  message: string;
}

export interface VerifyReport {
  ok: boolean;
  violations: Violation[];
  instructionsChecked: number;
  arch?: string;
}

const STT_FUNC = 2;

function symbolAt(elf: Elf32, addr: number): string | undefined {
  let best: { name: string; value: number } | undefined;
  for (const s of elf.symbols) {
    if (!s.name || (s.type !== STT_FUNC && s.type !== 0)) continue;
    const inside = s.size > 0 ? addr >= s.value && addr < s.value + s.size : addr === s.value;
    if (inside && (!best || s.value > best.value)) best = s;
  }
  return best?.name;
}

/** Reads the arch string from .riscv.attributes (Tag_RISCV_arch = 5), if present. */
export function readArchAttribute(bytes: Uint8Array, elf: Elf32): string | undefined {
  const sec = elf.sections.find((s) => s.name === ".riscv.attributes");
  if (!sec) return undefined;
  const text = new TextDecoder("latin1").decode(bytes.subarray(sec.offset, sec.offset + sec.size));
  return /rv32[a-z0-9_]+/.exec(text)?.[0];
}

/** Allowed arch components: base I, M, and zmmul (a subset of M that the assembler also records). */
const ALLOWED = new Set(["i", "m", "zmmul"]);

/** Splits "rv32i2p1_m2p0_zmmul1p0" into extension names and returns those outside RV32IM. */
function disallowedExtensions(arch: string): string[] {
  return arch
    .slice(4)
    .split("_")
    .map((part) => part.replace(/\d+p\d+$/, ""))
    .filter((name) => name !== "" && !ALLOWED.has(name));
}

export function verifyElf(bytes: Uint8Array): VerifyReport {
  const violations: Violation[] = [];
  let elf: Elf32;
  try {
    elf = parseElf32(bytes);
    assertRiscvExecutable(elf, (16 << 20) - (1 << 20) - (64 << 10));
  } catch (e) {
    const message = e instanceof ElfError ? e.message : String(e);
    return { ok: false, violations: [{ kind: "format", message }], instructionsChecked: 0 };
  }
  const arch = readArchAttribute(bytes, elf);
  if (arch) {
    const extras = disallowedExtensions(arch);
    if (extras.length) {
      violations.push({ kind: "attribute", message: `.riscv.attributes arch "${arch}" includes unsupported extension(s): ${extras.join(", ")}` });
    }
  }

  let checked = 0;
  for (const ph of elf.programHeaders) {
    if (ph.type !== PT_LOAD) continue;
    if (!(ph.flags & PF_X)) continue;
    const dv = new DataView(bytes.buffer, bytes.byteOffset + ph.offset, ph.filesz);
    for (let off = 0; off + 4 <= ph.filesz; off += 4) {
      const word = dv.getUint32(off, true);
      const v = classify(word);
      checked++;
      if (!v.ok) {
        const address = ph.vaddr + off;
        const symbol = symbolAt(elf, address);
        violations.push({
          kind: "instruction", address, word, symbol,
          message: `0x${address.toString(16)}: 0x${word.toString(16).padStart(8, "0")} ${v.reason}${symbol ? ` (in ${symbol})` : ""}`,
        });
      }
    }
  }
  return { ok: violations.length === 0, violations, instructionsChecked: checked, arch };
}
