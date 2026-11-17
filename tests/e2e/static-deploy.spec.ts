// The production build is a plain static site: served by a minimal file server (no Vite, no rewrites, no
// special headers) under a sub-path, as on GitHub Pages, the whole flow works and every request stays on
// that origin and path.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { compileAndExplore, command, enterSource, execLine, skipWelcome } from "./helpers";

const DIST = path.resolve("apps/web/dist");
const SUB = "/inside-the-machine/";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".bin": "application/octet-stream",
};

let server: http.Server;
let origin = "";

test.beforeAll(async () => {
  expect(fs.existsSync(path.join(DIST, "index.html")), "run `pnpm --filter @itm/web build` first").toBe(true);
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method !== "GET" || !url.pathname.startsWith(SUB)) { res.writeHead(404).end(); return; }
    const rel = decodeURIComponent(url.pathname.slice(SUB.length)) || "index.html";
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

test("the built site works from a plain static server under a sub-path", async ({ page }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await skipWelcome(page);
  await page.goto(origin + SUB);
  await expect(page.locator("#status")).toContainText("Compiler ready", { timeout: 240_000 });
  await enterSource(page, "#include <stdio.h>\nint main(void) {\n    int x = 6 * 7;\n    printf(\"%d\\n\", x);\n    return 0;\n}\n");
  await compileAndExplore(page);
  expect(await execLine(page)).toBe(3);
  await command(page, "step-line");
  expect(await execLine(page)).toBe(4);
  await page.locator(".speed select").selectOption({ label: "Speed: Maximum" });
  await command(page, "run");
  await expect(page.getByTestId("stdout")).toHaveText("42\n");
  for (const u of requests) expect(u.startsWith(origin + SUB), `request outside the site: ${u}`).toBe(true);
  expect(errors).toEqual([]);
});
