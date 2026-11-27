// On a phone the datapath diagram runs from top to bottom so that it fits the screen, and every value written on its
// wires can be read: none covers another or hides under a unit, on a phone or on a wide screen.
import { expect, test, type Page } from "@playwright/test";
import { command, compileAndExplore, ready, setSource } from "./helpers";

const PHONE = { width: 390, height: 844 };

// mul a0, a0, a0 reads the same register twice: two values travel on the same wire.
const SRC = `int sq(int x) {
    int y = x * x;
    return y;
}
int main(void) {
    return sq(7) - 49;
}
`;

/** Values written over another value or hidden under a unit of the datapath diagram (a pixel of tolerance). */
const clashes = (page: Page) => page.locator("[data-panel=datapath] svg.datapath-svg").evaluate((svg) => {
  const area = (b: DOMRect) => ({ x: b.x + 1, y: b.y + 1, r: b.x + b.width - 1, b: b.y + b.height - 1 });
  const hit = (a: ReturnType<typeof area>, b: ReturnType<typeof area>) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
  const values = Array.from(svg.querySelectorAll<SVGTextElement>(".dp-value"), (t) => ({ name: t.textContent, at: area(t.getBBox()) }));
  const units = Array.from(svg.querySelectorAll<SVGRectElement>(".dp-unit rect"), (r) => ({ name: r.parentElement!.dataset["unit"], at: area(r.getBBox()) }));
  const found: string[] = [];
  values.forEach((v, i) => {
    for (const w of values.slice(i + 1)) if (hit(v.at, w.at)) found.push(`"${v.name}" over "${w.name}"`);
    for (const u of units) if (hit(v.at, u.at)) found.push(`"${v.name}" under ${u.name}`);
  });
  return found;
});

test("on a phone the datapath diagram runs from top to bottom and fits the screen, with every value readable", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  const panel = page.locator("[data-panel=datapath]");
  for (let i = 0; i < 40 && !(await panel.getByTestId("datapath-disclaimer").textContent())!.includes(" mul"); i++) await command(page, "step-instr");
  await expect(panel.getByTestId("datapath-disclaimer")).toContainText(" mul");
  await expect(panel.locator("svg.datapath-svg")).toHaveAttribute("data-layout", "tall");
  expect(await panel.locator(".datapath-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await clashes(page)).toEqual([]);

  // On a wide screen it runs from left to right again, also with every value readable.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel.locator("svg.datapath-svg")).toHaveAttribute("data-layout", "wide");
  expect(await clashes(page)).toEqual([]);
});
