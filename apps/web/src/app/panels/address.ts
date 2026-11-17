/** Parses "0x1f00", "1f00h" or a decimal address; null when it is not a 32-bit address. */
export function parseAddress(text: string): number | null {
  const t = text.trim().toLowerCase();
  const v = /^0x[0-9a-f]+$/.test(t) ? parseInt(t.slice(2), 16) : /^[0-9a-f]+h$/.test(t) ? parseInt(t.slice(0, -1), 16) : /^\d+$/.test(t) ? Number(t) : NaN;
  return Number.isFinite(v) && v >= 0 && v <= 0xffffffff ? v : null;
}

/** Address a pointer variable holds, from its recorded bytes; null when the value is not a pointer or is unavailable. */
export function pointerValue(typeName: string, value: { kind: string; raw?: number[] }): number | null {
  if (!typeName.includes("*") || value.kind !== "scalar" || !value.raw || value.raw.length !== 4) return null;
  const r = value.raw;
  return (r[0]! | (r[1]! << 8) | (r[2]! << 16) | (r[3]! << 24)) >>> 0;
}
