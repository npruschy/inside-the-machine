// Positions in the user's source. The compiler reports byte offsets into the UTF-8 text (tokens, AST) and
// line/column pairs (DWARF, `!DILocation`, `.loc`, columns counted in bytes); the editor uses UTF-16 offsets.

export interface SourceRange { start: number; end: number }
/** 1-based line; 1-based byte column, 0 when the compiler did not record one. */
export interface Loc { line: number; column: number }

export class SourceText {
  readonly bytes: Uint8Array;
  /** Byte offset where each line starts (line n starts at lineStarts[n - 1]). */
  readonly lineStarts: number[];
  /** UTF-16 offset of every byte offset (length bytes + 1). */
  private readonly toUtf16: Uint32Array;

  constructor(readonly text: string) {
    this.bytes = new TextEncoder().encode(text);
    this.lineStarts = [0];
    for (let i = 0; i < this.bytes.length; i++) if (this.bytes[i] === 0x0a) this.lineStarts.push(i + 1);
    this.toUtf16 = new Uint32Array(this.bytes.length + 1);
    let b = 0;
    for (let u = 0; u < text.length; u++) {
      const cp = text.codePointAt(u)!;
      const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      for (let k = 0; k < n; k++) this.toUtf16[b + k] = u;
      b += n;
      if (cp >= 0x10000) u++; // surrogate pair: two UTF-16 units, one code point
    }
    this.toUtf16[b] = text.length;
  }

  get lines(): number { return this.lineStarts.length; }

  /** Byte offset of a line/column; column 0 means the start of the line. */
  offsetOf(loc: Loc): number {
    const start = this.lineStarts[loc.line - 1];
    if (start === undefined) return this.bytes.length;
    return Math.min(start + Math.max(0, loc.column - 1), this.lineEnd(loc.line));
  }

  /** Byte offset just past the last character of `line` (before its newline). */
  lineEnd(line: number): number {
    const next = this.lineStarts[line];
    return next === undefined ? this.bytes.length : next - 1;
  }

  lineAt(offset: number): number {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid]! <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  }

  utf16(byteOffset: number): number {
    return this.toUtf16[Math.max(0, Math.min(byteOffset, this.bytes.length))]!;
  }

  /** Byte offset of a UTF-16 offset (first byte of that character). */
  utf8(utf16Offset: number): number {
    let lo = 0, hi = this.bytes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.toUtf16[mid]! < utf16Offset) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  slice(r: SourceRange): string {
    return new TextDecoder().decode(this.bytes.subarray(r.start, r.end));
  }
}

/**
 * Whether a compiler location belongs to the selected range. With a column, the exact byte must be inside the
 * range; without one (column 0) any overlap with the line counts, and the match is reported as approximate.
 */
export function locInRange(src: SourceText, loc: Loc, r: SourceRange): "exact" | "line" | false {
  if (loc.line < 1 || loc.line > src.lines) return false;
  if (loc.column > 0) {
    const o = src.offsetOf(loc);
    return o >= r.start && (o < r.end || (r.start === r.end && o === r.start)) ? "exact" : false;
  }
  const ls = src.lineStarts[loc.line - 1]!, le = src.lineEnd(loc.line);
  return ls <= r.end && r.start <= le ? "line" : false;
}
