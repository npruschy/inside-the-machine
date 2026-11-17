import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/test/**/*.test.ts", "tests/integration/**/*.test.ts"],
    testTimeout: 60_000,
    // The trace budget test measures real heap growth after a forced garbage collection.
    execArgv: ["--expose-gc"],
    coverage: {
      provider: "v8",
      include: ["packages/emulator/src/**", "packages/debuginfo/src/**", "packages/toolchain/src/**", "packages/trace/src/**", "packages/datapath-model/src/**"],
      thresholds: { lines: 90, statements: 90, functions: 85, branches: 80 },
    },
  },
});
