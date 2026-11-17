# Builds a single-binary LLVM driver (clang + ld.lld + objdump/readelf/...) for wasm32-wasip1
# with the RISCV backend. Adapted from the public YoWASP/clang recipe (Apache-2.0).
FROM ubuntu:24.04@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852
ARG WASI_SDK_VER=29
ARG WASI_SDK_SHA256=052ad773397dc9e5aa99fb4cfef694175e6b1e81bb2ad1d3c8e7b3fc81441b7c
ARG CMAKE_SHA256=0634996f918b3bab11f45522899c81c987b09c9a64d15f6a0d2bb51c42099534
# LLVM 22.1.0 + WASI patches from the public YoWASP fork (pinned commit).
ARG LLVM_COMMIT=97196c8eeb1d495fa43bb8af2fb26af5ef5b89fb
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git cmake ninja-build python3 clang lld llvm ccache xz-utils make \
    && rm -rf /var/lib/apt/lists/*
# Ubuntu's CMake 3.28 has no Platform/WASI module; LLVM then fails with "Unable to determine platform".
RUN curl --retry 3 -fsSL -o /tmp/cmake.tar.gz https://github.com/Kitware/CMake/releases/download/v4.1.2/cmake-4.1.2-linux-aarch64.tar.gz \
 && echo "${CMAKE_SHA256}  /tmp/cmake.tar.gz" | sha256sum -c - \
 && tar xzf /tmp/cmake.tar.gz -C /opt && rm /tmp/cmake.tar.gz \
 && ln -sf /opt/cmake-4.1.2-linux-aarch64/bin/* /usr/local/bin/
WORKDIR /work
RUN curl --retry 3 -fsSL -o /tmp/wasi.tar.gz https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${WASI_SDK_VER}/wasi-sdk-${WASI_SDK_VER}.0-arm64-linux.tar.gz \
 && echo "${WASI_SDK_SHA256}  /tmp/wasi.tar.gz" | sha256sum -c - \
 && tar xzf /tmp/wasi.tar.gz && rm /tmp/wasi.tar.gz
RUN git init llvm-src && cd llvm-src \
 && git remote add origin https://github.com/YoWASP/llvm-project \
 && git fetch --depth=1 origin "$LLVM_COMMIT" && git checkout --detach FETCH_HEAD && rm -rf .git
COPY patches /work/patches
RUN cd /work/llvm-src && git apply /work/patches/*.patch
COPY build.sh build-native.sh off-tools.txt /work/
ENV WASI_SDK_PATH=/work/wasi-sdk-${WASI_SDK_VER}.0-arm64-linux
CMD ["sh", "-ex", "/work/build.sh"]
