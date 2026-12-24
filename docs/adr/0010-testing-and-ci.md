# 10. Testing strategy and CI

- Date: 2026-12-15
- Status: Accepted. [ADR 0014](0014-recordings.md) compares states as text, not as a hash.
  Amended 2026-12-16: on PRs, `fuzz.yml` runs every target for one minute instead of the changed ones
  for five. Finding out which targets a change reaches (a shared header reaches all) would be more
  code than it saves minutes. Amended 2026-12-23: the nights share four and a half hours equally
  between all targets instead of 30 minutes each, which no longer fitted into the job's five hours

## Context

The collector parses kernel data, some of it controlled by other users (process names, command
lines, file names). The event model has invariants that are easy to break subtly. The C++ model
and the TypeScript store must agree. The repository is public, so GitHub Actions minutes,
CodeQL and Pages are free.

## Decision

**Tests**

- **Unit tests with Catch2 v3**, including hostile parser input: a process name containing `) (`,
  mountinfo `\040` escapes, names with newlines or invalid UTF-8.
- **Fixture-driven sources**: every file-reading source takes a root directory, so `/proc` can
  point to `tests/fixtures/procfs/<scenario>/`. Scanner tests build temporary trees with hard
  links, symlink loops, unreadable directories and sparse files.
- **Property tests** (Catch2 generators, fast-check in TypeScript) for the four invariants of
  ADR 0003.
- **Golden replay tests**: fixture → recording → canonical text dump (`procpolis-inspect
  --canonical`) compared with a checked-in file; `just golden-update` refreshes it.
- **Cross-language conformance**: the same recording into the C++ model and the TS store must
  produce the same state hash.
- **Server end-to-end tests** with a Beast client, including negative cases: wrong token, foreign
  Origin, rebinding Host, oversized and malformed messages.
- **Fuzzing with libFuzzer**: /proc and mountinfo parsers, client messages, the recording reader,
  the sensor ↔ server decoder, the redaction tool.
- **Frontend**: Vitest for store, layout and sanitizer; a Playwright smoke test on a fixture recording. Built in December 2026 as
  `tests/browser/city.mjs`: the real sensor, server and page in Chromium, over its debugging protocol. Playwright turned out not to be needed.

**CI (GitHub Actions)**, jobs run in the dev image (ADR 0007):

- `image.yml`: build and push the dev image to GHCR when the Containerfile changes.
- `ci.yml`: format check (clang-format, Prettier, codegen drift); build and test matrix
  (GCC ASan+UBSan, Clang ASan+UBSan, GCC release); TSan; clang-tidy; web (tsc, ESLint, Vitest,
  Vite build, Playwright); conformance; privacy guard.
- `privileged.yml` (from M3): the image runs `--privileged --pid=host` on the Ubuntu runner VM
  for sensor and BPF integration tests, which also proves CO-RE on a non-Fedora kernel.
- `fuzz.yml` (from M2): 5 minutes per changed target on PRs, 30 minutes per target nightly.
- `codeql.yml`: C++ and JS/TS. `pages.yml`: deploys the hosted demo on `demo-*` tags.
- Actions are pinned by commit SHA, `permissions:` are minimal, Dependabot watches npm and actions.

## Alternatives considered

- **GoogleTest**: more common in industry and has gmock, but Catch2 has generators and benchmarks
  built in and is packaged in Fedora as v3.
- **AFL++**: stronger on some targets, more setup than in-process libFuzzer.
- **ClusterFuzzLite**: crash deduplication and corpus management, but needs an Ubuntu-based
  build; can be added later.

## Consequences

- New parsers come with a unit test and a fuzz target; model changes come with a property test.
- The CI workflows are introduced gradually: `ci.yml` and `image.yml` in M0, the rest when the
  milestone needs them.
