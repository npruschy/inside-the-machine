// Accessibility (WCAG 2.1 A/AA) checked with axe-core on every workspace, plus keyboard-only operation.
import axe from "axe-core";
import { expect, test, type Page } from "@playwright/test";
import { command, compileAndExplore, openDetail, currentStep, openMenu, ready, setMode, setSource } from "./helpers";

const SRC = `#include <stdlib.h>
int sq(int x) { return x * x; }
int main(void) {
    int *p = malloc(8);
    p[0] = sq(3);
    free(p);
    return 0;
}
`;

async function violations(page: Page, context: string) {
  // axe measures contrast in the current animation frame. Panels fade in and the welcome art loops, so check the
  // resting state: finish the entrance animations and hold the looping ones at their first frame.
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      if (a.effect?.getComputedTiming().iterations === Infinity) { a.pause(); a.currentTime = 0; }
      else a.finish();
    }
  });
  // The app has no frames. Run axe in the page under test so a second tab cannot change its focus.
  await page.evaluate(axe.source);
  const result = await page.evaluate(() => window.axe.run({
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    resultTypes: ["violations"],
  }));
  return result.violations.map((v) => `${context}: ${v.id} (${v.impact}) ${v.help} — ${v.nodes.slice(0, 3).map((n) => [n.target.join(" "), n.failureSummary].filter(Boolean).join(": ")).join(" | ")}`);
}

test("no WCAG A/AA violations in the 2D debugger, the compiler view, the 3D world and the welcome", async ({ page }) => {
  test.slow();
  const found: string[] = [];
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  for (let i = 0; i < 5; i++) await command(page, "step-instr");
  found.push(...await violations(page, "2D"));

  await page.locator("input[name=workspace][value=compiler]").check();
  await page.getByRole("tab", { name: /AST/ }).click();
  found.push(...await violations(page, "compiler/AST"));
  await page.getByRole("tab", { name: /Loading/ }).click();
  found.push(...await violations(page, "compiler/load"));

  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  await command(page, "mark");
  await command(page, "step-instr");
  found.push(...await violations(page, "3D"));

  const fresh = await page.context().browser()!.newContext();
  const p2 = await fresh.newPage();
  await p2.goto(page.url());
  await expect(p2.getByRole("dialog")).toBeVisible();
  found.push(...await violations(p2, "welcome"));
  await fresh.close();
  expect(found).toEqual([]);
});

test("everything can be done with the keyboard: compile, step, back, choose a camera view and an inspected element", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("story-next")).toBeEnabled({ timeout: 120_000 });
  await page.locator('input[name="workspace"][value="debugger"]').check();
  await expect(page.getByTestId("step")).toBeVisible();
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.getByTestId("world").evaluate((el) => { el.tabIndex = -1; el.focus(); });
  await openMenu(page, "more-menu");
  await page.getByLabel(/step through the C library/i).check();
  await page.getByTestId("more-menu").locator("summary").click();
  await page.getByTestId("world").evaluate((el) => { el.tabIndex = -1; el.focus(); });
  const s0 = await currentStep(page);
  const player = page.getByRole("toolbar", { name: "Playback controls" });
  const waitForStep = () => expect.poll(() => currentStep(page), { timeout: 60_000 });
  const waitForPlayer = () => expect(player).toHaveAttribute("data-idle", "true", { timeout: 60_000 });
  await page.keyboard.press("F11");
  await waitForStep().toBe(s0 + 1);
  await waitForPlayer();
  await page.keyboard.press("Shift+F11");
  await waitForStep().toBe(s0);
  await waitForPlayer();
  await page.keyboard.press("F10");
  await waitForStep().toBeGreaterThan(s0 + 1);
  await waitForPlayer();
  // Camera views with the number keys; the free view is not selected by keys.
  await page.keyboard.press("6");
  await expect(page.getByTestId("world")).toHaveAttribute("data-camera", "stack");
  await openMenu(page, "world-menu");
  await page.keyboard.press("c");
  await expect(page.getByLabel(/Follow the instruction/)).toBeChecked();
  await page.keyboard.press("c");
  await expect(page.getByLabel(/Follow the instruction/)).not.toBeChecked();
  await openDetail(page);
  // Inspector element chosen from the keyboard (no mouse needed to reach any 3D object).
  await page.getByLabel("Inspected element").selectOption("unit:alu");
  await expect(page.locator("[data-panel=inspector]")).toContainText("Does the arithmetic");
  // The timeline range is a native slider: arrows move one step.
  const range = page.getByLabel("Execution timeline");
  await range.focus();
  const before = await currentStep(page);
  await range.press("ArrowLeft");
  await waitForStep().toBe(before - 1);
  // The code panel divider is operable by keyboard too.
  await page.getByRole("separator", { name: "Width of the code panel" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("separator", { name: "Width of the code panel" })).toHaveAttribute("aria-valuenow", "344");
});

test("reduced motion: no animated playback, the final state is shown at once and the page says so in text", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await ready(page, { mode: "intermediate" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.locator(".speed select").selectOption({ label: "Speed: Slow" });
  for (let i = 0; i < 3; i++) await command(page, "step-instr");
  // With motion allowed, a slow step spreads its animations over seconds; here they all start and end at 0 ms.
  await openDetail(page);
  await setMode(page, "advanced");
  await page.locator("[data-panel=inspector] summary", { hasText: "Animation log" }).click();
  const entries = await page.locator(".anim-log li").allTextContents();
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.slice(-5).every((l) => /@ 0 ms$/.test(l))).toBe(true);
  // The explanation is available as text regardless of the animation.
  await expect(page.getByTestId("strip-explain")).not.toBeEmpty();
  await ctx.close();
});
