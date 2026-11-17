// Software floating point: float/double operations are calls to compiler-rt routines (__adddf3, ...).
// Results are compared bit by bit with IEEE 754 computed on the host (JS doubles; Math.fround for
// float, which is exactly rounded for + - * / because double has more than 2p+2 bits).
import { describe, expect, it } from "vitest";
import { compile, execute } from "./support";

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s);
}

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const bits64 = (x: number): bigint => ((f64[0] = x), u64[0]!);
const bits32 = (x: number): number => ((f32[0] = x), u32[0]!);
const fromBits64 = (b: bigint): number => ((u64[0] = b), f64[0]!);
const fromBits32 = (b: number): number => ((u32[0] = b), f32[0]!);

/** Operands: special values first, then random bit patterns that are not NaN. */
function doubles(n: number): number[] {
  const special = [0, -0, 1, -1, 0.5, 1.5, 3, 1e308, -1e308, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, Infinity, -Infinity, 0.1, 1 / 3, 123456789.123, 4503599627370496, 9007199254740994];
  const r = prng(12345);
  const out = [...special];
  while (out.length < n) {
    const v = fromBits64((BigInt(r()) << 32n) | BigInt(r()));
    if (!Number.isNaN(v)) out.push(v);
  }
  return out;
}

function floats(n: number): number[] {
  const special = [0, -0, 1, -1, 0.5, 1.5, 3, 3.4028234663852886e38, 1e-45, 1.1754943508222875e-38, Infinity, -Infinity, 0.1, 16777216, 16777217, 1e10];
  const r = prng(777);
  const out = special.map(Math.fround);
  while (out.length < n) {
    const v = fromBits32(r());
    if (!Number.isNaN(v)) out.push(v);
  }
  return out;
}

const hex64 = (b: bigint) => `0x${b.toString(16).padStart(16, "0")}ULL`;
const hex32 = (b: number) => `0x${b.toString(16).padStart(8, "0")}U`;

/** Canonical form for comparison: all NaNs are equal, everything else exact bits. */
const canon64 = (x: number) => (Number.isNaN(x) ? "nan" : bits64(x).toString(16));
const canon32 = (x: number) => (Number.isNaN(x) ? "nan" : bits32(x).toString(16));

async function run(source: string): Promise<string[]> {
  const built = await compile(source);
  expect(built.ok, built.rawLog + built.explanations.join("\n")).toBe(true);
  const r = execute(built.elf!, { machine: { maxSteps: 400_000_000 } });
  expect(r.stop, r.machine.cpu.trap?.explanation).toBe("exited");
  return r.stdout.trim().split("\n");
}

describe("double arithmetic matches IEEE 754 bit for bit", () => {
  const vals = doubles(60);
  const pairs: [number, number][] = [];
  const r = prng(99);
  for (let i = 0; i < 300; i++) pairs.push([vals[r() % vals.length]!, vals[r() % vals.length]!]);

  it("+ - * / and comparisons", async () => {
    const src = `#include <stdio.h>
#include <stdint.h>
static uint64_t bits(double x) { union { double d; uint64_t u; } c = { x }; return c.u; }
static double make(uint64_t b) { union { double d; uint64_t u; } c; c.u = b; return c.d; }
static const uint64_t A[] = { ${pairs.map((p) => hex64(bits64(p[0]))).join(",")} };
static const uint64_t B[] = { ${pairs.map((p) => hex64(bits64(p[1]))).join(",")} };
int main(void) {
  for (int i = 0; i < ${pairs.length}; i++) {
    double a = make(A[i]), b = make(B[i]);
    volatile double va = a, vb = b;
    printf("%llx %llx %llx %llx %d%d%d%d%d%d\\n", (unsigned long long)bits(va + vb), (unsigned long long)bits(va - vb),
           (unsigned long long)bits(va * vb), (unsigned long long)bits(va / vb),
           va < vb, va <= vb, va > vb, va >= vb, va == vb, va != vb);
  }
  return 0;
}`;
    const lines = await run(src);
    expect(lines.length).toBe(pairs.length);
    pairs.forEach(([a, b], i) => {
      const want = [a + b, a - b, a * b, a / b].map(canon64).join(" ") + " " + [a < b, a <= b, a > b, a >= b, a === b, a !== b].map((x) => (x ? 1 : 0)).join("");
      const got = lines[i]!.split(" ").map((t, k) => (k < 4 ? (isNaNBits64(t) ? "nan" : t) : t)).join(" ");
      expect(got, `pair ${i}: ${a} , ${b}`).toBe(want);
    });
  });

  it("conversions: int/unsigned/double and float/double", async () => {
    const ints = [0, 1, -1, 2147483647, -2147483648, 16777217, -16777217, 123456789, 1000000007];
    const src = `#include <stdio.h>
#include <stdint.h>
static uint64_t bits(double x) { union { double d; uint64_t u; } c = { x }; return c.u; }
static uint32_t bits32(float x) { union { float f; uint32_t u; } c = { x }; return c.u; }
int main(void) {
  int32_t I[] = { ${ints.join(",")} };
  for (int i = 0; i < ${ints.length}; i++) {
    volatile int32_t v = I[i];
    volatile uint32_t u = (uint32_t)v;
    printf("%llx %llx %x %x\\n", (unsigned long long)bits((double)v), (unsigned long long)bits((double)u), bits32((float)v), bits32((float)u));
  }
  static const double D[] = { 0.0, -0.0, 1.5, -1.5, 2.5, 1e10, 3.999999999, -3.999999999, 2147483647.0, -2147483648.0, 0.1, 1e300, 1e-300, 3.4028235e38, 1e39 };
  for (int i = 0; i < 15; i++) {
    volatile double d = D[i];
    int ok = d > -2147483649.0 && d < 2147483648.0;
    printf("%d %x\\n", ok ? (int)d : 0, bits32((float)d));
  }
  static const uint32_t F[] = { 0x3fc00000, 0xbfc00000, 0x7f7fffff, 0x00000001, 0x4b800000, 0x3dcccccd };
  for (int i = 0; i < 6; i++) {
    union { uint32_t u; float f; } c; c.u = F[i];
    volatile float f = c.f;
    printf("%llx\\n", (unsigned long long)bits((double)f));
  }
  return 0;
}`;
    const lines = await run(src);
    let k = 0;
    for (const v of ints) {
      const u = v >>> 0;
      const want = `${canon64(v)} ${canon64(u)} ${canon32(Math.fround(v))} ${canon32(Math.fround(u))}`;
      expect(lines[k++], `int ${v}`).toBe(want);
    }
    const D = [0, -0, 1.5, -1.5, 2.5, 1e10, 3.999999999, -3.999999999, 2147483647, -2147483648, 0.1, 1e300, 1e-300, 3.4028235e38, 1e39];
    for (const d of D) {
      const ok = d > -2147483649 && d < 2147483648;
      expect(lines[k++], `double ${d}`).toBe(`${ok ? Math.trunc(d) : 0} ${canon32(Math.fround(d))}`);
    }
    for (const b of [0x3fc00000, 0xbfc00000, 0x7f7fffff, 0x00000001, 0x4b800000, 0x3dcccccd]) {
      expect(lines[k++], `float bits ${b.toString(16)}`).toBe(canon64(fromBits32(b)));
    }
  });
});

function isNaNBits64(hex: string): boolean {
  const b = BigInt("0x" + hex);
  return ((b >> 52n) & 0x7ffn) === 0x7ffn && (b & 0xfffffffffffffn) !== 0n;
}
function isNaNBits32(hex: string): boolean {
  const b = parseInt(hex, 16);
  return ((b >>> 23) & 0xff) === 0xff && (b & 0x7fffff) !== 0;
}

describe("float arithmetic matches IEEE 754 bit for bit", () => {
  const vals = floats(50);
  const pairs: [number, number][] = [];
  const r = prng(4242);
  for (let i = 0; i < 300; i++) pairs.push([vals[r() % vals.length]!, vals[r() % vals.length]!]);

  it("+ - * / and comparisons", async () => {
    const src = `#include <stdio.h>
#include <stdint.h>
static uint32_t bits(float x) { union { float f; uint32_t u; } c = { x }; return c.u; }
static float make(uint32_t b) { union { float f; uint32_t u; } c; c.u = b; return c.f; }
static const uint32_t A[] = { ${pairs.map((p) => hex32(bits32(p[0]))).join(",")} };
static const uint32_t B[] = { ${pairs.map((p) => hex32(bits32(p[1]))).join(",")} };
int main(void) {
  for (int i = 0; i < ${pairs.length}; i++) {
    volatile float a = make(A[i]), b = make(B[i]);
    printf("%x %x %x %x %d%d%d%d%d%d\\n", bits(a + b), bits(a - b), bits(a * b), bits(a / b), a < b, a <= b, a > b, a >= b, a == b, a != b);
  }
  return 0;
}`;
    const lines = await run(src);
    expect(lines.length).toBe(pairs.length);
    pairs.forEach(([a, b], i) => {
      const f = Math.fround;
      const want = [f(a + b), f(a - b), f(a * b), f(a / b)].map(canon32).join(" ") + " " + [a < b, a <= b, a > b, a >= b, a === b, a !== b].map((x) => (x ? 1 : 0)).join("");
      const got = lines[i]!.split(" ").map((t, k) => (k < 4 ? (isNaNBits32(t) ? "nan" : t) : t)).join(" ");
      expect(got, `pair ${i}: ${a} , ${b}`).toBe(want);
    });
  });
});
