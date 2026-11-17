// Phase 7 (prototype): the 3D world shows the real state, animates only the model's events, never changes the
// emulator, restores state when going back, and degrades to 2D without WebGL or after a context loss.
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { command, compileAndExplore, currentStep, openMenu, ready, openDetail, setMode, setSource } from "./helpers";

const SRC = `int main(void) {
    int x = 5;
    int y = 3;
    int z = x + y;
    return z;
}
`;

async function openWorld(page: Page) {
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await openDetail(page);
}

/** Steps instruction by instruction until the inspector shows `mnemonic` as the last executed instruction. */
async function stepUntil(page: Page, mnemonic: string, max = 40) {
  const head = page.locator("[data-panel=inspector] h3").first();
  for (let i = 0; i < max && !(await head.textContent())!.endsWith(` ${mnemonic}`); i++) await command(page, "step-instr");
  await expect(head).toHaveText(new RegExp(` ${mnemonic}$`));
}

test("the reference demo: x + y in the 3D world, inspected, reversed, with every view", async ({ page }) => {
  const errors: string[] = [];
  const requests: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => requests.push(r.url()));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP violation: ${e.violatedDirective}`)));
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  // The 2D interface never downloads the 3D code.
  expect(requests.some((u) => /World3D/.test(u))).toBe(false);
  await openWorld(page);
  expect(requests.some((u) => /World3D/.test(u))).toBe(true);
  await expect(page.locator("[data-panel=world], [data-testid=world]")).toContainText("Teaching model");

  // Execute up to the add: the animation comes from the model's events, the values are the real ones.
  await stepUntil(page, "add");
  const inspector = page.locator("[data-panel=inspector]");
  // The operand order is whatever the compiler produced: either is a correct x + y.
  await expect(inspector).toContainText(/The ALU computes (5 \+ 3|3 \+ 5) = 8\./);
  expect(Number(await page.getByTestId("world").getAttribute("data-animations"))).toBeGreaterThan(0);
  const stepAfterAdd = await currentStep(page);
  const regsAfterAdd = await page.locator(".regs").textContent();

  // Inspect a register from the keyboard-accessible list: real value in three bases and its last writer.
  const rd = /x(\d+) = 8(?: \([^)]*\))? is written/.exec((await inspector.textContent())!)![1]!;
  await page.getByLabel("Inspected element").selectOption(`register:${rd}`);
  await expect(inspector).toContainText("0x00000008");
  await expect(inspector).toContainText("00000000 00000000 00000000 00001000");
  await expect(inspector).toContainText(`Last changed: step ${stepAfterAdd - 1}, add`);

  // Changing the educational level does not restart or change anything.
  await setMode(page, "beginner");
  expect(await currentStep(page)).toBe(stepAfterAdd);
  await setMode(page, "advanced");
  expect(await page.locator(".regs").textContent()).toBe(regsAfterAdd);

  // Going back restores the recorded state; the caption says it is a reconstruction, not a reversed instruction.
  await page.getByLabel("Inspected element").selectOption("");
  await command(page, "back-instr");
  await expect(page.getByTestId("world-caption")).toContainText(/Stepped back to step|State rebuilt/);
  await expect(inspector).not.toContainText(/The ALU computes (5 \+ 3|3 \+ 5) = 8/);
  await command(page, "step-instr");
  expect(await page.locator(".regs").textContent()).toBe(regsAfterAdd);

  // A jump of several instructions is summarised, not animated one by one.
  await command(page, "reset");
  await command(page, "step-line");
  await expect(page.getByTestId("world-caption")).toContainText(/\d+ instructions ran at once/);

  // Camera: every preset, and manual orbiting switches to the free view.
  for (const name of ["CPU", "Registers", "Memory", "Heap", "Stack", "General"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  const canvas = page.getByTestId("world").locator("canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Orbiting rerenders the scene. A single drag exercises that path even on software-rendered runners.
  await page.mouse.move(box.x + box.width / 2 + Math.min(90, box.width / 4), box.y + box.height / 2 + 20, { steps: 6 });
  const fpsOrbit = Number(await page.getByTestId("world").getAttribute("data-fps"));
  await page.mouse.up();
  await expect(page.getByTestId("world")).toHaveAttribute("data-camera", "free");

  // FPS during a slow animation of one instruction.
  await page.locator(".speed select").selectOption({ label: "Speed: Slow" });
  await command(page, "step-instr");
  await page.waitForTimeout(1200);
  const fpsAnimation = Number(await page.getByTestId("world").getAttribute("data-fps"));
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync("test-results/phase7-fps.json", JSON.stringify({ fpsOrbit, fpsAnimation }, null, 2));
  expect(fpsOrbit).toBeGreaterThan(0);
  // Verify frames render; absolute frame rate depends on the runner and is recorded separately.
  expect(fpsAnimation).toBeGreaterThan(0);

  // Back to 2D: the same state.
  await page.locator("input[name=workspace][value=debugger]").check();
  await expect(page.locator(".regs")).toBeVisible();
  expect(await currentStep(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("without WebGL the 3D view explains it and offers the 2D view", async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof orig;
  });
  await ready(page);
  await compileAndExplore(page);
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByText("WebGL 2 is not available")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Go to the 2D view" }).click();
  await expect(page.locator("[data-panel=stack]")).toBeVisible();
});

test("after a WebGL context loss the world can be restored, and execution is unaffected", async ({ page }) => {
  const world = page.getByTestId("world");
  await ready(page);
  await setSource(page, SRC);
  await compileAndExplore(page);
  await openWorld(page);
  // Replacing the canvas on purpose (graphics quality) is not a context loss.
  await openMenu(page, "world-menu");
  await page.locator(".world-toolbar select").selectOption("low");
  await expect(world).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  await page.locator(".world-toolbar select").selectOption("high");
  await expect(world).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  await expect(page.getByText("The graphics context was lost")).toHaveCount(0);
  const before = await currentStep(page);
  await page.getByTestId("world").locator("canvas").evaluate((c: HTMLCanvasElement) => {
    const gl = c.getContext("webgl2") ?? c.getContext("webgl");
    gl!.getExtension("WEBGL_lose_context")!.loseContext();
  });
  await expect(page.getByText("The graphics context was lost")).toBeVisible();
  expect(await currentStep(page)).toBe(before);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(world).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  await command(page, "step-instr");
  expect(await currentStep(page)).toBe(before + 1);
});
