// Moving on the timeline while the program waits for input must not break the replay once the input arrives.
import { describe, expect, it } from "vitest";
import { TraceSession } from "../../packages/trace/src/index";
import { compile } from "./support";

const SRC = `#include <stdio.h>
int main(void) {
    int n = 0;
    scanf("%d", &n);
    printf("%d\\n", n * 2);
    return 0;
}
`;

async function waiting(): Promise<{ s: TraceSession; wait: number }> {
  const built = await compile(SRC);
  expect(built.ok, built.rawLog).toBe(true);
  const s = new TraceSession(built.elf!, {}, { checkpointInterval: 20_000, windowRadius: 20_000 });
  expect(s.extend()).toBe("waiting-input");
  return { s, wait: s.frontier };
}

describe("timeline moves while the program waits for input", () => {
  it("after going back and returning to the wait, typing the input lets every later step be replayed", async () => {
    const { s, wait } = await waiting();
    s.seek(100);
    s.seek(wait);
    s.feedInput(new TextEncoder().encode("21\n"));
    expect(s.extend()).toBe("exited");
    const end = s.frontier;
    for (const step of [100, end, 50, wait + 1, wait + 40, end, wait, end - 1]) {
      s.seek(step);
      expect(s.machine.cpu.steps).toBe(step);
    }
    expect(s.outputAt(end)).toContain("42");
  });

  it("going back while waiting and typing without returning to the wait also replays", async () => {
    const { s, wait } = await waiting();
    s.seek(10);
    s.feedInput(new TextEncoder().encode("5\n"));
    expect(s.extend()).toBe("exited");
    s.seek(wait + 3);
    expect(s.machine.cpu.steps).toBe(wait + 3);
    s.seek(s.frontier);
    expect(s.machine.cpu.steps).toBe(s.frontier);
  });
  it("reconstructs the original boundaries after separate short reads and EOF", async () => {
    const built = await compile(`
long read(int fd, void *buf, unsigned len) {
  register long a7 asm("a7") = 63;
  register long a0 asm("a0") = fd;
  register void *a1 asm("a1") = buf;
  register unsigned a2 asm("a2") = len;
  asm volatile("ecall" : "+r"(a0) : "r"(a1), "r"(a2), "r"(a7) : "memory");
  return a0;
}
int main(void) {
  unsigned char b[8];
  int x = read(0, b, 8), first = b[0];
  int y = read(0, b, 8), second = b[1];
  int z = read(0, b, 8);
  return x + 10*y + 100*z + first + second;
}`);
    expect(built.ok, built.rawLog).toBe(true);
    const s = new TraceSession(built.elf!, {}, { checkpointInterval: 100_000, windowRadius: 15 });
    expect(s.extend()).toBe("waiting-input");
    const first = s.frontier;
    s.feedInput([1]);
    expect(s.extend()).toBe("waiting-input");
    s.seek(0);
    s.feedInput([2, 3]);
    expect(s.extend()).toBe("waiting-input");
    s.closeInput();
    expect(s.extend()).toBe("exited");
    const end = s.frontier;
    expect(s.stateAt(end).exitCode).toBe(25);
    expect(s.getRecords(first, first + 1)[0]?.syscall?.result).toBe(1);
    s.seek(0);
    expect(s.stateAt(end).exitCode).toBe(25);
  });

});

it("stops event-heavy execution at its memory budget and preserves existing states", async () => {
  const built = await compile(`
int main(void) {
  for (;;) {
    register long number asm("a7") = 64;
    register long fd asm("a0") = 2;
    register const char *src asm("a1") = "x";
    register unsigned len asm("a2") = 1;
    asm volatile("ecall" : "+r"(fd) : "r"(src), "r"(len), "r"(number) : "memory");
  }
}`);
  expect(built.ok, built.rawLog).toBe(true);
  const limit = 24 * 1024 * 1024;
  const s = new TraceSession(built.elf!, {}, { checkpointInterval: 7, windowRadius: 500, memoryBudgetBytes: limit });
  expect(s.extend()).toBe("trapped");
  expect(s.stateAt(s.frontier).trap?.kind).toBe("trace-limit");
  expect(s.memoryUsage().total).toBeLessThan(limit);
  const half = Math.floor(s.frontier / 2);
  const original = s.hashAt(half);
  s.seek(0);
  expect(s.hashAt(half)).toBe(original);
  expect(s.stateAt(s.frontier).trap?.kind).toBe("trace-limit");
  expect(s.outputAt(half, 2)).toContain("x");
});
