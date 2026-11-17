// Zero-run compression for 4 KiB pages: stack and heap pages are mostly zeros. Format: repeated
// [zero-run length (LEB128)][literal length (LEB128)][literal bytes].

// Worst case: one zero-run and one literal header per byte pair, well under 3 bytes per input byte.
let scratch = new Uint8Array(3 * 4096 + 16);

export function compressPage(page: Uint8Array): Uint8Array {
  if (scratch.length < 3 * page.length + 16) scratch = new Uint8Array(3 * page.length + 16);
  const out = scratch;
  let o = 0;
  const leb = (v: number) => {
    do {
      let b = v & 0x7f;
      v >>>= 7;
      if (v) b |= 0x80;
      out[o++] = b;
    } while (v);
  };
  let i = 0;
  const n = page.length;
  while (i < n) {
    let zeros = 0;
    while (i + zeros < n && page[i + zeros] === 0) zeros++;
    let lit = 0;
    // A literal run ends at a run of at least 4 zeros (shorter zero runs are cheaper inline).
    while (i + zeros + lit < n) {
      const j = i + zeros + lit;
      if (page[j] === 0 && page[j + 1] === 0 && page[j + 2] === 0 && page[j + 3] === 0) break;
      lit++;
    }
    leb(zeros);
    leb(lit);
    out.set(page.subarray(i + zeros, i + zeros + lit), o);
    o += lit;
    i += zeros + lit;
  }
  return out.slice(0, o);
}

export function decompressPage(data: Uint8Array, size = 4096): Uint8Array {
  const page = new Uint8Array(size);
  let pos = 0, at = 0;
  const leb = (): number => {
    let v = 0, shift = 0, b: number;
    do { b = data[pos++]!; v |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    return v >>> 0;
  };
  while (pos < data.length) {
    at += leb();
    const lit = leb();
    page.set(data.subarray(pos, pos + lit), at);
    pos += lit;
    at += lit;
  }
  return page;
}
