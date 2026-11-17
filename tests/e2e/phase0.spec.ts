import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { verifyElf } from "../../packages/toolchain/src/verifier";
import { compileAndExplore, ready, setSource } from "./helpers";

/** A C program generated at run time, so it cannot be present in the repository. */
function generateProgram(): { source: string; seed: number } {
  const seed = Math.floor(Math.random() * 1_000_000) + 1000;
  const k = (seed % 97) + 3;
  const source = `#include <stdio.h>
#include <stdlib.h>
static int mix(int x) { return x * ${k} + x / 3 - (x % 7); }
int main(void) {
  int *v = malloc(8 * sizeof(int));
  for (int i = 0; i < 8; i++) v[i] = mix(i + ${seed});
  long total = 0;
  for (int i = 0; i < 8; i++) total += v[i];
  double avg = (double)total / 8.0;
  printf("seed=${seed} total=%ld avg=%f\\n", total, avg);
  free(v);
  return 0;
}
`;
  return { source, seed };
}

test("compiles a freshly generated C program to a valid RV32IM ELF with no network traffic after load", async ({ page }, info) => {
  const requests: { url: string; method: string; phase: "load" | "session" }[] = [];
  let phase: "load" | "session" = "load";
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), phase }));

  await ready(page, { mode: "advanced" });
  const loadMs = Number(await page.locator("#elf").getAttribute("data-load-ms"));

  phase = "session";
  const { source } = generateProgram();
  await setSource(page, source);
  await compileAndExplore(page);
  await expect(page.locator("#status")).toContainText("Compiled");

  // Compile a second, different program in the same session.
  await setSource(page, generateProgram().source);
  await compileAndExplore(page);
  await expect(page.locator("#status")).toContainText("Compiled");

  const sessionRequests = requests.filter((r) => r.phase === "session");
  expect(sessionRequests, `unexpected requests after load: ${JSON.stringify(sessionRequests)}`).toEqual([]);

  const origin = new URL(page.url()).origin;
  for (const r of requests) {
    expect(new URL(r.url).origin, `external request: ${r.url}`).toBe(origin);
    expect(r.method).toBe("GET");
  }

  const b64 = await page.locator("#elf").getAttribute("data-elf-b64");
  expect(b64).toBeTruthy();
  const elf = new Uint8Array(Buffer.from(b64!, "base64"));
  const report = verifyElf(elf);
  expect(report.violations).toEqual([]);
  expect(report.ok).toBe(true);
  expect(report.arch).toMatch(/^rv32i/);
  expect(await page.getByTestId("verify").textContent()).toContain("OK");
  expect(await page.getByTestId("objdump").textContent()).toContain("<main>");

  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(`test-results/phase0-${info.project.name}.elf`, elf);
  const timings = JSON.parse((await page.locator("#elf").getAttribute("data-timings"))!);
  const mem = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null);
  fs.writeFileSync(`test-results/phase0-${info.project.name}.json`, JSON.stringify({ loadMs, timings, usedJSHeapSize: mem, elfBytes: elf.length, requestsTotal: requests.length }, null, 2));
});

test("a C syntax error is reported as a diagnostic, not a hang or a fake result", async ({ page }) => {
  await ready(page);
  await setSource(page, "int main(void) { return 1 +; }\n");
  await compileAndExplore(page, false);
  await expect(page.locator("#status")).toContainText("The compile stage failed");
  await expect(page.getByTestId("compiler-log")).toContainText("error");
  // The diagnostic is also shown inline, on the line the compiler reported.
  await expect(page.locator(".cm-lintRange-error")).toHaveCount(1);
  expect(await page.locator("#elf").getAttribute("data-elf-b64")).toBeNull();
});
