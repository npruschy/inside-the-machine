/** UTF-8 to string; malformed sequences become U+FFFD (the package has no DOM/TextDecoder typings). */
export function decodeUtf8(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length;) {
    const lead = b[i++]!;
    if (lead < 0x80) { out += String.fromCharCode(lead); continue; }
    const n = lead >= 0xc2 && lead <= 0xdf ? 1 : lead >= 0xe0 && lead <= 0xef ? 2
      : lead >= 0xf0 && lead <= 0xf4 ? 3 : 0;
    if (!n) { out += "\ufffd"; continue; }
    let cp = lead & (0x7f >> (n + 1));
    let valid = true;
    for (let k = 0; k < n; k++) {
      const next = b[i];
      const min = k === 0 && lead === 0xe0 ? 0xa0 : k === 0 && lead === 0xf0 ? 0x90 : 0x80;
      const max = k === 0 && lead === 0xed ? 0x9f : k === 0 && lead === 0xf4 ? 0x8f : 0xbf;
      if (next === undefined || next < min || next > max) { valid = false; break; }
      i++;
      cp = (cp << 6) | (next & 0x3f);
    }
    out += valid ? String.fromCodePoint(cp) : "\ufffd";
  }
  return out;
}
