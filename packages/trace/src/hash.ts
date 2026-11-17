import type { Machine } from "@itm/emulator";

/** FNV-1a over 32-bit words. */
function fnv(h: number, v: number): number {
  return Math.imul(h ^ v, 16777619) >>> 0;
}

/**
 * Hash of the complete architectural state: pc, registers, step count, stop reason and every mapped page
 * (index, permission, contents). Two states with the same hash are, for practical purposes, identical.
 */
export function stateHash(m: Machine): number {
  let h = 2166136261;
  const c = m.cpu;
  h = fnv(h, c.pc);
  h = fnv(h, c.steps);
  for (let i = 0; i < 32; i++) h = fnv(h, c.regs[i]!);
  h = fnv(h, ["running", "exited", "trapped", "waiting-input", "step-limit"].indexOf(c.stop));
  h = fnv(h, c.exitCode ?? -1);
  h = fnv(h, m.currentBreak);
  h = fnv(h, m.inputPosition);
  for (const p of m.mem.mappedPages()) {
    const page = m.mem.pageView(p)!;
    h = fnv(h, p);
    h = fnv(h, m.mem.pagePermission(p));
    const words = new Uint32Array(page.buffer, page.byteOffset, page.length >>> 2);
    for (let i = 0; i < words.length; i++) h = fnv(h, words[i]!);
  }
  return h;
}
