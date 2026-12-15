# 1. Record architecture decisions

- Date: 2026-12-15
- Status: Accepted

## Context

Procpolis makes several decisions early (process model, wire protocol, toolchain, security model)
that a lot of later code depends on. The project is also a learning and portfolio project: why a
choice was made, and what it was weighed against, matters as much as the choice itself.

## Decision

Major decisions are recorded as short ADRs in `docs/adr/`, numbered `NNNN-title.md`, in the format
of Michael Nygard: Context, Decision, Alternatives considered, Consequences.

- A decision is major if it changes a process boundary, the protocol, a dependency, the security
  model, the build, or the test strategy.
- An accepted ADR is not rewritten. A change of mind is a new ADR; the old one gets the status
  "Superseded by ADR NNNN".
- Which inventory rows are in scope is tracked in `docs/scope.md`, not in ADRs.

## Alternatives considered

- **A design document that is edited in place**: always current, but loses the history of why
  something changed.
- **Decisions only in commit messages**: hard to find and to read as a whole.

## Consequences

- Every major change of direction costs a few minutes of writing.
- New readers can follow the reasoning without reading the history.
