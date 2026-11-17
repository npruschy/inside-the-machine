// Offline use: after one visit, with the server really gone, the page reloads and everything still works:
// compiling real C, running it, the 2D debugger and the lazy-loaded 3D world.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { command, compileAndExplore, enterSource, skipWelcome } from "./helpers";

const DIST = path.resolve("apps/web/dist");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".bin": "application/octet-stream",
};

test("works offline after the first visit (the server is shut down)", async ({ page }) => {
  expect(fs.existsSync(path.join(DIST, "sw.js")), "run `pnpm --filter @itm/web build` first").toBe(true);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const file = path.join(DIST, decodeURIComponent(url.pathname) === "/" ? "index.html" : decodeURIComponent(url.pathname));
    if (req.method !== "GET" || !file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await skipWelcome(page);
  await page.goto(origin);
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
  // The service worker has the app shell, including the lazy 3D chunk, before we go offline.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => {
    const keys = await caches.keys();
    const shell = keys.find((k) => k.startsWith("itm-shell-v2:"));
    if (!shell) return [];
    return (await (await caches.open(shell)).keys()).map((r) => new URL(r.url).pathname);
  })).toEqual(expect.arrayContaining([expect.stringMatching(/World3D-.*\.js$/), expect.stringMatching(/index-.*\.js$/), "/index.html"]));

  // Shut the server down for real: no connection to anything.
  await new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); });
  await page.reload();
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
  expect(await page.evaluate(() => fetch("/not-in-the-cache").then(() => "up", () => "down"))).toBe("down");

  await enterSource(page, "#include <stdio.h>\nint main(void) {\n    int x = 6 * 7;\n    printf(\"%d\\n\", x);\n    return 0;\n}\n");
  await compileAndExplore(page);
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  await command(page, "run");
  await expect(page.getByTestId("stdout")).toHaveText("42\n");
  await page.locator("input[name=workspace][value=world]").check();
  await expect(page.getByTestId("world")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await command(page, "back-instr");
  await expect(page.getByTestId("world-caption")).toContainText(/Stepped back|State rebuilt/);
  expect(errors).toEqual([]);
});
