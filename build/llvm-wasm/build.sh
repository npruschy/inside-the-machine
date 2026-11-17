#!/bin/sh -ex
# Runs inside the container. Output: /work/out/llvm.wasm
JOBS=${JOBS:-8}
WASI_TARGET=wasm32-wasip1
CFL="-mcpu=lime1 --sysroot ${WASI_SDK_PATH}/share/wasi-sysroot -D_WASI_EMULATED_MMAN"
LDFL="--sysroot ${WASI_SDK_PATH}/share/wasi-sysroot -lwasi-emulated-mman -Wl,--max-memory=1073741824 -Wl,-z,stack-size=8388608,--stack-first"

cat >Toolchain-WASI-LLVM.cmake <<END
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_VERSION 1)
set(CMAKE_SYSTEM_PROCESSOR wasm32)
# CMake's WASI platform does not set UNIX; LLVM's HandleLLVMOptions requires it.
set(UNIX 1)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
set(CMAKE_C_COMPILER ${WASI_SDK_PATH}/bin/clang)
set(CMAKE_C_COMPILER_TARGET ${WASI_TARGET})
set(CMAKE_CXX_COMPILER ${WASI_SDK_PATH}/bin/clang++)
set(CMAKE_CXX_COMPILER_TARGET ${WASI_TARGET})
set(CMAKE_LINKER ${WASI_SDK_PATH}/bin/wasm-ld)
set(CMAKE_AR ${WASI_SDK_PATH}/bin/ar)
set(CMAKE_RANLIB ${WASI_SDK_PATH}/bin/ranlib)
set(CMAKE_C_FLAGS "${CFL}")
set(CMAKE_CXX_FLAGS "${CFL}")
set(CMAKE_EXE_LINKER_FLAGS "${LDFL}")
END

COMMON="-DCMAKE_BUILD_TYPE=MinSizeRel -DLLVM_INCLUDE_UTILS=OFF -DLLVM_INCLUDE_RUNTIMES=OFF \
 -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF \
 -DLLVM_TARGETS_TO_BUILD=RISCV -DLLVM_DEFAULT_TARGET_TRIPLE=riscv32-unknown-elf"

# 1. Native tablegen
if ! [ -f tblgen/bin/llvm-tblgen -a -f tblgen/bin/clang-tblgen ]; then
  cmake -G Ninja -B tblgen -S llvm-src/llvm $COMMON -DLLVM_BUILD_TOOLS=OFF \
    -DLLVM_ENABLE_PROJECTS="clang" -DCLANG_BUILD_TOOLS=OFF -DCLANG_INCLUDE_TESTS=OFF \
    -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DLLVM_USE_LINKER=lld
  cmake --build tblgen --target llvm-tblgen clang-tblgen -j"$JOBS"
fi

# 2. Wasm cross build: only the driver tools we need.
TOOLS=""
for t in AR OBJDUMP READOBJ NM SIZE OBJCOPY STRIP SYMBOLIZER CXXFILT DWARFDUMP; do TOOLS="$TOOLS -DLLVM_TOOL_LLVM_${t}_BUILD=ON"; done
# Tools we do not need (list from the YoWASP recipe); some do not link on WASI.
OFF_TOOLS=$(cat /work/off-tools.txt | tr '\n' ' ')
cmake -G Ninja -B llvm-build -S llvm-src/llvm $COMMON \
  -DCMAKE_TOOLCHAIN_FILE=$(pwd)/Toolchain-WASI-LLVM.cmake \
  -DLLVM_NATIVE_TOOL_DIR=$(pwd)/tblgen/bin \
  -DLLVM_ENABLE_ASSERTIONS=OFF -DLLVM_BUILD_SHARED_LIBS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON \
  -DLLVM_ENABLE_THREADS=OFF -DLLVM_BUILD_RUNTIME=OFF -DLLVM_BUILD_TOOLS=OFF \
  -DLLVM_TOOL_LLVM_DRIVER_BUILD=ON $TOOLS $OFF_TOOLS \
  -DLLVM_ENABLE_PROJECTS="clang;lld" \
  -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_INCLUDE_TESTS=OFF \
  -DCLANG_BUILD_TOOLS=OFF -DCLANG_BUILD_EXAMPLES=OFF -DCLANG_INCLUDE_DOCS=OFF \
  -DCLANG_LINKS_TO_CREATE="clang;clang++" -DLLD_BUILD_TOOLS=OFF \
  -DDEFAULT_SYSROOT=/usr -DCLANG_RESOURCE_DIR=/usr
cmake --build llvm-build --target llvm-driver -j"$JOBS" -- -k 0
cmake --build llvm-build --target clang-resource-headers -j"$JOBS"

mkdir -p out
cp llvm-build/bin/llvm* out/ 2>/dev/null || true
ls -la out llvm-build/bin
