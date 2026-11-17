import { expect, test, type Page } from "@playwright/test";
import { compileAndExplore, ready, setSource } from "./helpers";

/** 2^45 copies of an expression via 45 nested macros: the expansion exhausts the compiler's 1 GiB in about a second. */
const lines = ["#define A0 1"];
for (let i = 1; i <= 45; i++) lines.push(`#define A${i} (A${i - 1}+A${i - 1})`);
const MACRO_BOMB = `${lines.join("\n")}\nint x = A45;\nint main(void) { return x; }\n`;
const OK = '#include <stdio.h>\nint main(void) { printf("still alive\\n"); return 0; }\n';
/** A valid program that takes clearly longer than 200 ms to compile. */
const SLOW = Array.from({ length: 400 }, (_, i) => `int f${i}(int x) { int s = 0; for (int k = 0; k < x; k++) s += k * ${i}; return s; }`).join("\n") + "\nint main(void) { return 0; }\n";

/** Longest gap between animation frames over `ms`: a blocked main thread shows up here. */
const worstFrameGap = (page: Page, ms: number) => page.evaluate((duration) => new Promise<number>((resolve) => {
  const start = performance.now();
  let last = start, worst = 0;
  const tick = () => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
    if (now - start < duration) requestAnimationFrame(tick); else resolve(worst);
  };
  requestAnimationFrame(tick);
}), ms);

test("a runaway macro expansion stops with a clear message without blocking the tab, and the compiler recovers", async ({ page }) => {
  await ready(page);
  await setSource(page, MACRO_BOMB);
  await page.locator("#compile").click();
  expect(await worstFrameGap(page, 1_500), "main thread was blocked").toBeLessThan(1_000);
  await expect(page.locator("[data-panel=compiler]")).toContainText("ran out of memory", { timeout: 60_000 });
  await expect(page.locator("#elf")).not.toHaveAttribute("data-elf-b64", /.+/);
  await setSource(page, OK);
  await compileAndExplore(page);
  await expect(page.locator("#status")).toContainText("Compiled");
});

test("the time watchdog terminates a compilation that exceeds the limit, and the compiler restarts", async ({ page }) => {
  await ready(page, { timeoutMs: 200 });
  await setSource(page, SLOW);
  await page.locator("#compile").click();
  await expect(page.locator("[data-panel=compiler]")).toContainText("exceeded the maximum time", { timeout: 30_000 });
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 120_000 });
});

test("Cancel stops a compilation immediately and the compiler comes back", async ({ page }) => {
  await ready(page);
  await setSource(page, SLOW);
  await page.locator("#compile").click();
  await expect(page.locator("#cancel")).toBeEnabled();
  await page.locator("#cancel").click();
  await expect(page.locator("[data-panel=compiler]")).toContainText("cancelled");
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 120_000 });
});

test("all compiler stages are produced and summarised", async ({ page }) => {
  await ready(page, { mode: "advanced" });
  await setSource(page, OK);
  await compileAndExplore(page);
  const stages = await page.getByTestId("stages").textContent();
  expect(stages).toMatch(/\d+ tokens/);
  expect(stages).toMatch(/AST: 1 user declarations/);
  expect(stages).toMatch(/LLVM IR: \d+ lines/);
  expect(stages).toMatch(/Debug info: 1 functions/);
  expect(stages).toMatch(/Memory map: null-page, text/);
});
