# Procpolis: conventions for working in this repository

Procpolis is a live 3D city of the running Linux system: a C++ collector streams an event-sourced
world model over a localhost WebSocket to a Three.js city. It is a learning and portfolio project.

## Read first

- `docs/procpolis-inventory.md`: the concept and everything Linux exposes. Its section
  "Decisions and architecture direction" is binding.
- `docs/adr/`: why things are the way they are. Don't contradict an accepted ADR silently; write a
  new ADR that supersedes it.
- `docs/scope.md`: where each of the 230 inventory rows lands (v1 milestone, later track, out).
  Every change of scope is made there, row by row, with a reason. Never cut scope silently.

## Where things run

- **Build, test, lint, Node**: inside the Fedora 44 distrobox `procpolis` (`containers/`).
  From the host, `just` recipes enter the box themselves. Never install toolchains on the host.
- **Running the collector**: on the host. The box sees its own `/usr`, and its root is not host root.
- **Privileged runs** (from M3): only through `just sensor-up` (`deploy/systemd/`, minimal
  capabilities, ADR 0019). Never run the server, the frontend or a build as root.

## Commands

| Command | What it does |
| --- | --- |
| `just devbox` | Build the toolchain image and (re)create the distrobox (host only) |
| `just build` / `just test` | Configure, build and run tests with the `dev` preset (GCC, ASan + UBSan) |
| `just build <preset>` / `just test <preset>` | Same with another preset: `dev-clang`, `release`, `tsan`, `fuzz` |
| `just gen` | Generate TypeScript from `schema/procpolis.fbs` |
| `just web-install` / `just web-test` | Install web dependencies from the lockfile; run Vitest |
| `just web-dev` + `just run-dev` | Vite dev server, plus the server admitting the Vite origin |
| `just run` | Build the web app and run sensor and server on the host |
| `just sensor-up [syscalls|files|all]` / `just sensor-down` | Sensor as a service that may see everything; `just run` then uses it (host, sudo) |
| `just service-test` | Test sensor and server as services, with their real users and rights, in a container and a VM (host, no sudo) |
| `just server-up` / `just link` / `just server-down` | The server as a service of the user, next to `sensor-up`; its link (host) |
| `just browser-test` | A made-up city in a real browser, from the folder to the page |
| `just bpf-test` | Test the eBPF programs in a VM with this machine's kernel (host, no sudo) |
| `just record` / `just inspect <file>` | `just run` that also records to `recordings/`; check a recording |
| `just redact <in> <out>` | Copy of a recording without private names, with a leak check (ADR 0041) |
| `just demo-vm IMAGE`, `just demo-record` | The VM for public recordings, and its scene, recorded and redacted (host, no sudo) |
| `just demo-site` | The demo website with that recording: `build/demo-site`. `pages.yml` puts it online, only by hand |
| `just demo-film` | The film of that recording: `build/demo-film/procpolis.mp4` (host) |
| `just golden-update` | Rewrite `tests/fixtures/small.txt` after a schema change (never `small.ppr`) |
| `just fmt` / `just lint` | Format; run clang-tidy, ESLint and tsc |
| `just fuzz <target> <seconds>` / `just fuzz-all <seconds>` | Run one libFuzzer target from `tests/fuzz/`, or each of them |
| `just spike-priv` | M0 spike: privileged dev path via `systemd-run` (host, sudo) |
| `just ci` | The CI steps, locally |

## Repository map

`collector/` (C++: `common`, `proto`, `model`, `sources`, `record`, `ipc`, `server`, `sensor`),
`schema/` (FlatBuffers contract), `bpf/` (eBPF C), `web/` (TypeScript + Three.js),
`tools/`, `tests/`, `deploy/`, `containers/`, `docs/`.

## Finding code: ask Graphify first

Graphify (an MCP server) has a graph of this repository: who calls what, and where it is. If its tools
are available, ask it before opening files to look around. `repository_id` is the `owner/name` from
`git remote get-url origin`.

| Question | Tool |
| --- | --- |
| How does X work, where does X happen? | `query_graph` with `skeleton: true` and `budget: 1500`, then read only what matters |
| Where is X defined? Show it | `graphify_find`, `graphify_node` |
| What is in this file? | `graphify_file_neighbors` with `symbols_only: true`, instead of reading a long file |
| Who calls this function? | `graphify_callers` |
| What does a change reach, and which tests? | `graphify_impact`, then `graphify_tests_for` with the function's name |

It only knows part of the truth. Use `git grep` and the files themselves for the rest:

- **It knows `main` only.** Each answer names its commit (`commitSha`). Read what
  `git diff --name-only <commitSha>` lists from disk, and always read a file before editing it.
- **An empty answer proves nothing in C++.** Calls through an object (`stream_.subscribe(...)`) and
  functions in tables (the `FactReader` lists in `facts.cpp`) are missing. Before changing or removing
  something, confirm with `git grep`. TypeScript and free C++ functions are reliable.
- **`schema/procpolis.fbs` is not in it**, nor is the generated code, so no link leads from C++ to
  TypeScript. A change of the schema reaches `collector/proto`, `web/src/protocol/reader.ts`,
  `web/src/store/` and the golden recordings in `tests/fixtures/`.
- **Of the docs, it has only the README.** Read ADRs, `docs/scope.md` and the inventory directly.
- For one small file that you already know, reading it is cheaper than asking.

Questions and notes (`remember`) leave this machine: never put recordings, tokens, or names and paths
of a real system in them. Decisions belong in an ADR, not in Graphify's memory.

## C++ conventions

- C++23, no compiler extensions. GCC 16 and Clang 22 must both build without warnings.
- Fallible kernel operations and parsers return `std::expected<T, std::error_code>` (or a project
  error type). ENOENT/ESRCH from `/proc` mean "the entity is gone", not a failure.
- Exceptions only for startup errors and programmer errors, never across the model or I/O loops.
- Every kernel handle has an RAII owner (`UniqueFd`, mappings, BPF objects). No raw `new`/`delete`,
  no bare `close()` outside the owner.
- I/O is Asio coroutines (`asio::awaitable`). Only the model thread writes the world model.
- Names: `snake_case` for functions, variables and files; `PascalCase` for types and concepts;
  `kPascalCase` for constants; members end in `_`. Namespaces: `procpolis::<module>`.
- Prefer `std::span`, `std::string_view`, ranges and concepts where they make code clearer, not
  as decoration.
- Linux names (paths, process names) are bytes. Store them as bytes; never assume UTF-8.

## TypeScript conventions

- `strict` mode, no `any` without a comment explaining why.
- `layout/` and `store/` stay free of DOM and Three.js, so they can move into a Web Worker.
- Untrusted text (any name from the stream) reaches the page only through `textContent` or SDF
  text, after `sanitize/`. `innerHTML` is forbidden (ESLint enforces it).

## Protocol and schema

- `schema/procpolis.fbs` is the contract. Add fields only at the end of a table; never reorder,
  rename or remove (deprecate instead); enum values are additive. See `schema/README.md`.
- Generated code is never edited and never committed.

## Security and privacy rules

- Never log tokens or full command lines. The server prints the access URL, token included, once
  to stdout for the person who started it; its log output (stderr) never contains the token.
- Never commit recordings of a real machine. `.ppr` files live only in `tests/fixtures/`, generated
  from synthetic trees.
- No personal paths, user names or host names in code, tests, fixtures or docs.
- Every inbound message is size-limited and verified before use.
- The sensor takes no input from the server, and the server opens no files once it runs (ADR 0018).

## Testing rules

- A new parser comes with unit tests (including hostile input) and a fuzz target.
- A change to the model or the coalescer comes with a property test for the invariants in ADR 0003.
- File-reading sources take a root directory, so tests can point them at fixtures.

## How to work here

- Thin vertical slices: each step ends in something that runs end to end.
- Learning mode: when introducing a C++ technique or a kernel interface, say briefly why it was
  chosen and what the alternative would have been. Don't hide complexity; don't over-engineer
  the current milestone either.
- A major decision (process boundary, protocol, dependency, security model, build, tests) gets an
  ADR in `docs/adr/` before or with the code.
- Mark rows in `docs/scope.md` as done when they work end to end.
- Commit messages: `area: what changed` (for example `server: check Origin on upgrade`).
  Propose commits; never push without an explicit OK.
