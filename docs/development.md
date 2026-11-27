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

The build output is `apps/web/dist`. See [releases](#releases) for the hosting requirements.

## Verification

The source distribution includes the upstream assembly and headers required by the 50 RV32I and RV32M tests. The files come from [riscv-tests](https://github.com/riscv-software-src/riscv-tests/tree/3df703cd52d5f0d8224e3c50bf03c6cb70efff98) and [riscv-test-env](https://github.com/riscv/riscv-test-env/tree/6de71edb142be36319e380ce782c3d1830c65d68). The upstream license notices are included in [riscv-tests/LICENSE](../third_party/riscv-tests/LICENSE) and [riscv-test-env/LICENSE](../third_party/riscv-tests/env/LICENSE).

Install native Clang and make it available as `clang` for the libc comparisons. The reference build prepares ISA test binaries and native DWARF dumps, and builds the Spike test image.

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

| Test layer | What it checks |
| --- | --- |
| [Package tests](../packages) | Binary parsers, instruction decoding and execution, memory permissions and syscalls, and compiler and debugger helpers. |
| [Integration tests](../tests/integration) | C corpus execution, native libc and floating-point comparisons, DWARF reference dumps, Spike differential runs, trace reconstruction, and consistency between the trace and the views. |
| [Trace benchmark](../tests/integration/trace-budget.test.ts) | A 50-million-instruction recording and its memory use, measured with coverage instrumentation disabled. |
| [Browser tests](../tests/e2e) | Chromium, Firefox, and WebKit behavior, including keyboard use, 3D and 2D fallback, deployment under a subpath, and offline startup. |

On Linux without a display, run the browser suite with `CI=1 LIBGL_ALWAYS_SOFTWARE=1 LP_NUM_THREADS=2 xvfb-run -a pnpm e2e` so Firefox can render WebGL. The browser suite builds both the production site under `apps/web/dist` and an instrumented version under `build-out/`. The static-host and offline tests use the production site.

## Releases

Use the `public-release` branch as the source for distribution. Clone this branch into a separate checkout with `git clone --single-branch --no-tags --branch public-release <repository-url>`.

[GitHub Actions](../.github/workflows/ci.yml) uploads `verified-distribution` after the browser tests and independent ELF checks pass. Select the successful run for the commit you are releasing. Download and retain a copy before the artifact expires after seven days. With the GitHub CLI, replace `RUN_ID` with that run's ID.

```sh
gh run download RUN_ID --name verified-distribution --dir artifacts/verified-distribution
```

Serve the entire artifact over HTTPS with relative paths intact and use `application/wasm` for `llvm.wasm`. Deploy the shell, compiler assets, and their manifest together. Retain the old hashed JavaScript and CSS during a rolling deployment. A new service worker waits for tabs using the previous version to close.

On GitHub Pages the workflow deploys the artifact itself. GitHub Free serves Pages only from public repositories, so push this branch as the default branch of a public repository:

```sh
git push https://github.com/OWNER/REPOSITORY.git public-release:main
```

Then set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. After each successful run on the default branch, the `pages` job publishes `verified-distribution` at `https://OWNER.github.io/REPOSITORY/`. Until Pages builds from GitHub Actions, the run only notes that it skipped the deployment. The first run in a new repository also builds the compiler assets, which takes about three hours.

Check the actual domain and subpath after deployment.

1. With fresh site data, open the page, check that the assets load with the expected HTTP status and MIME type, and compile and run an example.
2. Wait for the app and compiler to cache, go offline, reload, and compile and run again.
3. Open the app on a device or browser without WebGL 2 and check that the 2D debugger works.
4. When rolling out an update, keep a previous-version tab open while deploying, then close it and confirm a fresh tab loads the new version.

Review the [application license](../LICENSE) before distributing the source. Review [third-party notices](../apps/web/public/third-party-notices.txt) when shipping a different dependency set.
