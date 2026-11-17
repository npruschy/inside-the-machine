// Tests of the libc adaptation layer (build/sysroot/runtime): stdio wiring, printf/scanf formats,
// malloc/free/realloc under stress, exhausted heap, and libm accuracy.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compile, execute } from "./support";

/** Compiles `source` on the host and returns its stdout: the independent reference. */
function hostRun(source: string, stdin = ""): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "itm-host-"));
  try {
    const file = path.join(dir, "t.c");
    const executable = path.join(dir, "t");
    fs.writeFileSync(file, source);
    const options = { encoding: "utf8" as const, env: { ...process.env, LC_ALL: "C" }, timeout: 30_000 };
    const cc = spawnSync("clang", ["-O0", "-w", file, "-o", executable], options);
    if (cc.error) throw cc.error;
    if (cc.status !== 0) throw new Error("Host Clang failed: " + cc.stderr);
    const run = spawnSync(executable, [], { ...options, input: stdin });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error("Host reference failed: " + run.stderr);
    return run.stdout;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function guestRun(source: string, stdin = "", maxSteps = 200_000_000) {
  const built = await compile(source);
  expect(built.ok, built.rawLog + built.explanations.join("\n")).toBe(true);
  return execute(built.elf!, { stdin, machine: { maxSteps } });
}

describe("printf", () => {
  const cases: [string, string][] = [
    ["%d", "-123"], ["%5d", "42"], ["%-5d|", "42"], ["%05d", "-42"], ["%+d", "7"], ["% d", "7"], ["%i", "0"],
    ["%u", "4294967295u"], ["%x", "3735928559u"], ["%X", "3735928559u"], ["%#x", "255"], ["%#o", "8"], ["%o", "511"],
    ["%c", "65"], ["%5c|", "66"], ["%s", '"hello"'], ["%10s|", '"hi"'], ["%-10s|", '"hi"'], ["%.2s", '"abcdef"'],
    ["%ld", "2147483647L"], ["%lld", "-9223372036854775807LL"], ["%llu", "18446744073709551615ULL"], ["%llx", "0xabcdef0123456789ULL"],
    ["%hd", "(short)70000"], ["%hhu", "(unsigned char)300"], ["%zu", "(size_t)12345"],
    ["%f", "3.14159265358979"], ["%.0f", "0.5"], ["%.3f", "-2.0005"], ["%8.2f|", "3.14159"], ["%-8.2f|", "3.14159"],
    ["%f", "0.0"], ["%f", "-0.0"], ["%.10f", "1.0/3.0"], ["%f", "1e15"], ["%f", "123456789.987654321"],
    ["%e", "12345.6789"], ["%.2e", "0.000123456"], ["%E", "1e100"], ["%e", "0.0"],
    ["%g", "0.0001234"], ["%g", "123456789.0"], ["%g", "100000.0"], ["%g", "1e-5"], ["%.3g", "3.14159"], ["%g", "100.0"],
    ["%5.1f%%", "99.95"], ["%*d|", "6, 7"], ["%-*d|", "6, 7"], ["%.*f", "2, 3.14159"],
    ["%f", "(double)(1.0f/3.0f)"], ["%.15g", "2.0/3.0"], ["%.17g", "0.30000000000000004"], ["%.0f", "2.5"], ["%.0f", "0.5"],
  ];
  it("every format gives the same text as the host libc", async () => {
    const body = cases.map(([fmt, args]) => `  printf("${fmt.replace(/"/g, '\\"')}\\n", ${args});`).join("\n");
    const src = `#include <stdio.h>\n#include <stddef.h>\nint main(void) {\n${body}\n  return 0;\n}\n`;
    const want = hostRun(src).split("\n");
    const run = await guestRun(src);
    const got = run.stdout.split("\n");
    const diffs = cases.flatMap(([fmt, args], i) => (got[i] === want[i] ? [] : [`printf("${fmt}", ${args}): got ${JSON.stringify(got[i])}, host ${JSON.stringify(want[i])}`]));
    expect(diffs).toEqual([]);
    expect(got.length).toBe(want.length);
  });

  it("floating-point conversion is exact: digits beyond the 17th and exact ties match the host", async () => {
    const cases: [string, string][] = [
      ["%.17g", "0.1"], ["%.20f", "0.1"], ["%.25g", "0.1"], ["%.30f", "1.0/3.0"], ["%.20f", "2.0/3.0"],
      ["%.0f", "0.5"], ["%.0f", "1.5"], ["%.0f", "2.5"], ["%.0f", "3.5"], ["%.0f", "-2.5"], ["%.1f", "1.25"], ["%.1f", "1.35"],
      ["%.2f", "0.125"], ["%.2f", "0.375"], ["%.2f", "2.675"], ["%.3e", "1.0005"], ["%.0e", "2.5"], ["%.0e", "3.5"],
      ["%.60f", "0.1"], ["%.50e", "1.0/3.0"], ["%.1100f", "4.9406564584124654e-324"], ["%.770e", "4.9406564584124654e-324"],
      ["%f", "1e22"], ["%f", "1e23"], ["%.0f", "1.7976931348623157e308"], ["%.17g", "1e23"], ["%.30g", "123456789.987654321"],
      ["%g", "0.0001"], ["%g", "0.00001"], ["%g", "999999.5"], ["%g", "9999995.0"], ["%.3g", "0.0009995"],
      ["%.2f", "0.005"], ["%.2f", "0.015"], ["%.2f", "0.025"], ["%.2f", "-0.0049"], ["%.10f", "1e-11"], ["%.0f", "0.49999999999999994"],
      ["%e", "2.2250738585072014e-308"], ["%.20e", "9007199254740993.0"], ["%a", "1.0"],
    ];
    const body = cases.map(([fmt, args]) => `  printf("${fmt}\\n", ${args});`).join("\n");
    const src = `#include <stdio.h>\nint main(void) {\n${body}\n  return 0;\n}\n`;
    const want = hostRun(src).split("\n");
    const got = (await guestRun(src)).stdout.split("\n");
    const diffs = cases.flatMap(([fmt, args], i) => (got[i] === want[i] ? [] : [`printf("${fmt}", ${args}): got ${got[i]}, host ${want[i]}`]));
    expect(diffs).toEqual([]);
  });

  it("300 random doubles in 7 formats print exactly like the host", { timeout: 300_000 }, async () => {
    let state = 2026;
    const rnd = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0), state);
    const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
    const values: string[] = [];
    while (values.length < 300) {
      u32[0] = rnd(); u32[1] = rnd();
      if (Number.isFinite(f64[0]!)) values.push(`0x${u32[1]!.toString(16).padStart(8, "0")}${u32[0]!.toString(16).padStart(8, "0")}ULL`);
    }
    const formats = ["%.17g", "%.3e", "%g", "%.25e", "%.0f", "%.6f", "%.40g"];
    const src = `#include <stdio.h>
#include <stdint.h>
static const uint64_t V[] = { ${values.join(",")} };
int main(void) {
  for (int i = 0; i < ${values.length}; i++) {
    union { uint64_t u; double d; } c = { V[i] };
${formats.map((f) => `    printf("${f}\\n", c.d);`).join("\n")}
  }
  return 0;
}`;
    const want = hostRun(src).split("\n");
    const got = (await guestRun(src, "", 2_000_000_000)).stdout.split("\n");
    expect(got.length).toBe(want.length);
    const diffs = got.flatMap((g, i) => (g === want[i] ? [] : [`#${Math.floor(i / formats.length)} ${formats[i % formats.length]}: got ${g}, host ${want[i]}`]));
    expect(diffs.slice(0, 10)).toEqual([]);
  });

  it("inf and nan print like the host", async () => {
    const src = `#include <stdio.h>\nint main(void) { volatile double z = 0.0; double inf = 1.0 / z, nan = z / z;\n printf("%f %f %f\\n", inf, -inf, nan); printf("%e %g\\n", inf, nan); return 0; }\n`;
    const want = hostRun(src).toLowerCase();
    expect((await guestRun(src)).stdout.toLowerCase()).toBe(want);
  });

  it("stdout is line buffered, stderr is not, and both end up in order of their own stream", async () => {
    const run = await guestRun(`#include <stdio.h>\nint main(void) { fputs("out1\\n", stdout); fputs("err1\\n", stderr); printf("partial"); fprintf(stderr, "err2\\n"); printf(" done\\n"); return 0; }\n`);
    expect(run.stdout).toBe("out1\npartial done\n");
    expect(run.stderr).toBe("err1\nerr2\n");
  });

  it("buffered stdout is flushed at exit even without a newline", async () => {
    const run = await guestRun(`#include <stdio.h>\nint main(void) { printf("no newline"); return 0; }\n`);
    expect(run.stdout).toBe("no newline");
  });
});

describe("scanf", () => {
  const prog = `#include <stdio.h>
int main(void) {
  int a = 0, b = 0; unsigned x = 0; double f = 0; char s[16] = {0}, c = 0; char line[40] = {0};
  int r1 = scanf("%d %d", &a, &b);
  printf("%d %d %d\\n", r1, a, b);
  int r2 = scanf(" %x", &x);
  printf("%d %u\\n", r2, x);
  int r3 = scanf("%lf", &f);
  printf("%d %.3f\\n", r3, f);
  int r4 = scanf("%15s %c", s, &c);
  printf("%d %s %c\\n", r4, s, c);
  scanf("%*[ \\n]");
  int r5 = scanf("%39[^\\n]", line);
  printf("%d [%s]\\n", r5, line);
  int r6 = scanf("%d", &a);
  printf("%d\\n", r6);
  return 0;
}`;
  const inputs = [
    "12 -7\nff\n3.14159\nword Z\nthe whole line here\n",
    "5\n",           // second integer missing: partial match
    "x y\n",         // not a number at all
    "",              // immediate EOF
    "1 2\nzz\n",     // hex parse failure
  ];
  it.each(inputs)("matches the host for input %j", async (input) => {
    expect((await guestRun(prog, input)).stdout).toBe(hostRun(prog, input));
  });
});

describe("scanf leaves an invalid character in the input (regression for the picolibc float-scanf patch)", () => {
  const convs: [string, string][] = [["%d", "&d"], ["%u", "&u"], ["%x", "&u"], ["%o", "&u"], ["%f", "&g"], ["%lf", "&f"], ["%e", "&g"], ["%g", "&g"], ["%hhd", "&h"], ["%ld", "&l"]];
  it("after a failed conversion, getchar() still returns the offending character, like the host", async () => {
    for (const [cv, arg] of convs) {
      const src = `#include <stdio.h>\nint main(void) { int d; unsigned u; double f; float g; signed char h; long l; int r = scanf("${cv}", ${arg}); int n = getchar(); printf("%d[%c]", r, n); return 0; }\n`;
      expect((await guestRun(src, "pqr\n")).stdout, cv).toBe(hostRun(src, "pqr\n"));
    }
  });
});

describe("malloc / free / realloc", () => {
  it("survives thousands of random operations with content checks", { timeout: 180_000 }, async () => {
    const src = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define SLOTS 64
static unsigned state = 12345;
static unsigned rnd(void) { state = state * 1664525u + 1013904223u; return state >> 8; }
struct slot { unsigned char *p; unsigned n; unsigned char tag; };
static void fill(struct slot *s) { for (unsigned i = 0; i < s->n; i++) s->p[i] = (unsigned char)(s->tag + i); }
static int check(const struct slot *s, unsigned n) { for (unsigned i = 0; i < n; i++) if (s->p[i] != (unsigned char)(s->tag + i)) return 0; return 1; }
int main(void) {
  struct slot slots[SLOTS]; memset(slots, 0, sizeof slots);
  int allocs = 0, frees = 0, reallocs = 0, bad = 0;
  for (int op = 0; op < 6000; op++) {
    struct slot *s = &slots[rnd() % SLOTS];
    unsigned kind = rnd() % 3, size = 1 + rnd() % 700;
    if (!s->p) { s->p = malloc(size); if (!s->p) { bad++; continue; } s->n = size; s->tag = (unsigned char)rnd(); fill(s); allocs++; }
    else if (kind == 0) { if (!check(s, s->n)) bad++; free(s->p); s->p = 0; frees++; }
    else { if (!check(s, s->n)) bad++; unsigned keep = size < s->n ? size : s->n; unsigned char *q = realloc(s->p, size); if (!q) { bad++; continue; } s->p = q; if (!check(s, keep)) bad++; s->n = size; fill(s); reallocs++; }
  }
  for (int i = 0; i < SLOTS; i++) if (slots[i].p) { if (!check(&slots[i], slots[i].n)) bad++; free(slots[i].p); }
  printf("bad=%d allocs>0:%d frees>0:%d reallocs>0:%d\\n", bad, allocs > 0, frees > 0, reallocs > 0);
  return 0;
}`;
    expect((await guestRun(src)).stdout).toBe("bad=0 allocs>0:1 frees>0:1 reallocs>0:1\n");
  });

  it("calloc zeroes, realloc preserves, free(NULL) is harmless", async () => {
    const src = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(void) {
  unsigned char *a = calloc(100, 1); int z = 0; for (int i = 0; i < 100; i++) z += a[i] == 0;
  memset(a, 7, 100); a = realloc(a, 5000); int k = 0; for (int i = 0; i < 100; i++) k += a[i] == 7;
  a = realloc(a, 10); int k2 = 0; for (int i = 0; i < 10; i++) k2 += a[i] == 7;
  free(a); free(NULL);
  printf("%d %d %d\\n", z, k, k2);
  return 0;
}`;
    expect((await guestRun(src)).stdout).toBe("100 100 10\n");
  });

  it("an impossible request returns NULL immediately instead of hanging", async () => {
    const run = await guestRun(`#include <stdio.h>\n#include <stdlib.h>\nint main(void) { void *p = malloc(0x7ffffff0u); void *q = calloc(100000, 100000); printf("%d %d\\n", p == NULL, q == NULL); void *ok = malloc(100); printf("%d\\n", ok != NULL); return 0; }\n`, "", 5_000_000);
    expect(run.stop).toBe("exited");
    expect(run.stdout).toBe("1 1\n1\n");
  });

  it("an exhausted heap returns NULL and the allocator keeps working afterwards", async () => {
    const run = await guestRun(`#include <stdio.h>\n#include <stdlib.h>\nint main(void) { void *last = 0; int n = 0; for (;;) { void *p = malloc(1 << 20); if (!p) break; last = p; n++; } printf("blocks>8:%d\\n", n > 8); free(last); void *again = malloc(1 << 19); printf("reuse:%d\\n", again != NULL); return 0; }\n`);
    expect(run.stop).toBe("exited");
    expect(run.stdout).toBe("blocks>8:1\nreuse:1\n");
  });
});

describe("libm accuracy (software math.h)", () => {
  const inputs = [0.1, 0.5, 1, 1.5, 2, 3.14159265358979, 10, 100.5, 1e-3, 0.7853981633974483];
  const funcs: [string, (x: number) => number][] = [
    ["sqrt", Math.sqrt], ["sin", Math.sin], ["cos", Math.cos], ["tan", Math.tan], ["atan", Math.atan], ["exp", Math.exp],
    ["log", Math.log], ["log10", Math.log10], ["floor", Math.floor], ["ceil", Math.ceil], ["fabs", Math.abs], ["tanh", Math.tanh], ["cbrt", Math.cbrt],
  ];
  const f64 = new Float64Array(1);
  const i64 = new BigInt64Array(f64.buffer);
  const ulpDiff = (a: number, b: number): number => {
    if (a === b) return 0;
    f64[0] = a; const x = i64[0]!;
    f64[0] = b; const y = i64[0]!;
    return Number(x > y ? x - y : y - x);
  };

  it("results are within 2 ulp of the host's libm (floor/ceil/fabs/sqrt must be exact)", async () => {
    const lit = (x: number) => (/[.e]/.test(String(x)) ? String(x) : `${x}.0`); // a double literal, never an int
    const lines = funcs.flatMap(([n]) => inputs.map((x) => `  printf("%s %.17g %.17g\\n", "${n}", ${lit(x)}, ${n}(${lit(x)}));`)).join("\n");
    const extra = `  printf("pow %.17g %.17g\\n", 2.0, pow(2.0, 10.0));\n  printf("pow2 %.17g\\n", pow(1.5, 2.5));\n  printf("atan2 %.17g\\n", atan2(1.0, -1.0));\n  printf("fmod %.17g\\n", fmod(10.5, 3.0));\n  printf("hypot %.17g\\n", hypot(3.0, 4.0));`;
    const run = await guestRun(`#include <stdio.h>\n#include <math.h>\nint main(void) {\n${lines}\n${extra}\n  return 0;\n}\n`);
    const out = run.stdout.trim().split("\n");
    let worst = 0;
    const table = new Map(funcs);
    for (const line of out) {
      const [name, a, b] = line.split(" ") as [string, string, string];
      const fn = table.get(name);
      if (!fn) continue;
      const got = Number(b), want = fn(Number(a));
      const u = ulpDiff(got, want);
      worst = Math.max(worst, u);
      if (["floor", "ceil", "fabs", "sqrt"].includes(name)) expect(got, `${name}(${a})`).toBe(want);
      expect(u, `${name}(${a}) = ${b}, host ${want}`).toBeLessThanOrEqual(2);
    }
    console.log(`libm worst error over ${out.length} samples: ${worst} ulp`);
    expect(Number(out.find((l) => l.startsWith("pow2"))!.split(" ")[1])).toBeCloseTo(Math.pow(1.5, 2.5), 12);
    expect(Number(out.find((l) => l.startsWith("pow "))!.split(" ")[2])).toBe(1024);
    expect(Number(out.find((l) => l.startsWith("atan2"))!.split(" ")[1])).toBeCloseTo(Math.atan2(1, -1), 14);
    expect(Number(out.find((l) => l.startsWith("fmod"))!.split(" ")[1])).toBe(1.5);
    expect(Number(out.find((l) => l.startsWith("hypot"))!.split(" ")[1])).toBe(5);
  });
});
