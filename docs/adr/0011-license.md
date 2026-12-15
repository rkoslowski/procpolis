# 11. License: Apache-2.0, eBPF programs Dual BSD/GPL

- Date: 2026-12-15
- Status: Accepted

## Context

Procpolis is a public portfolio project. Employers and other developers should be able to read
and reuse it without friction. The eBPF programs run inside the kernel, and many BPF helpers are
available only to programs that declare a GPL-compatible license.

## Decision

- Collector, web frontend, tools and documentation: **Apache-2.0** (`LICENSE`).
- eBPF programs in `bpf/`: **Dual BSD/GPL**, declared in each program with
  `char LICENSE[] SEC("license") = "Dual BSD/GPL";`, as libbpf-tools do.

## Alternatives considered

- **MIT**: simpler, but no explicit patent grant.
- **GPL-3.0**: keeps derivatives open, but some employers avoid reusing GPL code.
- **GPL-2.0 for the BPF programs alone**: works, but dual licensing keeps them reusable in
  permissively licensed projects.

## Consequences

- Third-party data with its own license, such as a GeoIP database after v1, needs attribution and
  must not be committed if its license forbids redistribution.
