# Procpolis development and CI toolchain.
#
# One image, two uses: the local `procpolis` distrobox and the CI jobs.
# Fedora 44 matches the Bluefin 44 host, so binaries built here run there.
# Decisions: docs/adr/0007-build-and-dependencies.md, docs/adr/0012-dev-environment.md
#
# Package groups, in order:
#   C++ compilers, sanitizer runtimes and tooling
#   libraries (note: Fedora's `catch-devel` is Catch2 v3; `catch2-devel` is the old v2)
#   frontend: Node 24 LTS, pnpm, browsers for Playwright
#   misc
#   a virtual machine: tests of eBPF need a kernel in which they may load programs (ADR 0020)
FROM registry.fedoraproject.org/fedora-toolbox:44

LABEL org.opencontainers.image.title="procpolis-dev" \
      org.opencontainers.image.description="Toolchain for building and testing Procpolis" \
      org.opencontainers.image.licenses="Apache-2.0"

RUN dnf -y install --setopt=install_weak_deps=False \
        gcc-c++ libstdc++-static libasan libubsan libtsan \
        clang lld llvm compiler-rt clang-tools-extra \
        cmake ninja-build ccache gdb strace \
        boost-devel \
        flatbuffers-devel flatbuffers-compiler \
        catch-devel \
        libbpf-devel bpftool elfutils-libelf-devel zlib-ng-compat-devel \
        systemd-devel libcap-ng-devel libseccomp-devel \
        nodejs24 nodejs24-bin nodejs24-npm nodejs24-npm-bin pnpm \
        chromium firefox \
        just git jq \
    && dnf clean all

RUN dnf -y install --setopt=install_weak_deps=False \
        virtme-ng busybox qemu-system-x86-core \
    && dnf clean all
