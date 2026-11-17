# Builds picolibc + compiler-rt builtins for exactly rv32im/ilp32 and packages the sysroot.
# Uses Ubuntu's native clang to cross-compile the runtime.
FROM ubuntu:24.04@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852
ARG PICOLIBC_TAG=1.8.12
ARG PICOLIBC_COMMIT=2ae376c6cdf4fef90ca2388ecf7a07457fa63cff
ARG COMPILER_RT_COMMIT=4434dabb69916856b824f68a64b029c67175e532
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates git python3 python3-pip meson ninja-build clang lld llvm cmake make \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /work
RUN git clone --depth 1 --branch ${PICOLIBC_TAG} https://github.com/picolibc/picolibc && test "$(git -C picolibc rev-parse HEAD)" = "$PICOLIBC_COMMIT"
RUN git clone --depth 1 --filter=blob:none --sparse --branch llvmorg-22.1.0 https://github.com/llvm/llvm-project \
 && cd llvm-project && test "$(git rev-parse HEAD)" = "$COMPILER_RT_COMMIT" && git sparse-checkout set compiler-rt cmake llvm/cmake
COPY patches /work/patches
RUN cd /work/picolibc && git apply /work/patches/*.patch
COPY runtime /work/runtime
COPY build-sysroot.sh /work/build-sysroot.sh
CMD ["sh", "-ex", "/work/build-sysroot.sh"]
