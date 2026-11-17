// Arithmetic helpers with the exact RISC-V semantics for M-extension corner cases.
// Operands are int32 (as stored in Int32Array); results are int32.

const INT_MIN = -2147483648;

/** High 32 bits of the unsigned 64-bit product, computed exactly with 16-bit limbs (no BigInt). */
function mulhuRaw(a: number, b: number): number {
  const a0 = a & 0xffff, a1 = a >>> 16;
  const b0 = b & 0xffff, b1 = b >>> 16;
  const mid = a1 * b0 + a0 * b1; // < 2^33, exact in a double
  const low = a0 * b0; // < 2^32
  const carry = Math.floor((mid + Math.floor(low / 65536)) / 65536);
  return a1 * b1 + carry; // < 2^32
}

export const mulhu = (a: number, b: number): number => mulhuRaw(a >>> 0, b >>> 0) | 0;

export const mulh = (a: number, b: number): number =>
  (mulhuRaw(a >>> 0, b >>> 0) - (a < 0 ? b >>> 0 : 0) - (b < 0 ? a >>> 0 : 0)) | 0;

export const mulhsu = (a: number, b: number): number =>
  (mulhuRaw(a >>> 0, b >>> 0) - (a < 0 ? b >>> 0 : 0)) | 0;

/** Division by zero yields all ones; INT_MIN / -1 yields INT_MIN (no exception in RISC-V). */
export const div = (a: number, b: number): number => {
  if (b === 0) return -1;
  if (a === INT_MIN && b === -1) return INT_MIN;
  return (a / b) | 0;
};

export const divu = (a: number, b: number): number => (b === 0 ? -1 : ((a >>> 0) / (b >>> 0)) | 0);

/** Remainder by zero yields the dividend; INT_MIN % -1 yields 0. */
export const rem = (a: number, b: number): number => {
  if (b === 0) return a;
  if (a === INT_MIN && b === -1) return 0;
  return (a % b) | 0;
};

export const remu = (a: number, b: number): number => (b === 0 ? a : ((a >>> 0) % (b >>> 0)) | 0);
