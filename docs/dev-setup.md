# Development setup

Procpolis is developed on Fedora Bluefin (image-based). The host stays untouched: the toolchain
lives in a Fedora 44 distrobox, and the collector runs on the host. Reasons: [ADR 0012](adr/0012-dev-environment.md).

## One-time setup

On the host, in the repository root:

```sh
just devbox
```

This builds `localhost/procpolis-dev` from `containers/dev.Containerfile` and creates the
`procpolis` distrobox from `containers/distrobox.ini`. It runs rootless and needs no sudo. Run it
again whenever the Containerfile changes. `distrobox rm procpolis` removes the box.

Then install the web app's dependencies once (and again whenever `web/pnpm-lock.yaml` changes):

```sh
just web-install
```

## Daily work

- `just build`, `just test` and the other build recipes work from the host and from inside the
  box; on the host they enter the box themselves.
- `just run` builds everything (release) and the web app, starts the sensor and the server on the host
  and prints a URL with an access token. Open it in your browser. Ctrl+C stops both.
  It shows `/usr`, your home folder, `/run`, `/tmp` and `/dev/shm`. For another folder of your own, set
  `PROCPOLIS_FOLDER`, once (`PROCPOLIS_FOLDER=~/projects just run`) or for good in the profile of your shell. `just sensor-up`
  takes the same setting. Once that sensor runs, `just run` shows the folder that `sensor-up` was started with. A home with a million
  files takes about 15 to 30 seconds to read, and the city grows meanwhile. For completely other trees, start the two programs yourself (`--help` explains the options):

  ```sh
  build/release/collector/sensor/procpolis-sensor --root DIR --socket /run/user/$UID/sensor.sock &
  build/release/collector/server/procpolis-server --web-root web/dist --sensor /run/user/$UID/sensor.sock
  ```

- `just record` does the same and records the session to `recordings/<date>.ppr`. Ctrl+C finishes the
  file and prints a checksum of the final state; `just inspect recordings/<date>.ppr` replays the file
  and prints the same one. A recording holds the name of every file in the city, so it is readable only
  by you, ignored by git, and not meant to be shared.
- `just server-up` runs the server without a terminal, next to the sensor of `just sensor-up`, until you log out. `just link` prints its address,
  `just server-down` ends it (ADR 0042).
- `just browser-test` opens a small made-up city in a real browser and checks the whole way from the folder to the page.
- To look at a recording again, open `/#replay` on the page and choose the file. It stays in the browser.
- `just redact recordings/<date>.ppr shared.ppr` makes a copy without names of people, files and networks (ADR 0041). It fails, and leaves no file,
  if your user name or the name of the computer is still in it. A public recording comes from the demo VM all the same (ADR 0009).
- The public demo comes from a virtual machine in which nothing belongs to anybody (`tools/demo/`, ADR 0009). It needs QEMU and `/dev/kvm`, no sudo:
  1. Download `Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2` (584 MB) from [Fedora](https://fedoraproject.org/cloud/download) and check its checksum.
  2. `just demo-vm IMAGE` installs programs from Fedora in it, about a minute. Keep the image where it is: the machine's disk builds on it.
  3. `just demo-record` plays the scene (notes, a build of git, a service that crashes), records and redacts it, about two minutes. Each run
     begins with the same disk, and without the internet. The result is `build/demo-vm/demo.ppr`, and the same with `.gz`.
  4. `just demo-film` films the recording: `build/demo-film/procpolis.mp4`. The storyboard is a list of scenes in `web/src/ui/film.ts`: when in the
     recording, at what time of day, from where to where the camera goes, and the words. The clock of the page waits for each picture, so the
     film is smooth on a slow computer, too. On the demo page, "Watch the film" or `/#film` plays the same scenes live. Try out a scene with
     `node tools/demo/film.mjs build/demo-site OUT --size 960x540 --stills 3 --scenes 4` in the box.
  5. `just demo-site` builds the website with the recording: `build/demo-site`. To look at it:
     `python3 -m http.server 8080 --bind 127.0.0.1 --directory build/demo-site`, then open `http://127.0.0.1:8080`.
- To put the demo website online (ADR 0009):
  1. Once: on GitHub under Settings, Pages, choose "GitHub Actions" as the source.
  2. Make a release with the files `demo.ppr.gz` (from `build/demo-vm/`) and `procpolis.mp4` (from `build/demo-film/`).
  3. Start the workflow "demo website" under Actions, on `main`. It takes the recording of the newest release.
- Frontend work with hot reload, in two terminals:
  1. `just run-dev` starts sensor and server and admits the Vite origin (`--allow-origin`, development only).
  2. `just web-dev` starts Vite inside the box. The box shares the host's network, so
     `http://127.0.0.1:5173` works from the host browser. Open it with the token from step 1:
     `http://127.0.0.1:5173/#t=<token>`. Vite forwards `/ws` to the server.
- `just` alone lists every recipe. `just ci` runs the CI checks locally.
- A shell in the box: `distrobox enter procpolis`.

## VS Code

- Install the clangd extension (`llvm-vs-code-extensions.vscode-clangd`) and disable the Microsoft
  C/C++ IntelliSense engine for this workspace.
- `.vscode/settings.json` points clangd to `tools/dev/clangd`, which runs clangd inside the box.
  Paths match because your home directory is the same inside and outside.
- clangd reads `build/dev/compile_commands.json`, so run `just build` once before opening C++
  files.

## The privileged spike (M0)

`just spike-priv` proves the privileged path before M3 depends on it. It copies a small test
binary to `/usr/local/libexec/procpolis/` (sudo), runs it four times as a transient systemd unit
with `DynamicUser=yes` and different ambient capabilities, then removes it again. Each run
reports whether it could list and read `/proc/1/fd`. The results are in
[ADR 0012](adr/0012-dev-environment.md).

## Privileged runs (from M3)

Without rights, the city lacks much: the programs of other users, their open files, folders that only
root may read. `just sensor-up` (sudo) installs the sensor as a service that may see them:

- It copies the sensor to `/usr/local/libexec/procpolis/`, because SELinux doesn't let systemd start
  programs from a home directory, and
  [the unit](../deploy/systemd/procpolis-sensor.service) to `/run/systemd/system/`, where it is gone
  after a restart of the system. It runs as the user `procpolis-sensor`, which is locked and owns nothing.
- `just run`, `run-dev` and `record` use that sensor as long as it runs. The server still runs with your
  rights, without sudo.
- `just sensor-up syscalls` also counts the system calls of all programs, for the doors of the Reichstag. Each call then
  takes about 50 nanoseconds longer ([ADR 0022](adr/0022-system-calls.md)).
- `just sensor-up files` also shows which files are read and written at this moment: they light up. Each read and write of the
  system then takes a fraction of a microsecond longer ([ADR 0032](adr/0032-signals-and-file-use.md)). `just sensor-up all` does both.
- After a change of the sensor or the schema, run `just sensor-up` again.
- `just sensor-down` stops and removes it and its user; `journalctl -u procpolis-sensor` shows its log.

`just service-test` tries the same without sudo, in a container and in a virtual machine that have their own systemd.
`just bpf-test` tests the eBPF programs, also in such a virtual machine. Both need `/dev/kvm`, and the toolchain image as
`just devbox` builds it.

While it runs, every program of yours can connect to it and see what it sees
([ADR 0019](adr/0019-the-view-of-pid-1.md)).

## Other systems

The city was run on 2026-12-23 in two fresh virtual machines, Fedora Cloud 44 and Ubuntu Server 26.04, each with and
without `just sensor-up`. The programs were built as described above and copied there. All of it worked on both: files,
processes, services, network, containers, and as a service also program starts, signals, file accesses, system calls and
the audit log.

**How new a system must be**: the server needs glibc 2.38; the sensor needs glibc 2.43, libsystemd 257 and libbpf 1, which
Fedora 44 and Ubuntu 26.04 have. On Ubuntu 24.04 the server starts, but the sensor doesn't. The C++ library is linked in, so it
doesn't matter.

| What | Fedora without images | Ubuntu |
| --- | --- | --- |
| Shipyard | One ship, the system that runs. No versions to go back to | The same, and no boot menu: only entries as systemd's boot loader specification describes them are read |
| Flag on the Reichstag | SELinux | AppArmor. Its refusals are seen, but not which profile a file belongs to, and there is no view by label |
| Firewall | Server editions tell the rules only to an administrator, so the city says that it doesn't know them | `ufw` is not read. Only firewalld is, if it is installed |
| Snaps | – | Their disks are in Storage and their mounts in the list. They have no place of their own |

Not tried there: a desktop (sound, camera, battery, Wayland), Secure Boot, and building on Ubuntu itself.
