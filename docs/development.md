# Building, testing, and releasing

Install Node.js 24, Corepack, and the pnpm version pinned in `package.json`. Use Docker on Linux ARM64 or an ARM64 Docker Desktop VM.

## Compiler assets

From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
tools/build-assets.sh
pnpm --filter @itm/web dev
pnpm --filter @itm/web build
pnpm --filter @itm/web preview
```

LLVM can take hours to build from scratch. On a small runner, start with `JOBS=2`. A Docker volume keeps build intermediates. Use a new volume if you change the compiler configuration.

The build output is `apps/web/dist`. Serve it on HTTPS with relative paths intact and use `application/wasm` for `llvm.wasm`. Deploy both assets, their manifest, and the shell together. Retain old hashed JavaScript and CSS during a rolling deployment. A new service worker waits for tabs using the previous version to close.

## Verification

The source distribution includes the upstream assembly and headers required by the 50 RV32I and RV32M tests. The files come from [riscv-tests](https://github.com/riscv-software-src/riscv-tests/tree/3df703cd52d5f0d8224e3c50bf03c6cb70efff98) and [riscv-test-env](https://github.com/riscv/riscv-test-env/tree/6de71edb142be36319e380ce782c3d1830c65d68). The upstream license notices are included in [riscv-tests/LICENSE](../third_party/riscv-tests/LICENSE) and [riscv-test-env/LICENSE](../third_party/riscv-tests/env/LICENSE).

```sh
pnpm typecheck
pnpm lint
pnpm depcruise
pnpm audit
tools/build-assets.sh --with-references
pnpm exec vitest run packages
pnpm test --coverage --exclude '**/trace-budget.test.ts'
pnpm test tests/integration/trace-budget.test.ts
pnpm exec playwright install --with-deps chromium firefox webkit
CI=1 pnpm e2e
```

Run the 50-million-instruction benchmark without coverage instrumentation so its timing and memory measurement reflect normal execution. The reference build prepares ISA test binaries and native DWARF dumps, and builds the Spike test image. The libc comparisons also require native Clang on the host.

On Linux without a display, run the browser suite with `CI=1 LIBGL_ALWAYS_SOFTWARE=1 LP_NUM_THREADS=2 xvfb-run -a pnpm e2e` so Firefox can render WebGL. The browser suite builds both the production site under `apps/web/dist` and an instrumented version under `build-out/`. The static-host and offline tests use the production site. GitHub Actions uploads it as `verified-distribution` after the browser tests and independent ELF checks pass. Verify online load, offline reload, compile and run, and 2D fallback on a device without WebGL 2.

## Releases

Use the `public-release` branch as the source for distribution. Clone this branch into a separate checkout with `git clone --single-branch --no-tags --branch public-release <repository-url>`. For the web deployment, use the `verified-distribution` artifact from the successful CI run on the commit you are releasing.

Review the [application license](../LICENSE) before distributing the source. Review [third-party notices](../apps/web/public/third-party-notices.txt) when shipping a different dependency set.
