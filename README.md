# Procpolis

A live 3D city of the running Linux system. Directories are districts, files are buildings
(height grows with size), processes are inhabitants, network connections leave through the city
gates, and the kernel is a guarded Reichstag whose doors are the system calls.

A C++ collector turns kernel interfaces (procfs, sysfs, netlink, eBPF) into one event-sourced
world model and streams it over a token-protected localhost WebSocket to a Three.js city in the
browser. Recordings of the same stream drive replay, regression tests and a hosted demo.

**Status: M1 to M4 are done: the filesystem, the state of the system, everyone who lives in it and every program that starts, as a live city.** The server scans real directory trees (323,000 entries in about a
second with a warm cache), follows their changes with inotify and streams both to authenticated
clients. The browser draws every file as a building inside nested districts; new, changed and
deleted files show up within a tenth of a second. Five lenses color the city: running programs, files with more rights
(setuid, capabilities, ACLs, or writable by anyone), file type, SELinux labels and filesystem. A click shows everything
known about a file.
A session can be recorded to a file, and replaying the file gives exactly the state the server
ended with.

Behind the files stand six quarters with the state of the system: the power station
(processors that fill up as they get busy), the bell tower (interrupts), the Reichstag (the kernel, its modules and
its protections, each explained and marked if it could be stronger), the reservoir (memory), the weather station
(temperatures, fans, battery) and the shipyard (system images). Settings and sensors are read every ten seconds, all
else every second. The [city map](docs/city-map.md) says where
everything else will go.

Every process belongs to the building of its program, and a click on the building lists them. Kernel threads are the staff of the
Reichstag, and processes whose program has no building, such as those in containers, stay in the guest house. The collector consists of two programs now: a sensor that reads the system, and a
server that can't open any file. With `just sensor-up` the sensor gets the rights to see everything.

The town hall shows who belongs together: control groups (systemd units and apps), sandboxes and users. A process's
terminal, its locks, and whom it shares memory and pipes with are in its inspector. Processes can be listed by load, safety, user, state or disk use. The safety check says in words what is risky
about a process, for example full rights without a sandbox, or a program that was replaced while it runs.

A build becomes a storm: the building of each program that starts lights up, and glows green if all went well, and
red if not. Small eBPF programs in the kernel report every start and every end, also of compilers
that live for 20 milliseconds, and the sensor gives up the right to load them before it talks to anybody. The registry in the town
hall counts who was started in the last minute. With `just sensor-up syscalls`, the doors of the Reichstag show how many
system calls go through them, and with `just sensor-up files`, files light up while a process reads or writes them.

The City gates show the network: every interface is a gate, as tall as its traffic, with its addresses and routes; the
gate of the default route is the main gate and holds the routing rules. The neighbors wait outside. Doors are the sockets
where programs wait for others; a door open to every network is red. Connections and the Unix sockets of the desktop (the
display, the message bus) with the programs connected to them are blocks too.

Every file also shows its SELinux label, its ACLs and the names of its other extended attributes. The SELinux lens
points out files the policy has no rule for, programs that start a confined domain and container content. With `just sensor-up`, the sensor also reads a copy of the kernel's audit log: the Reichstag
shows what SELinux refused, one building per broken rule, and how many records of each type came.

For now everything is a plain block, on purpose: first all the data, then the beautiful city
([ADR 0023](docs/adr/0023-plain-until-the-data-is-there.md)).

The roadmap and the place of every Linux feature are in
[docs/scope.md](docs/scope.md).

## Architecture

```
 kernel ── procfs/sysfs/netlink/BPF ──► procpolis-sensor          (reads everything, no IP sockets, takes no input)
                                           │ Unix socket, one way, SO_PEERCRED
                                           ▼
                                        procpolis-server          (no rights, no files: world model,
                                           │                       30 Hz frames, sessions, recorder)
                                           │ ws://127.0.0.1  token + Origin + Host checks
                                           ▼
 browser:  stream source → decoder → store → layout → Three.js scene
```

- **Collector**: C++23, Boost.Asio/Beast with C++20 coroutines, a single-writer world model.
  Every fallible kernel operation returns `std::expected`.
- **Protocol**: FlatBuffers, column batches (struct of arrays), size-prefixed messages that work
  both on the wire and in recordings. Every inbound message is size-limited and verified.
- **Browser**: TypeScript, Vite, Three.js with instanced rendering. Names from the stream are
  untrusted and never become HTML.

The reasons behind each choice are in the [architecture decision records](docs/adr/README.md),
and the security model is in the [threat model](docs/security/threat-model.md).

## Running it

Procpolis is developed on Fedora (Bluefin). The toolchain lives in a Fedora 44 distrobox, the
server runs on the host. Requirements on the host: `podman`, `distrobox` and `just`.

```sh
just devbox        # build the toolchain image and create the distrobox (once)
just web-install   # install the web app's dependencies (once)
just test          # build with GCC + ASan/UBSan and run the tests
just run           # build everything and start the server
just record        # the same, and record the session to recordings/
just inspect FILE  # check a recording and say what is in it
```

`just run` prints a link such as `http://127.0.0.1:7407/#t=…`; open it in your browser. The token
in the link is the only way in, so treat it like a password. Details, including the
hot-reloading frontend setup, are in [docs/dev-setup.md](docs/dev-setup.md).

## Repository

| Path | Contents |
| --- | --- |
| `collector/` | C++: `common` (RAII, errors), `proto` (encoding, verification), `model` (the world and its IDs), `sources` (reading the kernel), `sensor` (the program that runs them), `ipc` (from sensor to server), `record` (reading recordings), `server` (HTTP, WebSocket, writing recordings) |
| `schema/` | `procpolis.fbs`, the protocol contract, and its evolution rules |
| `web/` | The browser city: TypeScript, Vite, Three.js |
| `tests/` | Catch2 unit and end-to-end tests, libFuzzer targets, and a small recording that C++ and the browser must replay alike |
| `tools/` | `procpolis-inspect` for recordings, developer scripts and the privileged-path spike |
| `containers/` | The toolchain image for the distrobox and CI |
| `docs/` | Inventory, ADRs, scope, threat model, setup |

## License

[Apache-2.0](LICENSE). The eBPF programs are dual-licensed BSD/GPL, as the kernel
requires for GPL-only helpers.
