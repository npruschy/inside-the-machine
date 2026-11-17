// Phase 5: the compiler view. Selecting a C expression highlights its tokens, its AST node, its IR and its
// instructions; when a stage has no mapping for the selection, the UI says so.
import { expect, test, type Page } from "@playwright/test";
import { compileAndExplore, ready, selectInEditor, setSource } from "./helpers";

const SRC = `#include <stdio.h>
// sums the squares
int sq(int x) {
    int y = x * x + 1;
    return y;
}
int main(void) {
    int total = 0;
    for (int i = 1; i <= 3; i++) total += sq(i);
    printf("%d\\n", total);
    return 0;
}
`;

async function openStage(page: Page, name: string) {
  await page.getByRole("tab", { name: new RegExp(name) }).click();
}

const texts = (page: Page, sel: string) => page.locator(sel).allTextContents();

test("selecting a C expression links tokens, AST, IR, assembly and machine code", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  await page.locator("input[name=workspace][value=compiler]").check();

  await selectInEditor(page, 4, "x * x");
  await expect(page.getByTestId("selection")).toContainText("x * x");
  await expect(page.getByTestId("selection")).toContainText("BinaryOperator '*'");
  // The selected range is marked in the editor.
  await expect(page.locator(".cm-linked-node")).toHaveText("x * x");

  await openStage(page, "Tokens");
  expect((await texts(page, ".token.hit .mono"))).toEqual(["x", "*", "x"]);

  await openStage(page, "AST");
  await expect(page.locator(".ast-row.on-node")).toHaveAttribute("data-kind", "BinaryOperator");
  await expect(page.locator(".ast-row.on-node")).toContainText("'*'");
  // Its ancestors are expanded and marked.
  expect(await page.locator(".ast-row.on-path").count()).toBeGreaterThanOrEqual(3);

  await openStage(page, "LLVM IR");
  const ir = await texts(page, "[data-testid=ir-listing] .ln.hit");
  expect(ir.some((l) => /mul nsw i32/.test(l))).toBe(true);
  expect(ir.some((l) => /add nsw/.test(l))).toBe(false);

  await openStage(page, "Assembly");
  expect((await texts(page, "[data-testid=asm-listing] .ln.hit")).some((l) => /\bmul\b/.test(l))).toBe(true);

  await openStage(page, "Machine code");
  const machine = await texts(page, ".machine tr.hit td:nth-child(3)");
  expect(machine.some((l) => l.startsWith("mul"))).toBe(true);

  // Clicking an instruction selects the expression it came from: the `add` belongs to `x * x + 1`.
  await page.locator(".machine tr", { hasText: /addi\s+a0, a0, 0x1|addi a0, a0, 1/ }).first().click();
  await expect(page.getByTestId("selection")).toContainText("x * x + 1");
  await expect(page.getByTestId("selection")).toContainText("'+'");

  // A comment has no node and no code: every stage says so.
  await selectInEditor(page, 2, "sums the squares");
  await expect(page.getByTestId("selection")).toContainText("outside any tree node");
  await expect(page.getByTestId("machine-note")).toContainText("generated no code");
  await openStage(page, "LLVM IR");
  await expect(page.getByTestId("ir-note")).toContainText("generated no code");
  await expect(page.locator("[data-count=ir]")).toHaveText("—");
  expect(errors).toEqual([]);
});

test("optimisation passes show a before/after diff, and the ELF is loaded section by section", async ({ page }) => {
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  await page.locator("input[name=workspace][value=compiler]").check();

  await openStage(page, "Optimizations");
  await page.getByRole("button", { name: "Generate the -O2 passes" }).click();
  await expect(page.locator(".passes li").first()).toBeVisible({ timeout: 120_000 });
  expect(await page.locator(".passes li").count()).toBeGreaterThan(3);
  // Pick the pass that promotes memory to registers: its diff removes allocas.
  await page.locator(".passes button", { hasText: /SROA|mem2reg/ }).first().click();
  expect(await page.locator("[data-testid=diff] .ln.del", { hasText: "alloca" }).count()).toBeGreaterThan(0);

  await openStage(page, "Loading");
  await expect(page.locator("[data-section='.text']")).toBeVisible();
  await page.getByTestId("load-step").click();
  await expect(page.getByTestId("load-text")).toContainText(".text: ");
  await expect(page.getByTestId("load-text")).toContainText("0x00010000");
  for (let i = 0; i < 6; i++) {
    if ((await page.getByTestId("load-text").textContent())!.includes("Done")) break;
    await page.getByTestId("load-step").click();
  }
  await expect(page.getByTestId("load-text")).toContainText("Done: pc = 0x00010000");
});
