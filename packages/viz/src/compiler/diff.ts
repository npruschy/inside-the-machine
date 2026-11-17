// Line diff for the "before/after" view of each optimisation pass.

export interface DiffLine { op: "same" | "del" | "add"; text: string }

/** Above this many cells the middle part is shown as removed + added instead of being aligned. */
const MAX_CELLS = 4_000_000;

/** Longest-common-subsequence line diff, after trimming the common prefix and suffix. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n"), b = after.split("\n");
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf), bm = b.slice(pre, b.length - suf);
  const out: DiffLine[] = a.slice(0, pre).map((text) => ({ op: "same", text }));
  if ((am.length + 1) * (bm.length + 1) > MAX_CELLS) {
    out.push(...am.map((text): DiffLine => ({ op: "del", text })), ...bm.map((text): DiffLine => ({ op: "add", text })));
  } else {
    // lcs[i][j]: LCS length of am[i..] and bm[j..], in one flat array.
    const w = bm.length + 1;
    const lcs = new Uint32Array((am.length + 1) * w);
    for (let i = am.length - 1; i >= 0; i--) {
      for (let j = bm.length - 1; j >= 0; j--) {
        lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
      }
    }
    let i = 0, j = 0;
    while (i < am.length || j < bm.length) {
      if (i < am.length && j < bm.length && am[i] === bm[j]) { out.push({ op: "same", text: am[i]! }); i++; j++; }
      else if (j < bm.length && (i === am.length || lcs[i * w + j + 1]! >= lcs[(i + 1) * w + j]!)) out.push({ op: "add", text: bm[j++]! });
      else out.push({ op: "del", text: am[i++]! });
    }
  }
  out.push(...a.slice(a.length - suf).map((text): DiffLine => ({ op: "same", text })));
  return out;
}
