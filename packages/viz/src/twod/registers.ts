// RISC-V integer register names and number formatting for the 2D panels.

export const ABI_NAMES = [
  "zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5",
  "a6", "a7", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6",
] as const;

/** One-line English description of each register's role in the calling convention. */
export const REGISTER_ROLES: readonly string[] = [
  "always 0", "return address", "stack pointer", "global pointer", "thread pointer",
  "temporary", "temporary", "temporary", "frame pointer / saved", "saved",
  "argument 0 / return value", "argument 1 / return value", "argument 2", "argument 3", "argument 4", "argument 5",
  "argument 6", "argument 7 / syscall number", "saved", "saved", "saved", "saved", "saved", "saved",
  "saved", "saved", "saved", "saved", "temporary", "temporary", "temporary", "temporary",
];

export type NumberFormat = "hex" | "dec" | "bin";

export const hex32 = (v: number) => "0x" + (v >>> 0).toString(16).padStart(8, "0");

/** A 32-bit value in the chosen base; decimal shows the signed interpretation. */
export function formatWord(v: number, format: NumberFormat): string {
  if (format === "hex") return hex32(v);
  if (format === "dec") return String(v | 0);
  return (v >>> 0).toString(2).padStart(32, "0").replace(/(.{8})(?=.)/g, "$1 ");
}

/** One byte in the chosen base. */
export function formatByte(b: number, format: NumberFormat): string {
  if (format === "hex") return b.toString(16).padStart(2, "0");
  if (format === "dec") return String(b).padStart(3, " ");
  return b.toString(2).padStart(8, "0");
}

/** Printable ASCII for a memory dump; anything else is shown as a dot. */
export const asciiOf = (b: number) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".");
