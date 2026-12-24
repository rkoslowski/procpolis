# Architecture decision records

Each file records one major decision: the context, what was decided, the alternatives that were
considered, and the consequences. The format and the rules are in [ADR 0001](0001-record-architecture-decisions.md).

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-privilege-split.md) | Split the collector into a privileged sensor and an unprivileged server | Accepted |
| [0003](0003-event-model.md) | Event model: frames, state changes vs pulses, keyframes, entity IDs | Accepted |
| [0004](0004-protocol-flatbuffers.md) | Protocol: FlatBuffers with column batches | Accepted |
| [0005](0005-concurrency-asio-coroutines.md) | Concurrency: Asio/Beast with C++20 coroutines and a single-writer model | Accepted |
| [0006](0006-transport-security.md) | Transport security for the localhost WebSocket | Accepted |
| [0007](0007-build-and-dependencies.md) | Build with CMake presets; dependencies from Fedora packages in one image | Accepted |
| [0008](0008-frontend-and-layout.md) | Frontend: plain Three.js + TypeScript + Vite; layout computed in the browser | Accepted |
| [0009](0009-recording-format-and-demo-privacy.md) | Recording format and privacy of public demos | Accepted |
| [0010](0010-testing-and-ci.md) | Testing strategy and CI | Accepted |
| [0011](0011-license.md) | License: Apache-2.0, eBPF programs Dual BSD/GPL | Accepted |
| [0012](0012-dev-environment.md) | Dev environment: build in a Fedora 44 distrobox, run on the host | Accepted |
| [0013](0013-live-filesystem-source.md) | Live filesystem source: one thread, events as hints | Accepted |
| [0014](0014-recordings.md) | Recordings: the stream of a client, written to a file | Accepted |
| [0015](0015-facts.md) | Facts: what isn't a file travels in groups | Accepted |
| [0016](0016-every-fact-has-a-place.md) | Every fact has a place in the city | Superseded by 0028 |
| [0017](0017-processes.md) | Processes: entities that are read again and again | Accepted |
| [0018](0018-sensor-link.md) | The sensor talks, the server only listens | Accepted, amends 0002 |
| [0019](0019-the-view-of-pid-1.md) | The privileged sensor looks with the eyes of PID 1 | Accepted |
| [0020](0020-ebpf.md) | The kernel reports every process, through eBPF | Accepted |
| [0021](0021-pulses.md) | Starts and ends are pulses, and a reason to look | Accepted, amends 0017 |
| [0022](0022-system-calls.md) | System calls are counted by the kernel, if asked for | Accepted |
| [0023](0023-plain-until-the-data-is-there.md) | The city stays plain until all data is there | Accepted, amends 0016 and 0017; ended by 0033 |
| [0024](0024-netlink.md) | The sensor asks the kernel about the network over netlink | Accepted, amends 0019 |
| [0025](0025-sockets-and-pipes.md) | Sockets are entities; who holds them and the pipes comes from the processes | Accepted |
| [0026](0026-file-labels-and-attributes.md) | File labels are interned and sent as a dictionary; ACLs and attribute names as sparse tables | Accepted |
| [0027](0027-audit-log.md) | The sensor reads a copy of the audit log, with CAP_AUDIT_READ as its only new right | Accepted |
| [0028](0028-fewer-stronger-rows.md) | Fewer, stronger rows: a row stays if it teaches and fits | Accepted |
| [0029](0029-compounds.md) | Compounds: containers found through conmon, judged in the browser | Accepted |
| [0030](0030-system-bus.md) | The sensor asks systemd over the system bus, with sd-bus | Accepted |
| [0031](0031-journal.md) | The sensor reads the journal with sd-journal: warnings, errors and core dumps | Accepted |
| [0032](0032-signals-and-file-use.md) | The kernel reports signals, OOM kills and, if asked for, the use of files | Accepted |
| [0033](0033-berlin-from-a-kit.md) | The look: Berlin of today, from a kit that code builds | Accepted, ends 0023, in part replaced by 0035 |
| [0034](0034-flatpak-and-images-as-summaries.md) | Flatpak apps and container images are summaries, not files | Accepted, amends 0029 |
| [0035](0035-a-center-on-the-spree.md) | A center on the Spree, true to scale, with fewer things in it | Accepted, replaces parts of 0033, amends 0029 and 0034, in part replaced by 0037 |
| [0036](0036-districts-made-of-plots.md) | Districts made of plots, and houses that grow together | Accepted, replaces the treemap for files of 0008, in part replaced by 0037 |
| [0037](0037-a-city-on-a-river.md) | A city on a river, with a natural edge | Accepted, replaces parts of 0035 and 0036 |
| [0038](0038-models-from-a-worker.md) | Models are built in a worker | Accepted, amends 0006 |
| [0039](0039-the-page-is-a-network-map.md) | The page is a network map | Accepted |
| [0040](0040-replay-in-the-browser.md) | Replay in the browser | Accepted, builds on 0014 |
| [0041](0041-redaction.md) | Redaction: what may stay is listed, everything else gets a number | Accepted, carries out 0009 |
| [0042](0042-the-server-as-a-user-service.md) | The server as a service of the user | Accepted, completes 0018 |
| [0043](0043-both-banks-get-the-same.md) | Both banks of the river get about the same | Accepted, replaces a part of 0037 |

Which inventory rows are in scope is not an architecture decision; it lives in [docs/scope.md](../scope.md).
