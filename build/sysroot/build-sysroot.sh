#!/bin/sh -ex
# Output: /work/out/sysroot (include/, lib/, link.ld, crt0.o)
OUT=/work/out/sysroot
mkdir -p $OUT/lib $OUT/include
CROSS=/work/riscv32-cross.txt
cat > $CROSS <<END
[binaries]
c = ['clang', '--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-fuse-ld=lld']
ar = 'llvm-ar'
strip = 'llvm-strip'
[host_machine]
system = 'none'
cpu_family = 'riscv32'
cpu = 'riscv32'
endian = 'little'
[properties]
skip_sanity_check = true
END
cd /work/picolibc
meson setup /work/pbuild --cross-file $CROSS -Dprefix=$OUT -Dmultilib=false \
  -Dformat-default=double -Dio-long-long=true -Dposix-console=false -Dsemihost=false \
  -Dpicocrt=false -Dsingle-thread=true -Dthread-local-storage=false -Dnewlib-global-errno=true \
  -Dbuildtype=release -Ddebug=false -Dstdio-exit-flush=true -Dspecsdir=none -Dtests=false
ninja -C /work/pbuild install
clang --target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -c /work/runtime/start.s -o $OUT/lib/crt0.o
clang --target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -O2 -nostdlibinc -isystem $OUT/include -c /work/runtime/syscalls.c -o $OUT/lib/syscalls.o
clang --target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -O2 -nostdlibinc -isystem $OUT/include -c /work/runtime/stdio.c -o $OUT/lib/stdio.o
cp /work/runtime/link.ld $OUT/link.ld
find $OUT -maxdepth 2 | head -30

# compiler-rt builtins (soft-float, __muldi3, ...) for rv32im/ilp32
cmake -G Ninja -S /work/llvm-project/compiler-rt/lib/builtins -B /work/rtbuild \
  -DCMAKE_C_COMPILER=clang -DCMAKE_C_COMPILER_TARGET=riscv32-unknown-elf -DCMAKE_ASM_COMPILER=clang -DCMAKE_ASM_COMPILER_TARGET=riscv32-unknown-elf -DCOMPILER_RT_HAS_FPIC_FLAG=OFF \
  -DCMAKE_C_FLAGS="-march=rv32im -mabi=ilp32" -DCMAKE_ASM_FLAGS="-march=rv32im -mabi=ilp32" \
  -DCMAKE_AR=/usr/bin/llvm-ar -DCMAKE_NM=/usr/bin/llvm-nm -DCMAKE_RANLIB=/usr/bin/llvm-ranlib \
  -DCMAKE_SYSTEM_NAME=Generic -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY \
  -DCOMPILER_RT_BAREMETAL_BUILD=ON -DCOMPILER_RT_DEFAULT_TARGET_ONLY=ON -DCMAKE_BUILD_TYPE=Release
ninja -C /work/rtbuild
cp $(find /work/rtbuild -name 'libclang_rt.builtins*.a' | head -1) $OUT/lib/libclang_rt.builtins.a
