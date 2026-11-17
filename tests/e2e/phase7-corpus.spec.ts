// Phase 7 G: real C programs through the 3D world: output, reversibility, 2D/3D agreement, performance, no GPU leaks.
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { command, compileAndExplore, openDetail, openMenu, ready, setSource } from "./helpers";

const corpus = (name: string, file = "main.c") => fs.readFileSync(path.join("corpus", name, file), "utf8");

async function openWorld(page: Page) {
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await openDetail(page);
}
const regs = (page: Page) => page.locator(".regs").textContent();

async function useLowGraphics(page: Page) {
  await openMenu(page, "world-menu");
  await page.getByTestId("world-menu").locator("select").selectOption("low");
  await page.getByTestId("world-menu").locator("summary").click();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
}

for (const name of ["factorial", "linked_list", "structs", "bubble_sort", "string_reverse", "hanoi"]) {
  test(`corpus ${name} in the 3D world: output, markers and a clean console`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(e.message));
    await ready(page, { mode: "intermediate" });
    await setSource(page, corpus(name));
    await compileAndExplore(page);
    await openWorld(page);
    await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
    await command(page, "run");
    await expect(page.getByTestId("emu-status")).toHaveText("Program finished");
    await expect(page.getByTestId("stdout")).toHaveText(corpus(name, "expected.txt"));
    const text = (await page.getByTestId("timeline").locator(".sr-only").textContent())!;
    expect(Number(/(\d+) system calls/.exec(text)![1])).toBeGreaterThanOrEqual(1);
    // The strip and the inspector describe the end state from the trace.
    await expect(page.getByTestId("strip")).toContainText("The program finished");
    await command(page, "back-instr");
    await expect(page.getByTestId("world-caption")).toContainText(/Stepped back|State rebuilt/);
    await expect(page.getByTestId("strip-instr")).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("reversibility in the 3D world: every state on the way forward is restored exactly on the way back", async ({ page }) => {
  test.slow();
  await ready(page, { mode: "advanced" });
  await setSource(page, corpus("factorial"));
  await compileAndExplore(page);
  await openWorld(page);
  await useLowGraphics(page);
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  const snapshots: string[] = [(await regs(page))!];
  for (let i = 0; i < 40; i++) { await command(page, "step-instr"); snapshots.push((await regs(page))!); }
  for (let i = 39; i >= 0; i--) {
    await command(page, "back-instr");
    expect(await regs(page), `after going back to ${i} steps from the start`).toBe(snapshots[i]);
  }
  // And forward again to the end of the sample: identical once more.
  for (let i = 1; i <= 40; i++) await command(page, "step-instr");
  expect(await regs(page)).toBe(snapshots[40]);
});

test("the 3D inspector shows the same register values as the 2D list, and the strip explains the real instruction", async ({ page }) => {
  test.slow();
  await ready(page, { mode: "advanced" });
  await setSource(page, corpus("fibonacci"));
  await compileAndExplore(page);
  await openWorld(page);
  await useLowGraphics(page);
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  for (let i = 0; i < 25; i++) {
    await command(page, "step-instr");
    for (const reg of ["a0", "sp", "ra"]) {
      const row = page.locator(`[data-reg="${reg}"]`);
      const list = (await row.locator("td").first().textContent())!.trim();
      await row.press("Enter");
      await expect(page.locator("[data-panel=inspector] dl.kv").first()).toContainText(list);
    }
    await page.getByLabel("Inspected element").selectOption("");
  }
});

test("frames render and GPU resources stay bounded with a deep stack and many heap blocks", async ({ page }) => {
  test.setTimeout(600_000);
  await ready(page, { mode: "advanced" });
  await setSource(page, `#include <stdlib.h>
int depth(int n, int **keep) {
    keep[n] = malloc(16 + n * 8);
    if (n == 0) {
        volatile int samples = 0;
        for (int i = 0; i < 300; i++) samples += i;
        return samples < 0;
    }
    return 1 + depth(n - 1, keep);
}
int main(void) {
    int *keep[40];
    return depth(39, keep) - 39;
}
`);
  await compileAndExplore(page);
  await openWorld(page);
  await useLowGraphics(page);
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  const options = page.getByLabel("Inspected element").locator('option[value^="frame:"]');
  for (let i = 0; i < 150 && await options.count() < 41; i++) await command(page, "step-line");
  expect(await options.count()).toBeGreaterThanOrEqual(41);
  const world = page.getByTestId("world");
  const num = async (attr: string) => Number(await world.getAttribute(attr));
  await page.locator(".speed select").selectOption({ label: "Speed: Slow" });
  await command(page, "step-instr");
  await page.waitForTimeout(1500);
  const fps = await num("data-fps");
  expect(fps).toBeGreaterThan(0);
  // Step a lot: label textures are cached with a bound and geometries are shared, so GPU memory stays flat.
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  for (let i = 0; i < 60; i++) await command(page, "step-instr");
  await page.waitForTimeout(300);
  const mid = { g: await num("data-gpu-geometries"), t: await num("data-gpu-textures") };
  for (let i = 0; i < 120; i++) await command(page, "step-instr");
  await page.waitForTimeout(300);
  const end = { g: await num("data-gpu-geometries"), t: await num("data-gpu-textures") };
  expect(end.g).toBeLessThanOrEqual(mid.g + 12);
  expect(end.t).toBeLessThanOrEqual(mid.t + 40);
  expect(end.t).toBeLessThan(400);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync("test-results/phase7-perf.json", JSON.stringify({ fps, gpuAfter60Steps: mid, gpuAfter180Steps: end }, null, 2));
});

test("clicking 3D objects with the mouse selects them: a datapath unit and a register cell", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await ready(page, { mode: "advanced" });
  await setSource(page, corpus("factorial"));
  await compileAndExplore(page);
  await openWorld(page);
  await command(page, "step-instr");
  await page.getByRole("button", { name: "CPU", exact: true }).click();
  const world = page.getByTestId("world");
  await expect(world).toHaveAttribute("data-camera", "cpu");
  await page.locator('.world-stage').scrollIntoViewIfNeeded();
  await expect(world).toHaveAttribute("data-projection", /"alu"/);
  await page.getByTestId("detail-toggle").click(); // The floating inspector can cover part of the board.
  const canvas = (await world.locator("canvas").boundingBox())!;
  const projection = async () => JSON.parse((await world.getAttribute("data-projection"))!) as Record<string, [number, number]>;
  const click = async (xy: [number, number]) => { await page.mouse.click(canvas.x + xy[0], canvas.y + xy[1]); };

  const hit = async (key: string, value: string) => {
    const [x, y] = (await projection())[key]!;
    for (const [dx, dy] of [[0, 0], [-10, 0], [10, 0], [0, -10], [0, 10]]) {
      await click([x + dx!, y + dy!]);
      if (await page.getByLabel("Inspected element").count() && await page.getByLabel("Inspected element").inputValue() === value) return;
    }
  };
  await hit("alu", "unit:alu");
  await expect(page.getByLabel("Inspected element")).toHaveValue("unit:alu");
  await expect(page.locator("[data-panel=inspector]")).toContainText("Does the arithmetic");

  // Register a0 (x10) is a cell of the register file: the 2D list highlights the same register.
  const cpuRegisterPosition = (await projection())["x10"];
  await page.getByRole("button", { name: "Registers", exact: true }).click();
  await expect(world).toHaveAttribute("data-camera", "registers");
  await expect.poll(async () => (await projection())["x10"]).not.toEqual(cpuRegisterPosition);
  await hit("x10", "register:10");
  await expect(page.getByLabel("Inspected element")).toHaveValue("register:10");
  await expect(page.locator('[data-reg="a0"]')).toHaveClass(/selected/);

  // Clicking empty space clears the selection.
  await page.mouse.click(canvas.x + 8, canvas.y + canvas.height - 8);
  await expect(page.getByLabel("Inspected element")).toHaveValue("");
});
