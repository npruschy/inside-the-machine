#!/bin/sh -ex
# Native (host) build of the SAME LLVM source, same target/options, used as reference:
# byte-for-byte comparison with the Wasm build and root-causing Wasm-only bugs.
JOBS=${JOBS:-10}
cd /work/state
cmake -G Ninja -B native-build -S llvm-src/llvm \
  -DCMAKE_BUILD_TYPE=${NATIVE_BUILD_TYPE:-MinSizeRel} -DLLVM_ENABLE_ASSERTIONS=${NATIVE_ASSERTS:-OFF} \
  -DLLVM_TARGETS_TO_BUILD=RISCV -DLLVM_DEFAULT_TARGET_TRIPLE=riscv32-unknown-elf \
  -DLLVM_ENABLE_PROJECTS="clang;lld" -DLLVM_USE_LINKER=lld -DLLVM_PARALLEL_LINK_JOBS=2 \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF \
  -DCLANG_INCLUDE_TESTS=OFF -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF \
  -DDEFAULT_SYSROOT=/usr -DCLANG_RESOURCE_DIR=/usr
cmake --build native-build --target clang lld llvm-objdump llvm-readelf llvm-dwarfdump llvm-nm -j"$JOBS"
ls -la native-build/bin | head -20
