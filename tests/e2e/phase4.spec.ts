// Phase 4: the synchronised 2D debugger, driven like a student would (editor, buttons, gutter, keyboard).
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { command, compileAndExplore, currentStep, execLine, ready, register, setMode, setSource, variable } from "./helpers";

const corpus = (name: string, file = "main.c") => fs.readFileSync(path.join("corpus", name, file), "utf8");

/** Collects CSP violations and page errors for the whole test. */
async function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
  });
  return errors;
}

async function setSpeed(page: Page, label: "Slow" | "Normal" | "Fast" | "Maximum") {
  await page.locator(".speed select").selectOption({ label: `Speed: ${label}` });
}

/** Clicks the breakpoint gutter next to `line` (1-based). */
async function toggleBreakpoint(page: Page, line: number) {
  // The editor scrolls inside its panel: bring the line into view first, as a person would, then click its gutter.
  await page.locator(".cm-line").nth(line - 1).scrollIntoViewIfNeeded();
  const row = await page.locator(".cm-line").nth(line - 1).boundingBox();
  const gutter = await page.locator(".cm-bp-gutter").boundingBox();
  await page.mouse.click(gutter!.x + gutter!.width / 2, row!.y + row!.height / 2);
}

/** Runs to the end, typing the program's input line by line whenever it stops to wait for it. */
async function runToEnd(page: Page, input: string[]) {
  await setSpeed(page, "Maximum");
  await page.locator("[data-cmd=run]").click();
  const done = page.locator("[data-testid=exit], [data-testid=trap]");
  let sent = "";
  for (;;) {
    await expect(done.or(page.locator("#stdin"))).toBeVisible({ timeout: 120_000 });
    // Idle: not running any more (the run resumes on its own after each input).
    await expect(page.locator("[role=toolbar][data-idle=true]")).toBeVisible({ timeout: 120_000 });
    if (await done.isVisible()) return;
    const next = input.shift();
    if (next === undefined) {
      await page.getByRole("button", { name: "EOF" }).click();
      await expect(done).toBeVisible({ timeout: 120_000 });
      return;
    }
    await page.locator("#stdin").fill(next);
    await page.locator("#stdin").press("Enter");
    sent += next + "\n";
    await expect(page.getByText(`Input sent: ${JSON.stringify(sent)}`)).toBeVisible();
  }
}

for (const name of ["factorial", "linked_list", "structs", "scanf_ints", "string_reverse"]) {
  test(`corpus program ${name}: step forward and back, registers, variables and output`, async ({ page }) => {
    const errors = await watchErrors(page);
    await ready(page, { mode: "advanced" });
    await setSource(page, corpus(name));
    await compileAndExplore(page);
    const start = await currentStep(page);
    expect(await execLine(page)).toBeGreaterThan(0);

    // An instruction forward and back restores the step and every register.
    const regsBefore = await page.locator(".regs").textContent();
    await command(page, "step-instr");
    expect(await currentStep(page)).toBe(start + 1);
    await command(page, "back-instr");
    expect(await currentStep(page)).toBe(start);
    expect(await page.locator(".regs").textContent()).toBe(regsBefore);

    // Two lines forward and two back return to the same step (unless the program waits for input first).
    if (!fs.existsSync(path.join("corpus", name, "input.txt"))) {
      await command(page, "step-line");
      await command(page, "step-line");
      expect(await currentStep(page)).toBeGreaterThan(start);
      await command(page, "back-line");
      await command(page, "back-line");
      expect(await currentStep(page)).toBe(start);
    }

    const input = fs.existsSync(path.join("corpus", name, "input.txt")) ? corpus(name, "input.txt").split("\n").filter((l, i, a) => i < a.length - 1 || l !== "") : [];
    await runToEnd(page, input);
    await expect(page.getByTestId("stdout")).toHaveText(corpus(name, "expected.txt"));
    await expect(page.getByTestId("exit")).toContainText("exit code 0");
    expect(errors).toEqual([]);
  });
}

test("a trap is explained at the end of the run", async ({ page }) => {
  await ready(page);
  await setSource(page, corpus("null_deref"));
  await compileAndExplore(page);
  await runToEnd(page, []);
  await expect(page.getByTestId("trap")).toContainText(/0x0|nul/i);
});

/** A program generated at run time, so nothing in the app can know it. */
function generated() {
  const K = 3 + Math.floor(Math.random() * 40), M = 50 + Math.floor(Math.random() * 900), N = 3 + Math.floor(Math.random() * 4), S = 10 + Math.floor(Math.random() * 90);
  const source = `#include <stdio.h>
#include <stdlib.h>
struct acc { int sum; int count; };
static int weigh(int v, int k) {
    int w = v * ${K} + k;
    return w % ${M};
}
int main(void) {
    struct acc a = {0, 0};
    int *buf = malloc(${N} * sizeof(int));
    for (int i = 0; i < ${N}; i++) {
        buf[i] = weigh(i + ${S}, i);
        a.sum += buf[i];
        a.count++;
    }
    printf("sum=%d count=%d\\n", a.sum, a.count);
    free(buf);
    return 0;
}
`;
  const weigh = (v: number, k: number) => (v * K + k) % M;
  const values = Array.from({ length: N }, (_, i) => weigh(i + S, i));
  return { source, K, M, N, S, values, sum: values.reduce((a, b) => a + b, 0) };
}

test("a new program debugged end to end: breakpoints, step into/over/back, variables, registers, heap, output", async ({ page }) => {
  const errors = await watchErrors(page);
  const g = generated();
  await ready(page, { mode: "advanced" });
  await setSource(page, g.source);
  await compileAndExplore(page);
  expect(await execLine(page)).toBe(9);

  // Breakpoint inside weigh, run at full speed.
  await toggleBreakpoint(page, 6);
  await expect(page.locator(".cm-bp")).toHaveCount(1);
  await setSpeed(page, "Maximum");
  await command(page, "run");
  expect(await execLine(page)).toBe(6);
  await expect(page.locator(".frame").first()).toHaveAttribute("data-frame", "weigh");
  expect(await variable(page, "v")).toContain(`= ${g.S}`);
  expect(await variable(page, "k")).toContain("= 0");
  expect(await variable(page, "w")).toContain(`= ${g.S * g.K}`);

  // Leaving weigh: back on line 12 of main, a0 holds the return value.
  await command(page, "step-line");
  expect(await execLine(page)).toBe(12);
  await expect(page.locator(".frame").first()).toHaveAttribute("data-frame", "main");
  expect(await register(page, "a0")).toBe(`0x${g.values[0]!.toString(16).padStart(8, "0")}`);

  // Step over the rest of the iteration; the struct and the heap block are visible.
  await command(page, "step-over");
  expect(await execLine(page)).toBe(13);
  await command(page, "step-over");
  expect(await execLine(page)).toBe(14);
  expect(await variable(page, "a")).toContain("{ 2 elements }");
  await page.locator('.frame [data-var="a"] summary').click();
  expect(await variable(page, "a")).toContain(`sum = ${g.values[0]}`);
  await expect(page.locator(".blocks tr.live")).toHaveCount(1);
  await expect(page.locator(".blocks tr.live td").nth(1)).toHaveText(String(4 * g.N));

  // Second hit of the breakpoint: k = 1. Then back in time by lines: the previous iteration's values return.
  await command(page, "run");
  expect(await execLine(page)).toBe(6);
  expect(await variable(page, "k")).toContain("= 1");
  await command(page, "back-line");
  expect(await execLine(page)).toBe(5);
  await command(page, "back-line");
  expect(await execLine(page)).toBe(12);
  expect(await variable(page, "i")).toContain("= 1");
  await command(page, "back-line");
  await command(page, "back-line");
  expect(await variable(page, "i")).toContain("= 0");

  // Remove the breakpoint and run to the end.
  await toggleBreakpoint(page, 6);
  await expect(page.locator(".cm-bp")).toHaveCount(0);
  await command(page, "run");
  await expect(page.getByTestId("stdout")).toHaveText(`sum=${g.sum} count=${g.N}\n`);
  await expect(page.getByTestId("exit")).toContainText("exit code 0");
  await expect(page.locator(".blocks tr.freed")).toHaveCount(1);

  // Reset goes back to the first line, and the output disappears with time.
  await command(page, "reset");
  expect(await execLine(page)).toBe(9);
  await expect(page.getByTestId("stdout")).toHaveText("");
  expect(errors).toEqual([]);
});

test("cross-highlighting between C and assembly, keyboard stepping, and modes", async ({ page }) => {
  const g = generated();
  await ready(page, { mode: "advanced" });
  await setSource(page, g.source);
  await compileAndExplore(page);

  // Keyboard: F10 is "next line".
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("F10");
  await expect.poll(() => execLine(page)).toBe(10);

  // Clicking an instruction highlights its C line.
  const row = page.locator(".asm tbody tr").filter({ has: page.locator("td:nth-child(4)", { hasText: /^12$/ }) }).first();
  await row.click();
  await expect(page.locator(".cm-linked-line")).toHaveCount(1);
  const linked = await page.getByTestId("editor").evaluate((c) => Array.from(c.querySelectorAll(".cm-line")).indexOf(c.querySelector(".cm-linked-line")!) + 1);
  expect(linked).toBe(12);
  expect(await page.locator(".asm tr.linked").count()).toBeGreaterThan(1);

  // Clicking a C line of another function shows that function's instructions, linked to the line.
  await page.locator(".cm-line").nth(4).click();
  await expect(page.locator("[data-panel=assembly] h2")).toContainText("weigh");
  expect(await page.locator(".asm tr.linked").count()).toBeGreaterThan(0);
  for (const cell of await page.locator(".asm tr.linked td:nth-child(4)").allTextContents()) expect(cell).toBe("5");

  // The machine-code panel splits the next instruction into the fields of its format.
  const fields = await page.locator(".bits .field .mono").allTextContents();
  expect(fields.join("").length).toBe(32);

  // Modes only filter panels.
  await setMode(page, "beginner");
  await expect(page.locator("[data-panel=registers]")).toHaveCount(0);
  await expect(page.locator("[data-panel=assembly]")).toHaveCount(0);
  await expect(page.locator("[data-panel=stack]")).toHaveCount(1);
  await setMode(page, "advanced");
  await expect(page.locator("[data-panel=memory]")).toHaveCount(1);
  await expect(page.locator("[data-panel=machine]")).toHaveCount(1);
});

test("a program waiting for input pauses, and continues with what the user types", async ({ page }) => {
  await ready(page);
  await setSource(page, `#include <stdio.h>
int main(void) {
    int n = 0;
    printf("n? ");
    scanf("%d", &n);
    printf("doble=%d\\n", 2 * n);
    return 0;
}
`);
  await compileAndExplore(page);
  await setSpeed(page, "Maximum");
  await page.locator("[data-cmd=run]").click();
  await expect(page.locator("#stdin")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("stdout")).toHaveText("n? ");
  await page.locator("#stdin").fill("21");
  await page.locator("#stdin").press("Enter");
  await expect(page.getByTestId("exit")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("stdout")).toHaveText("n? doble=42\n");
});
