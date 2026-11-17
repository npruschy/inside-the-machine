# Builds Spike (the official RISC-V ISA simulator) for the CI differential/sanity tests only.
FROM ubuntu:24.04@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852
ARG SPIKE_TAG=v1.1.0
ARG SPIKE_COMMIT=530af85d83781a3dae31a4ace84a573ec255fefa
ARG JOBS=2
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates git build-essential device-tree-compiler libboost-regex-dev libboost-system-dev \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${SPIKE_TAG} https://github.com/riscv-software-src/riscv-isa-sim /spike-src \
 && test "$(git -C /spike-src rev-parse HEAD)" = "$SPIKE_COMMIT" \
 && mkdir /spike-src/build && cd /spike-src/build && ../configure --prefix=/opt/spike --enable-commitlog CXXFLAGS="-O2 -include cstdint" && make -j"$JOBS" && make install
ENV PATH=/opt/spike/bin:$PATH
