// The UI and the visualisation must work for any program: they may not know the example programs. This test
// fails if the name of any corpus program, or a function defined only by corpus programs, appears in their code.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./support";

const SCANNED = ["apps/web/src", "apps/web/index.html", "packages/viz/src"];

function files(p: string): string[] {
  const abs = path.join(ROOT, p);
  if (fs.statSync(abs).isFile()) return [abs];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(p, e.name)) : [path.join(abs, e.name)]));
}

/** Functions the corpus programs define (not libc names they merely call). */
function corpusFunctions(): Set<string> {
  const names = new Set<string>();
  for (const dir of fs.readdirSync(path.join(ROOT, "corpus"))) {
    const src = fs.readFileSync(path.join(ROOT, "corpus", dir, "main.c"), "utf8");
    for (const m of src.matchAll(/^(?:static\s+)?(?:inline\s+)?(?:const\s+)?(?:struct\s+)?\w+[\s*]+(\w+)\s*\([^;{]*\)\s*\{/gm)) if (m[1] !== "main") names.add(m[1]!);
  }
  return names;
}

describe("UI is decoupled from the example programs", () => {
  const programs = fs.readdirSync(path.join(ROOT, "corpus"));
  const sources = SCANNED.flatMap(files).map((f) => ({ f: path.relative(ROOT, f), text: fs.readFileSync(f, "utf8") }));

  it("scans a non-trivial amount of code", () => {
    expect(programs.length).toBeGreaterThan(40);
    expect(sources.length).toBeGreaterThan(15);
  });

  it("no corpus program name appears in packages/viz or apps/web", () => {
    const hits = sources.flatMap(({ f, text }) => programs.filter((p) => new RegExp(`\\b${p}\\b`, "i").test(text)).map((p) => `${f}: ${p}`));
    expect(hits).toEqual([]);
  });

  it("no distinctive function defined by a corpus program appears there either", () => {
    // Generic words (push, height, reverse...) are legitimate identifiers anywhere; compound names are not.
    const fns = [...corpusFunctions()].filter((n) => n.includes("_") || /[a-z][A-Z]/.test(n));
    expect(fns.length).toBeGreaterThanOrEqual(4);
    const hits = sources.flatMap(({ f, text }) => fns.filter((n) => new RegExp(`\\b${n}\\b`).test(text)).map((n) => `${f}: ${n}`));
    expect(hits).toEqual([]);
  });
});
