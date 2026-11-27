// On a phone the flow of an instruction stays in view: nothing covers the 3D machine while the data travels, and the
// camera comes close to the wire.
import { expect, test, type Page } from "@playwright/test";
import { compileAndExplore, ready } from "./helpers";

const PHONE = { width: 390, height: 844 };

const box = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) };
});

test("on a phone held upright the toolbar, the card and the stage controls leave the 3D machine clear", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await ready(page);
  await compileAndExplore(page, true, "world");
  const world = page.getByTestId("world");
  await expect(world).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  await page.getByTestId("narrate-toggle").click();
  await page.getByTestId("stages-panel").getByRole("button", { name: "Next instruction" }).click();
  await expect(page.getByTestId("narrator")).toContainText("Fetch");

  const [panel, toolbar, canvas, card, stages] = await Promise.all([
    box(page, ".world"), box(page, ".world-toolbar"), box(page, ".world-canvas"), box(page, "[data-testid=narrator] .narrator-in"), box(page, "[data-testid=stages-panel]"),
  ]);
  expect(panel.height).toBeLessThanOrEqual(PHONE.height);
  expect(toolbar.bottom).toBeLessThanOrEqual(canvas.top + 1);
  expect(stages.top).toBeGreaterThanOrEqual(canvas.bottom);
  // The card sits under the machine: a longer one may rise over its bottom edge, never over the middle.
  expect(card.top).toBeGreaterThan(canvas.bottom - 40);

  // The camera frames the wire the instruction travels along (from the PC to the instruction memory) from close by.
  await expect.poll(async () => {
    const at = JSON.parse((await world.getAttribute("data-projection")) ?? "{}") as Record<string, [number, number]>;
    return at["imem"] && at["pc"] ? at["imem"][0] - at["pc"][0] : 0;
  }, { timeout: 15_000 }).toBeGreaterThan(135);
});

test("on a phone on its side the 3D machine fills the screen and the stage controls take one row", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await ready(page);
  await compileAndExplore(page, true, "world");
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
  await page.getByTestId("narrate-toggle").click();
  const [panel, stages] = await Promise.all([box(page, ".world"), box(page, "[data-testid=stages-panel]")]);
  expect(panel.height).toBeGreaterThan(390 - 30);
  expect(panel.height).toBeLessThanOrEqual(390);
  expect(stages.height).toBeLessThan(64);
});
