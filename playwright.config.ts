import { defineConfig } from "@playwright/test";

const port = Number(process.env.ITM_E2E_PORT) || 4173;
const baseURL = `http://localhost:${port}`;
const dist = `../../build-out/e2e-dist-${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: process.env.CI ? 180_000 : 85_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  outputDir: process.env.ITM_E2E_OUTPUT ?? "test-results",
  use: { baseURL, actionTimeout: process.env.CI ? 30_000 : 12_000, trace: "retain-on-failure" },
  webServer: {
    command: [
      "pnpm --filter @itm/web build",
      `pnpm --filter @itm/web build --mode test --outDir ${dist} --emptyOutDir`,
      `pnpm --filter @itm/web preview --outDir ${dist} --port ${port}`,
    ].join(" && "),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 300_000,
  },
  // Locally the browser download host may be unreachable, so use the installed Google Chrome.
  // CI downloads Chromium, Firefox and WebKit.
  projects: process.env.CI
    ? [
        { name: "chromium", use: { browserName: "chromium", launchOptions: { args: process.platform === "linux" ? ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] : [] } } },
        {
          name: "firefox",
          retries: process.platform === "linux" ? 1 : 0,
          use: { browserName: "firefox", launchOptions: { firefoxUserPrefs: process.platform === "linux" ? { "webgl.force-enabled": true } : {} } },
        },
        { name: "webkit", use: { browserName: "webkit" } },
      ]
    : [{ name: "chrome", use: { browserName: "chromium", channel: "chrome" } }],
});
