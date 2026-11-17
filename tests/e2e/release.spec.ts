import { expect, test } from "@playwright/test";
import { currentStep, ready, setSource, skipWelcome } from "./helpers";

test("recovers when the compiler manifest is temporarily invalid", async ({ page }) => {
  await skipWelcome(page);
  const manifest = "**/assets/manifest.json";
  await page.route(manifest, (route) => route.fulfill({ contentType: "application/json", body: '{"assets":[]}' }));
  await page.goto("/");
  const retry = page.getByRole("button", { name: "Retry compiler" });
  await expect(retry).toBeVisible();
  await page.unroute(manifest);
  await retry.click();
  await expect(page.getByRole("status").filter({ hasText: "Compiler ready" })).toBeVisible({ timeout: 120_000 });
});

test("keeps keyboard focus in the top dialog and avoids horizontal page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await skipWelcome(page);
  await page.route("**/assets/manifest.json", (route) => route.abort());
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Keyboard shortcuts" });
  await trigger.click();
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await shortcuts.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeHidden();
  await expect(trigger).toBeFocused();
  const overflow = await page.evaluate(() => Array.from(document.querySelectorAll("body *")).flatMap((el) => {
    const { x, right, width } = el.getBoundingClientRect();
    return width > 0 && right > innerWidth + 1 && x >= 0 ? [el.className] : [];
  }).slice(0, 20));
  expect(await page.evaluate(() => document.documentElement.scrollWidth), JSON.stringify(overflow)).toBeLessThanOrEqual(360);
});

test("prevents a compilation from masquerading as edited source", async ({ page }) => {
  await ready(page, { mode: "advanced" });
  await setSource(page, "int main(void) { int x = 42; return x; }");
  await page.locator("#compile").click();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await setSource(page, "int main(void) { return 9; }");
  await expect(page.getByTestId("story-next")).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("radio", { name: "Debugger" }).check();
  expect(await currentStep(page)).toBeGreaterThan(0);
  await expect(page.getByText(/the code changed: compile again/i).first()).toBeVisible();
});
