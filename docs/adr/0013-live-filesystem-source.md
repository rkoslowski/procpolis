# 13. Live filesystem source: one thread, events as hints

- Date: 2026-12-15
- Status: Accepted. Amends [ADR 0005](0005-concurrency-asio-coroutines.md) (threads)

## Context

M1 shows directory trees and keeps them current without privileges. Measured on the target machine:

- `/usr` and a source folder hold 323,000 entries in 26,000 directories. One thread reads them in
  0.9 s with a warm cache and about 3 s on the first pass. The target is 5 s.
- `/usr` is a read-only composefs image on Fedora Atomic. It can't change while it is mounted.

ADR 0005 planned a pool of scan threads and inotify on the network thread. Both would share the
table of watched directories.

## Decision

- **One `fs` thread** scans, owns the inotify descriptor and the table of watched directories.
  Nothing is shared, so nothing needs a lock. It posts observations to the model thread.
- **Sources speak in natural keys, the model hands out IDs.** The key of a file is device, inode and
  birth time. The birth time tells a new file from a deleted one whose inode number was reused.
- **A directory is watched first and read second**, so a change during the scan is seen twice
  rather than missed.
- **Events are hints, `statx` is the truth.** An event only means "look at this name again". Names
  are collected for one tick and each is checked once.
- **A listing is the complete truth about one directory.** Names missing from it are gone. Startup,
  new directories and recovery after a lost-events overflow all use this one code path.
- **Directories are opened with `openat2`** and `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS |
  RESOLVE_NO_XDEV`. The kernel guarantees that a lookup stays below the root, even while someone
  renames directories.
- **Mount boundaries come from `STATX_MNT_ID`.** A btrfs subvolume has its own `st_dev` without
  being a mount, so comparing `st_dev` would stop too early.
- **Read-only mounts are not watched.**
- **The model stores an array of structs.** Every operation reads or writes most fields of one
  entity. Only the wire format uses columns (ADR 0004).

## Alternatives considered

- **A pool of scan threads**: useful for the full system (2.1 million entries) and cold disks, but
  it has to solve events that arrive for a directory before its watch is registered. Postponed.
- **Applying inotify events one by one** (create, then modify, then move): the kernel merges and
  drops events, so the model would drift from the disk.
- **fanotify on the whole filesystem**: no watch per directory, but it needs CAP_SYS_ADMIN. After v1.
- **`std::filesystem::recursive_directory_iterator`**: much shorter, but it resolves full paths, one
  race after the other, and reports neither birth time nor mount.

## Consequences

- inotify does not report writes through `mmap`. Such a file updates with its next other event.
- The scan of a cold, slow disk is limited to one request at a time.
- If the kernel runs out of inotify watches, part of the city is not live. The page says so.
