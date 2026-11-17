#!/bin/sh
# Build the compiler assets and, optionally, the independent test references.
set -eu
cd "$(dirname "$0")/.."
JOBS=${JOBS:-2}
VOLUME=${ITM_BUILD_VOLUME:-imwork}
BUILDER=${ITM_LLVM_IMAGE:-im-llvm-wasm}
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--with-references" ]; }; then
  echo "usage: $0 [--with-references]" >&2
  exit 2
fi
mkdir -p artifacts
docker build -t "$BUILDER" build/llvm-wasm
docker volume create "$VOLUME" >/dev/null
docker run --rm -v "$VOLUME:/work/state" -v "$PWD/artifacts:/artifacts" -e JOBS="$JOBS" "$BUILDER"   sh -ec 'cd /work/state; ln -sfn /work/llvm-src llvm-src; sh /work/build.sh; cp llvm-build/bin/llvm /artifacts/llvm.wasm; cp -R llvm-build/usr /artifacts/'
docker build -t im-sysroot build/sysroot
docker run --rm -v "$PWD/artifacts:/artifacts" im-sysroot sh -ec 'sh /work/build-sysroot.sh; cp -R /work/out/sysroot /artifacts/'
pnpm exec tsx tools/stage-assets.mjs --llvm artifacts/llvm.wasm --sysroot artifacts/sysroot --usr artifacts/usr --out apps/web/public/assets
if [ "$#" -eq 1 ]; then
  mkdir -p build-out/riscv-tests
  docker run --rm -v "$VOLUME:/work/state:ro" -v "$PWD/third_party/riscv-tests:/rt:ro" \
    -v "$PWD/build-out/riscv-tests:/out" -v "$PWD/tools/riscv-tests/build.sh:/build.sh:ro" "$BUILDER" sh /build.sh /rt /out
  docker build --build-arg JOBS="$JOBS" -t im-spike tools/spike
  pnpm exec tsx tools/dwarf/dump-corpus.mts
fi
