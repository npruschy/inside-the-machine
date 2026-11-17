import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "build-out/**", "artifacts/**", "coverage/**", "**/node_modules/**", "apps/web/public/**", "test-results/**", "playwright-report/**", "third_party/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["tools/**", "tests/**", "*.config.*", "*.cjs"],
    languageOptions: { globals: { process: "readonly", Buffer: "readonly", console: "readonly", module: "writable" } },
  },
  {
    files: ["apps/web/sw/**"],
    languageOptions: { globals: { self: "readonly", caches: "readonly", fetch: "readonly", URL: "readonly", Request: "readonly", Response: "readonly" } },
  },
  {
    files: ["packages/emulator/src/**"],
    rules: { "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }] },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-console": "off",
    },
  },
);
