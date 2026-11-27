// Narrow screens (phones, and tablets held upright) stack every workspace in one column that fits the screen.
import { expect, test, type Page } from "@playwright/test";
import { compileAndExplore, ready, setMode } from "./helpers";

const WIDTH = 390;

/** "fits", or what does not: the page is wider than the screen, or a panel was squeezed into a sliver. */
const fit = (page: Page) => page.evaluate((width) => {
  const panels = Array.from(document.querySelector(".stage")!.children)
    .filter((el) => getComputedStyle(el).display !== "none" && !el.classList.contains("splitter"));
  const narrowest = Math.round(Math.min(...panels.map((el) => el.getBoundingClientRect().width)));
  const pageWidth = document.documentElement.scrollWidth;
  if (pageWidth > width) return `the page is ${pageWidth}px wide`;
  return narrowest < width - 60 ? `a panel is ${narrowest}px wide` : "fits";
}, WIDTH);

test("every workspace fits a phone screen at every level, with and without the code", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: WIDTH, height: 844 });
  await ready(page);
  await compileAndExplore(page, true, "story");
  for (const codeHidden of [false, true]) {
    if (codeHidden) await page.getByRole("button", { name: "Code", exact: true }).click();
    for (const level of ["beginner", "intermediate", "advanced"] as const) {
      await setMode(page, level);
      for (const workspace of ["story", "world", "debugger", "compiler"]) {
        await page.locator(`input[name=workspace][value=${workspace}]`).check();
        await expect.poll(() => fit(page), { message: `${workspace}, ${level}${codeHidden ? ", code hidden" : ""}` }).toBe("fits");
      }
    }
  }
});
