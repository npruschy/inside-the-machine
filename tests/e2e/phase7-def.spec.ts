// Phase 7 deliverables D-F: timeline, reversible navigation, memory and variables in 3D, comparison of states,
// 2D <-> 3D selection, the wireframe layout (instruction strip, resizable code panel) and the welcome.
import { expect, test, type Page } from "@playwright/test";
import { command, compileAndExplore, currentStep, openDetail, openMenu, ready, setMode, setSource, skipWelcome } from "./helpers";

const SRC = `#include <stdlib.h>
int sq(int x) {
    return x * x;
}
int main(void) {
    int total = 0;
    int *p = malloc(8);
    p[0] = sq(3);
    p[1] = sq(4);
    total = p[0] + p[1];
    free(p);
    return total - 25;
}
`;

async function world(page: Page, mode: "beginner" | "intermediate" | "advanced" = "advanced") {
  await ready(page, { mode });
  await setSource(page, SRC);
  await compileAndExplore(page);
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await openDetail(page);
}

test("timeline: markers for the whole recording, jumps to calls and errors, valid controls", async ({ page }) => {
  await world(page);
  // Nothing recorded beyond the start yet: run to the end at full speed, then the whole run is on the timeline.
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  await command(page, "run");
  await expect(page.getByTestId("emu-status")).toHaveText("Program finished");
  await expect(page.locator("[data-cmd=run]")).toBeDisabled();
  await expect(page.locator("[data-cmd=forward]")).toBeDisabled();
  await expect(page.locator("[data-cmd=back]")).toBeEnabled();
  const end = await currentStep(page);
  const text = await page.getByTestId("timeline").locator(".sr-only").textContent();
  expect(text).toMatch(/calls/);
  expect(Number(/(\d+) calls/.exec(text!)![1])).toBeGreaterThanOrEqual(3); // malloc, sq, sq, free...
  expect(Number(/(\d+) system calls/.exec(text!)![1])).toBeGreaterThanOrEqual(1);

  // Jump to the previous call: the step moves back and the state is restored.
  await openMenu(page, "more-menu");
  await page.locator("[aria-label='Marker type']").selectOption("call");
  await command(page, "marker-prev");
  expect(await currentStep(page)).toBeLessThan(end);
  await expect(page.getByTestId("emu-status")).toHaveText("Paused");
  await expect(page.locator("[data-cmd=run]")).toBeEnabled();

  // The range input drives the same navigation.
  await page.getByLabel("Execution timeline").fill("10");
  await expect.poll(() => currentStep(page)).toBe(10);
  await command(page, "reset");
  await expect(page.locator("[data-cmd=back]")).toBeEnabled();
  // At step 0 nothing can go back.
  await page.getByLabel("Execution timeline").fill("0");
  await expect.poll(() => currentStep(page)).toBe(0);
  await expect(page.locator("[data-cmd=back]")).toBeDisabled();
  await expect(page.locator("[data-cmd=reset]")).toBeDisabled();
});

test("mark a step, run on, go back to it, and compare the two states", async ({ page }) => {
  await world(page);
  const stepLine = async (n: number) => { for (let i = 0; i < n; i++) await command(page, "step-line"); };
  await stepLine(1); // entered main
  await command(page, "mark");
  const marked = await currentStep(page);
  await expect(page.locator("[data-cmd=goto-mark]")).toContainText(String(marked));
  await stepLine(3); // past malloc and p[0] = sq(3)
  const compare = page.locator("details.compare");
  await expect(compare).toContainText(`Step ${marked} ↔ step`);
  await expect(compare).toContainText("Registers that differ");
  await expect(compare.locator(".diff-table tr").first()).toBeVisible();
  await expect(compare).toContainText(/Heap: 1 blocks allocated/);
  // Back to a point: with no breakpoints the mark is the point.
  await command(page, "back-point");
  expect(await currentStep(page)).toBe(marked);
  await expect(compare).toContainText("None."); // same state: no register differs
});

test("variables: select in 2D, see the address in 3D and in the inspector; pointers resolve to heap blocks", async ({ page }) => {
  await world(page);
  for (let i = 0; i < 5; i++) await command(page, "step-line"); // p = malloc(8) and p[0] = sq(3) done
  // Variables live in the 2D stack panel of the debugger view; select there, inspect in the world.
  await page.locator("input[name=workspace][value=debugger]").check();
  await page.locator('[data-var="p"]').first().click();
  await expect(page.locator('[data-var="p"]').first()).toHaveClass(/selected/);
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  const inspector = page.locator("[data-panel=inspector]");
  await expect(inspector).toContainText("int * p");
  await expect(inspector).toContainText("inside a 8-byte heap block (+0)");
  await expect(inspector).toContainText("derived");
  await expect(inspector).toContainText("observed fact");
  await expect(inspector).toContainText("Accesses to this variable");
  await expect(inspector.getByText("Previous: step")).toBeVisible({ timeout: 10_000 });
  // The 2D memory panel follows the selection (same address).
  await page.locator("input[name=workspace][value=debugger]").check();
  await expect(page.locator("[data-panel=memory] input#mem-addr")).toBeVisible();
});

test("2D <-> 3D selection of registers, go to address, and zones nobody may access", async ({ page }) => {
  await world(page);
  await command(page, "step-line");
  // Register selected in the 2D list of the world's side column is the one shown by the inspector (and drawn selected in 3D).
  await page.locator('[data-reg="sp"]').click();
  await expect(page.locator("[data-panel=inspector]")).toContainText("sp");
  await expect(page.getByLabel("Inspected element")).toHaveValue("register:2");
  await expect(page.locator('[data-reg="sp"]')).toHaveClass(/selected/);
  // And from the inspector list back to 2D.
  await page.getByLabel("Inspected element").selectOption("register:10");
  await expect(page.locator('[data-reg="a0"]')).toHaveClass(/selected/);

  // Go to an address: the program's code page, then the null page (forbidden), then garbage.
  await openMenu(page, "world-menu");
  await page.locator("#goto-addr").fill("0x10000");
  await openMenu(page, "world-menu");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByTestId("goto-note")).toContainText("0x00010000 is in page 0x00010000 (text)");
  await expect(page.getByLabel("Inspected element")).toContainText("Page 0x00010000");
  await page.locator("#goto-addr").fill("0x10");
  await openMenu(page, "world-menu");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByTestId("goto-note")).toContainText("no-access zone");
  await expect(page.locator("[data-panel=inspector]")).toContainText("Null page");
  await page.locator("#goto-addr").fill("hola");
  await openMenu(page, "world-menu");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByTestId("goto-note")).toContainText("Type an address");
});

test("wireframe layout: instruction strip explains the real instruction; the code panel resizes, hides and remembers", async ({ page }) => {
  await world(page, "intermediate");
  const strip = page.getByTestId("strip");
  await expect(strip).toContainText("Current instruction");
  await expect(page.getByTestId("strip-explain")).toContainText(/The ALU|Stores|Reads|Jumps|Loads|Adds|Checks|Compares|Calls/);
  // Step until an arithmetic instruction is next: its explanation carries the real values.
  for (let i = 0; i < 60 && !/The ALU/.test((await page.getByTestId("strip-explain").textContent()) ?? ""); i++) await command(page, "step-instr");
  await expect(page.getByTestId("strip-explain")).toContainText(/The ALU \w+ [a-z0-9]+ \(-?\w+\)/);
  // The beginner mode words it generically.
  await setMode(page, "beginner");
  await expect(page.getByTestId("strip-explain")).toContainText(/The ALU .* (two registers|a register and a number)/);
  await setMode(page, "intermediate");

  const code = page.locator(".col.code");
  const w0 = (await code.boundingBox())!.width;
  const sep = page.getByRole("separator", { name: "Width of the code panel" });
  await sep.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(sep).toHaveAttribute("aria-valuenow", String(320 + 48));
  expect((await code.boundingBox())!.width).toBeGreaterThan(w0 + 40);
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect.poll(async () => (await code.boundingBox())?.width ?? 0).toBeLessThan(2);
  // The editor survives being hidden, and the layout is remembered across reloads.
  await page.reload();
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
  expect((await code.boundingBox())?.width ?? 0).toBeLessThan(2);
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect.poll(async () => (await code.boundingBox())?.width ?? 0).toBeGreaterThan(300);
});

test("landing: shown on the first visit, skippable, and the journey compiles and runs the example for real", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/");
  const landing = page.getByRole("dialog", { name: /come alive/ });
  await expect(landing).toBeVisible();
  await expect(landing).toContainText("Write C, compile it with LLVM");
  // Skippable with Escape, and not shown again.
  await page.keyboard.press("Escape");
  await expect(landing).toBeHidden();
  await page.reload();
  await expect(landing).toBeHidden();

  // A fresh visitor who starts the guided journey: real compilation, then the story, then the CPU.
  const fresh = await page.context().browser()!.newContext();
  const p2 = await fresh.newPage();
  await p2.goto(page.url());
  await expect(p2.getByRole("dialog")).toBeVisible();
  const start = p2.getByRole("button", { name: "Start the guided journey" });
  await expect(start).toBeEnabled({ timeout: 240_000 });
  await start.click();
  await expect(p2.getByTestId("chapter")).toHaveAttribute("data-chapter", "source");
  await expect(p2.getByTestId("story-next")).toBeEnabled({ timeout: 120_000 });
  await expect(p2.getByLabel("Level", { exact: true })).toHaveValue("beginner");
  for (const id of ["tokens", "ast", "ir", "opt", "asm", "machine", "load", "run"]) {
    await p2.getByTestId("story-next").click();
    await expect(p2.getByTestId("chapter")).toHaveAttribute("data-chapter", id);
  }
  await p2.getByTestId("run-on-cpu").click();
  await expect(p2.getByTestId("tour")).toContainText("This is the machine your program runs on");
  await expect(p2.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  const before = Number(/step (\d+)/.exec((await p2.getByTestId("step").textContent())!)![1]);
  await p2.getByRole("button", { name: "Run the first line of C" }).click();
  await expect(p2.getByTestId("tour")).toContainText("One line of C is several instructions");
  expect(Number(/step (\d+)/.exec((await p2.getByTestId("step").textContent())!)![1])).toBeGreaterThan(before);
  await p2.getByRole("button", { name: "Run one instruction" }).click();
  await expect(p2.getByTestId("tour")).toContainText("One more.");
  await p2.getByRole("button", { name: "Close the tour" }).click();
  await expect(p2.getByTestId("tour")).toBeHidden();
  await fresh.close();
  expect(errors).toEqual([]);
});

test("the example cards compile and run: the keyboard example waits for input", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Reading a number from the keyboard/ }).click({ timeout: 240_000 });
  await expect(page.getByTestId("story-next")).toBeEnabled({ timeout: 120_000 });
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
  await expect(page.locator(".cm-content")).toContainText("scanf");
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  await page.locator("[data-cmd=run]").click();
  await expect(page.locator("#stdin")).toBeVisible({ timeout: 60_000 });
  await page.locator("#stdin").fill("21");
  await page.locator("#stdin").press("Enter");
  await expect(page.getByTestId("stdout")).toContainText("Twice that is 42", { timeout: 60_000 });
});

test("skipping the landing keeps the rest of the app usable", async ({ page }) => {
  await skipWelcome(page);
  await page.goto("/");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
});
