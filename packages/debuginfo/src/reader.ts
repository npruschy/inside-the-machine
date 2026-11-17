import { decodeUtf8 } from "@itm/binary";

/** Bounds-checked little-endian cursor. A nested record may narrow the current read range. */
export class Reader {
  private readonly view: DataView;
  private cursor: number;
  limit: number;

  constructor(readonly bytes: Uint8Array, pos = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.limit = bytes.length;
    this.cursor = 0;
    this.pos = pos;
  }

  get pos(): number { return this.cursor; }
  set pos(value: number) {
    if (!Number.isSafeInteger(value) || value < 0 || value > this.limit || value > this.bytes.length) {
      throw new RangeError("DWARF cursor is outside the record.");
    }
    this.cursor = value;
  }
  get done(): boolean { return this.pos === this.limit; }
  private take(n: number): number {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Invalid DWARF field length.");
    const start = this.pos;
    this.pos = start + n;
    return start;
  }
  u8(): number { return this.bytes[this.take(1)]!; }
  i8(): number { return (this.u8() << 24) >> 24; }
  u16(): number { return this.view.getUint16(this.take(2), true); }
  u32(): number { return this.view.getUint32(this.take(4), true); }
  i32(): number { return this.view.getInt32(this.take(4), true); }
  u24(): number { return this.u16() | (this.u8() << 16); }
  u64(): number {
    const lo = this.u32(), hi = this.u32();
    return safeNumber((BigInt(hi) << 32n) | BigInt(lo));
  }

  uleb(): number { return this.leb(false); }
  sleb(): number { return this.leb(true); }
  private leb(signed: boolean): number {
    let result = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const b = this.u8();
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return safeNumber(signed && (b & 0x40) ? result - (1n << (shift + 7n)) : result);
    }
    throw new RangeError("DWARF LEB128 value exceeds 64 bits.");
  }

  cstring(): string {
    const rest = this.bytes.subarray(this.pos, this.limit);
    const end = rest.indexOf(0);
    if (end < 0) throw new RangeError("Unterminated DWARF string.");
    this.skip(end + 1);
    return decodeUtf8(rest.subarray(0, end));
  }

  skip(n: number): void { this.take(n); }
  slice(n: number): Uint8Array { const start = this.take(n); return this.bytes.subarray(start, this.pos); }
}

function safeNumber(value: bigint): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError("DWARF integer exceeds the supported range.");
  return n;
}

export function cstringAt(bytes: Uint8Array, offset: number): string {
  return new Reader(bytes, offset).cstring();
}
