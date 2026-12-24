# 18. The sensor talks, the server only listens

- Date: 2026-12-16
- Status: Accepted. Amends [ADR 0002](0002-privilege-split.md): no messages from the server to the sensor.

## Context

ADR 0002 split the collector into a sensor with rights and a server without any. M3 carries it out. Open
questions were what the two say to each other, what happens when one is slow or gone, and how much the
server can give up.

ADR 0002 let the server send "a minimal message set (subscribe, resync)". Every such message would be input to
a program that can read all of the system.

## Decision

**One direction.** The sensor sends, and never reads. Right after accepting the connection it calls
`shutdown(SHUT_RD)`, so the kernel refuses whatever the server tries to send. What a server could want to say is
answered by the connection itself: connecting starts a complete scan (about one second), hanging up ends it. Which
trees to look at is fixed on the sensor's command line.

**Who may connect** is decided by `SO_PEERCRED`: the kernel reports the user of the other side. One user is
allowed, and one server at a time.

**Messages** are `model::Batch`, the type that sources have always handed to the model, as size-prefixed
FlatBuffers (`schema/sensor.fbs`). So no source and not the model had to change. Files are tables with structs in them,
not columns: only C++ reads them, and they are gone a moment later. The first message carries a hash of the schema
files, because an installed sensor can be older than the server. Then there is no compatibility to keep, and the server
says what to do.

**A slow server** makes the sensor wait inside `send()`. The source that waits looks again later and sees what is true by
then. The server in turn reads a message only after it has applied the one before. So nothing piles up anywhere, and
nothing is lost.

**When the sensor goes away**, the server finishes the recording, says so and ends.

**The server confines itself** once everything is open and before it talks to anybody: no new privileges, not
dumpable (no other program of the user can read the token from its memory), and Landlock: no file can be
opened, created or changed; only the token file can be deleted; no new TCP connections or ports; no signals to
others. Landlock is a way for a program without rights to give up even more of them.

**Two ways to run the same programs.** `just run` starts both as the user, without sudo. `just sensor-up` installs the
sensor as a system service with the rights it needs; `just run` then uses that one.

## Alternatives considered

- **Messages from the server, checked carefully**: allows choosing folders in the browser later. But the safest input
  is none. If it is ever needed, a second, unprivileged program can restart the sensor with other options.
- **Merging changes inside the sensor for a slow server** (the original plan for M3): a second copy of the
  model's work, for something that blocking solves by itself.
- **Reconnecting when the sensor restarts**: the new sensor knows nothing about the old one, so all entities would get new
  IDs anyway. Starting the server again does the same without any code.
- **Shared memory**: faster, but sending costs too little to matter: the first scan takes 1.1 s, as it did within one
  program. And memory that another program can change while one reads it is hard to check.
- **Landlock for the sensor too**: not possible. A program under Landlock may not look into processes outside its own
  sandbox, which is the sensor's job.

## Consequences

- Both programs together use 1.5% of one processor when the system is idle, as the one program did before.
- The recording's own folder can't be announced to the sensor any more. `--exclude` hides the whole folder `recordings/`
  from the city. Recording into another folder that is shown makes the recording record itself.
- The observations of one message are limited to 256 MiB: about two million files in a single directory.
- `LeakSanitizer` looks into its own process, so it can't run in a confined server. The tests switch it off for that program
  only.
- seccomp for the server has to wait until it has a systemd unit (M6): done in [ADR 0042](0042-the-server-as-a-user-service.md).
