// Phase 6: the didactic datapath panel follows the instruction that just executed.
import { expect, test } from "@playwright/test";
import { command, compileAndExplore, ready, register, setSource } from "./helpers";

const SRC = `int sq(int x) {
    int y = x * x;
    return y;
}
int main(void) {
    return sq(7) - 49;
}
`;

test("the datapath panel shows a mul going through the ALU and a store into data memory, matching the registers", async ({ page }) => {
  await ready(page, { mode: "advanced" });
  await setSource(page, SRC);
  await compileAndExplore(page);
  const panel = page.locator("[data-panel=datapath]");
  await expect(panel.getByTestId("datapath-disclaimer")).toContainText("not the microarchitecture of a real chip");

  // Step instruction by instruction until the mul has executed.
  for (let i = 0; i < 40 && !(await panel.getByTestId("datapath-disclaimer").textContent())!.includes(" mul"); i++) await command(page, "step-instr");
  await expect(panel.getByTestId("datapath-disclaimer")).toContainText(" mul");
  await expect(panel.locator("[data-event=alu]")).toHaveText("The ALU computes 7 × 7 = 49.");
  await expect(panel.locator("[data-event=writeback]")).toContainText("= 49");
  await expect(panel.locator("[data-unit=alu]")).toHaveClass(/on/);
  await expect(panel.locator("[data-unit=dmem]")).not.toHaveClass(/on/);
  expect(await register(page, "a0")).toBe("0x00000031");

  // The next instruction stores y: the data memory is used and the register file is not written.
  await command(page, "step-instr");
  await expect(panel.getByTestId("datapath-disclaimer")).toContainText(" sw");
  await expect(panel.locator("[data-event=memWrite]")).toContainText("stores 49");
  await expect(panel.locator("[data-unit=dmem]")).toHaveClass(/on/);
  await expect(panel.locator("[data-event=writeback]")).toHaveCount(0);
  await expect(panel.locator("[data-signal=memWrite]")).toHaveClass("on");
});
