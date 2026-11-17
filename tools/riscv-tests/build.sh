#!/bin/sh
# Builds the upstream RV32I and RV32M tests with a native Clang and LLD.
# usage: build.sh <riscv-tests dir> <output dir>
set -e
SRC=${1:-/rt}
OUT=${2:-/out}
CLANG=${CLANG:-clang}
LLD=$(command -v "${LLD:-ld.lld}")
mkdir -p "$OUT"
n=0
for suite in rv32ui rv32um; do
  for f in "$SRC"/isa/$suite/*.S; do
    name=$(basename "$f" .S)
    "$CLANG" --target=riscv32-unknown-elf -march=rv32im_zicsr_zifencei -mabi=ilp32 \
      -static -mcmodel=medany -fvisibility=hidden -nostdlib --ld-path="$LLD" \
      -I"$SRC/env/p" -I"$SRC/isa/macros/scalar" -T"$SRC/env/p/link.ld" \
      "$f" -o "$OUT/$suite-p-$name"
    n=$((n+1))
  done
done
echo "built $n tests into $OUT"
