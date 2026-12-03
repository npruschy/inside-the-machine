import { expect, type Page } from "@playwright/test";

/** Restores the preferences of a returning visitor who has already seen the welcome screen. */
export const skipWelcome = (page: Page) => page.addInitScript(() => {
  // Only when nothing is stored: a reload must keep the preferences the test itself changed.
  const scope = new URL("./", document.baseURI).pathname;
  const key = scope === "/" ? "itm.prefs.v1" : `itm.prefs.v1:${scope}`;
  if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ introSeen: true, narrate: false, warnOnLeave: false }));
});

/** Opens the app (optionally with a compile time limit) and waits until the compiler is loaded. */
export async function ready(page: Page, opts: { timeoutMs?: number; mode?: "beginner" | "intermediate" | "advanced" } = {}) {
  await skipWelcome(page);
  if (opts.timeoutMs) await page.addInitScript((v) => localStorage.setItem("itm.compileTimeoutMs", String(v)), opts.timeoutMs);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
  if (opts.mode) await setMode(page, opts.mode);
}

/** Loads a code fixture through the test-only CodeMirror hook. */
export async function setSource(page: Page, source: string) {
  const editor = page.getByTestId("editor");
  await editor.evaluate((el, text) => el.dispatchEvent(new CustomEvent("itm-test-source", { detail: text })), source);
  await expect(editor).toContainText(source.split("\n")[0]!);
}

/** Enters a program with standard editing input on the production site. */
export async function enterSource(page: Page, source: string) {
  const editor = page.getByRole("textbox", { name: "C code editor" });
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(source);
  await expect.poll(async () => (await editor.locator(".cm-line").allTextContents()).join("\n").trimEnd()).toBe(source.trimEnd());
}

/** Compiles and waits until the debugger stopped at the program's first line (or the build failed). */
export async function compileAndExplore(page: Page, expectOk = true, workspace: "debugger" | "world" | "story" | "compiler" = "debugger") {
  await page.locator("#compile").click();
  if (!expectOk) { await expect(page.locator("#status")).toContainText("fail", { timeout: 120_000 }); return; }
  // A successful build opens the story at its first chapter; tests that are not about the story move on to their view.
  await expect(page.getByTestId("story-next")).toBeEnabled({ timeout: 120_000 });
  if (workspace === "story") return;
  await page.locator(`input[name=workspace][value=${workspace}]`).check();
  if (workspace !== "compiler") await expect(page.getByTestId("step")).toBeVisible({ timeout: 120_000 });
}

export const stepText = async (page: Page) => (await page.getByTestId("step").textContent()) ?? "";
export const currentStep = async (page: Page) => Number(/\bstep\s+(\d+)/i.exec(await stepText(page))![1]);

/** Number of the line marked as executing in the editor (null when none). */
export async function execLine(page: Page): Promise<number | null> {
  return page.getByTestId("editor").evaluate((content) => {
    const line = content.querySelector(".cm-exec-line");
    if (!line) return null;
    return Array.from(content.querySelectorAll(".cm-line")).indexOf(line) + 1;
  });
}

/** Chooses the educational level. */
export async function setMode(page: Page, mode: "beginner" | "intermediate" | "advanced") {
  await page.getByLabel("Level", { exact: true }).selectOption(mode);
}

/** Controls that live in the "more" menu of the player. */
const IN_MORE_MENU = new Set(["step-over", "back-point", "mark", "goto-mark", "unmark", "marker-prev", "marker-next"]);

/**
 * Clicks a control and waits until the command finished. "step-instr", "step-line", "back-instr" and "back-line"
 * set the stepping granularity first and then use the Forward / Back buttons.
 */
export async function command(page: Page, cmd: string) {
  const stepping: Record<string, ["instr" | "line", "forward" | "back"]> = {
    "step-instr": ["instr", "forward"], "step-line": ["line", "forward"], "back-instr": ["instr", "back"], "back-line": ["line", "back"],
  };
  const st = stepping[cmd];
  if (st) {
    const toggle = page.getByTestId("granularity");
    if (await toggle.count()) await toggle.locator(`input[value=${st[0]}]`).check();
    await page.locator(`[data-cmd=${st[1]}]`).click();
  } else {
    if (IN_MORE_MENU.has(cmd)) await openMenu(page, "more-menu");
    await page.locator(`[data-cmd=${cmd}]`).click();
  }
  await expect(page.locator("[role=toolbar][data-idle=true]")).toBeVisible({ timeout: 60_000 });
  // Stepping forward over a long stretch of code that is not the student's asks first (watch it or skip it). These
  // helpers move through the program as a person who wants to reach their own next line, so they skip it.
  if (st?.[1] === "forward" && (await page.getByTestId("library-prompt").isVisible())) {
    await page.getByTestId("library-skip").click();
    await expect(page.getByTestId("library-prompt")).toBeHidden();
    await expect(page.locator("[role=toolbar][data-idle=true]")).toBeVisible({ timeout: 60_000 });
  }
}

/** Text of a variable row in the innermost frame, e.g. "int total = 3 @ 0x00ffffe0". */
export async function variable(page: Page, name: string, frame = 0) {
  return (await page.locator(".frame").nth(frame).locator(`[data-var="${name}"]`).textContent())?.replace(/\s+/g, " ").trim() ?? "";
}

export const register = async (page: Page, abi: string) => (await page.locator(`[data-reg="${abi}"] td`).first().textContent())?.trim() ?? "";

/** Selects `text` on `line` (1-based) of the editor with the mouse: click at its start, Shift+click at its end. */
export async function selectInEditor(page: Page, line: number, text: string) {
  const box = await page.getByTestId("editor").evaluate((content, [n, t]) => {
    const el = content.querySelectorAll(".cm-line")[(n as number) - 1]!;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    const full = nodes.map((x) => x.data).join("");
    const at = full.indexOf(t as string);
    if (at < 0) throw new Error(`"${t}" not on line ${n}: ${full}`);
    const point = (offset: number) => {
      let rest = offset;
      for (const node of nodes) {
        if (rest <= node.data.length) {
          const r = document.createRange();
          r.setStart(node, rest); r.setEnd(node, rest);
          const rect = r.getBoundingClientRect();
          return { x: rect.left, y: rect.top + rect.height / 2 };
        }
        rest -= node.data.length;
      }
      throw new Error("offset outside the line");
    };
    return { from: point(at), to: point(at + (t as string).length) };
  }, [line, text] as const);
  await page.mouse.click(box.from.x + 1, box.from.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(box.to.x - 1, box.to.y);
  await page.keyboard.up("Shift");
}

/** Opens a folded menu (`<details data-testid=...>`) so that its contents can be used. */
export async function openMenu(page: Page, testId: "more-menu" | "world-menu") {
  const menu = page.getByTestId(testId);
  if ((await menu.getAttribute("open")) === null) await menu.locator("summary").click();
}

/** Opens the floating detail card of the 3D world (the inspector) when it is closed. */
export async function openDetail(page: Page) {
  const toggle = page.getByTestId("detail-toggle");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
}
