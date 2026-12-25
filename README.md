# Procpolis

Your running Linux system as a living 3D city in the browser. Every file is a building, every folder a
district, every process an inhabitant, and the kernel is the Reichstag. What happens on the computer happens in
the city: a new file is a new house a tenth of a second later.

**[Fly around in it](https://rkoslowski.github.io/procpolis/)**, without installing anything, or **[watch the film](https://rkoslowski.github.io/procpolis/#film)** (55 seconds).

[![The city from above: the Spree with the landmarks on both banks, and thousands of houses around them](docs/images/city.jpg)](https://rkoslowski.github.io/procpolis/)

It is a project for learning, and for showing what Linux tells about itself: procfs, sysfs, netlink, inotify,
eBPF, the audit log, systemd and the journal, in C++23 on one side and TypeScript with Three.js on the other.
The pictures show a made-up system.

## What there is to see

![The map of the page: each landmark is a station of the S-Bahn, with its most important value](docs/images/map.jpg)

The page is a network map of the Berlin S-Bahn. Each landmark is a station with its most important value, and a red one
needs attention. The map also finds files, programs and places by name.

| Place | What it shows |
| --- | --- |
| Houses | Files. Height grows with size, windows are lit while the program runs, and a click tells everything that is known: rights, SELinux label, ACLs, who uses it |
| Power station | Processors, watts, battery, and the graphics card as a solar field |
| Fire station | Interrupts |
| Reichstag | The kernel: its modules, its protections, and its system calls as doors |
| TV Tower | Temperatures and fans |
| Town hall | Services, apps, users, timers, crashes and the journal |
| Shipyard | The images of the system that can be started |
| Container terminal | Containers, sandboxes and their images |
| Gasometer | Memory |
| Storage | A roundhouse per disk |
| City gates | Network interfaces, connections, and programs that can be reached from outside |
| Apps | Installed Flatpak apps, as high as the disk space they use |
| Workshop | Devices, their drivers and firmware updates |
| Tacheles | Programs from elsewhere |
| Ringbahn | The load: more trains, more work |

A build becomes a storm: each program that starts lights up in blue, and in red if it fails, also compilers that live
for 20 milliseconds.

![A build at night: lights fly from the Reichstag to the programs that start](docs/images/build-at-night.jpg)

Other views color the city by kind of file, running programs, latest changes, security or filesystem.
The [city map](docs/city-map.md) says where each fact has its place, and [scope.md](docs/scope.md) what is planned.

![The town hall at night, with lit towers for apps and services, and burnt-out houses for crashes](docs/images/town-hall-at-night.jpg)

A session can be recorded and played again in the page, with a time slider. `just redact` makes a copy without private names.

The [demo](https://rkoslowski.github.io/procpolis/) is such a recording, of a virtual machine in which nothing belongs to anybody. Its
[film](https://rkoslowski.github.io/procpolis/#film) shows one day in the city, with a build in the evening and a crash at night. As a video, it is in the
[release](https://github.com/rkoslowski/procpolis/releases/latest). How both are made is in
[docs/dev-setup.md](docs/dev-setup.md#daily-work).

A million files run at about 60 frames per second on an integrated graphics card, and the first scan of 323,000
files takes about a second.

## Installing it

There are no packages yet: you build it yourself. That happens in a container, so nothing but these three is needed on your
system: `podman`, `distrobox` and `just`.

```sh
git clone https://github.com/rkoslowski/procpolis.git
cd procpolis
just devbox        # build the toolchain image and create the distrobox (once, takes some minutes)
just web-install   # install the web app's dependencies (once)
just run           # build everything and start the city
```

`just run` prints a link such as `http://127.0.0.1:7407/#t=…`. Open it in your browser. The token in the link is the only way
in, so treat it like a password. Ctrl+C ends the city.

| Then | |
| --- | --- |
| `PROCPOLIS_FOLDER=~/projects just run` | Show another folder instead of your home. `/usr`, `/run`, `/tmp` and `/dev/shm` are always there |
| `just sensor-up` | See what only root can see, until the next restart (sudo). `just sensor-up all` also counts system calls and shows which files are read and written |
| `just server-up`, `just link` | After that: the city without a terminal, until you log out |
| `just record`, `just inspect FILE` | Record a session, and check a recording |
| `just test` | Build with sanitizers and run the tests |

It needs a system about as new as Fedora 44 or Ubuntu 26.04, with systemd ([details](docs/dev-setup.md#other-systems)),
and a browser with WebGL 2. Everything else is in [docs/dev-setup.md](docs/dev-setup.md).

## Is it safe?

The city shows a lot about you, so it is built to keep that to itself.

- Only this computer can reach it, and only with the token.
- The program that reads the system has no internet socket and takes no input. The program that talks to the browser can't open any file.
- Nothing is changed on your system: it only looks.

More in the [threat model](docs/security/threat-model.md).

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

## Repository

| Path | Contents |
| --- | --- |
| `collector/` | C++: `common` (RAII, errors), `proto` (encoding, verification), `model` (the world and its IDs), `sources` (reading the kernel), `sensor` (the program that runs them), `ipc` (from sensor to server), `record` (reading recordings), `redact` (removing what is private), `server` (HTTP, WebSocket, writing recordings) |
| `schema/` | `procpolis.fbs`, the protocol contract, and its evolution rules |
| `web/` | The browser city: TypeScript, Vite, Three.js |
| `tests/` | Catch2 unit and end-to-end tests, libFuzzer targets, a test in a real browser, and small recordings that C++ and the browser must replay alike |
| `tools/` | `procpolis-inspect` and `procpolis-redact` for recordings, the demo VM and its film, developer scripts and the privileged-path spike |
| `containers/` | The toolchain image for the distrobox and CI |
| `docs/` | Inventory, ADRs, scope, threat model, setup |

## License

[Apache-2.0](LICENSE). The eBPF programs are dual-licensed BSD/GPL, as the kernel
requires for GPL-only helpers. The font Cantarell in `web/src/fonts/` is under the
[SIL Open Font License](web/src/fonts/OFL.txt).
