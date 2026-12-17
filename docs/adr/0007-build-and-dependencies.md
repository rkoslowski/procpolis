# 7. Build with CMake presets; dependencies from Fedora packages in one image

- Date: 2026-12-15
- Status: Accepted

## Context

The collector needs Boost (Asio, Beast), FlatBuffers, Catch2, libbpf, bpftool, libsystemd and
clang for BPF and fuzzing. libbpf and libsystemd are system libraries in any case. Development
happens on an image-based Fedora host; CI runs on GitHub Actions.

## Decision

- **CMake ≥ 3.28 with `CMakePresets.json`** and Ninja + ccache. Presets: `dev` (GCC, Debug,
  ASan + UBSan), `dev-clang`, `release` (RelWithDebInfo, LTO), `tsan` (Clang), `fuzz`
  (Clang, libFuzzer + ASan), with matching test presets.
- **C++23**, no compiler extensions. Warnings `-Wall -Wextra -Wpedantic -Wconversion -Wshadow`,
  `-Werror` in CI. Hardening: `-D_FORTIFY_SOURCE=3 -D_GLIBCXX_ASSERTIONS -fstack-protector-strong
  -fstack-clash-protection -fcf-protection`, PIE, full RELRO.
- Binaries meant to run on the host link `-static-libstdc++ -static-libgcc`, so a newer libstdc++
  in the box can never break them on the host. The tests don't: they use Catch2 as a shared library,
  and two C++ runtimes in one process can't catch each other's exceptions.
- **All dependencies are Fedora 44 packages**, installed into one image built from
  `containers/dev.Containerfile`. The same image is the local distrobox (ADR 0012) and the CI
  container. Nothing is vendored. (The first plan had a pinned
  `bpf/vmlinux.h`; [ADR 0020](0020-ebpf.md) does without it.)
- Versions at the time of writing: GCC 16.2, Clang 22.1, CMake 4.3, Boost 1.90, FlatBuffers 25.12,
  Catch2 3.13 (Fedora package `catch-devel`; `catch2-devel` is the old v2), libbpf 1.6.3, Node 24,
  pnpm 10.33.
- `just` is the task runner; recipes work from the host and from inside the box.

## Alternatives considered

- **vcpkg or Conan**: pinned versions and builds on any distro, but slow cold builds, a binary
  cache to configure, and libbpf/libsystemd would still come from the system.
- **CMake FetchContent for everything**: same build cost, no binary cache at all.
- **Distro packages without an image**: the host is image-based and must stay untouched; CI
  would drift from local builds.

## Consequences

- Building is tied to Fedora; other distributions build through the image.
- Updating dependencies means rebuilding the image. The `fedora-toolbox:44` tag moves with
  Fedora updates; pinning by digest can come later with Dependabot or Renovate.
- When Bluefin moves to Fedora 45, the image moves with it.
