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
  rather than missed. Its own metadata is read once more after that, because its parent looked at it
  before the watch existed.
- **Every watched directory keeps one open descriptor.** It stands for the directory itself, so a
  rename anywhere above it can't make a lookup land in the wrong place. The server raises its own
  descriptor limit to the maximum it may have.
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
- **The mount table comes from `/proc/self/mountinfo`** and is sent as a whole when it changed. It is
  small, changes rarely, and the kernel only says *that* it changed (`POLLERR` on the open file), not
  what. So a mount is not an entity with an ID of its own, as ADR 0003 had planned.
- **Free space is read every 10 s** with `statvfs`, because no event reports it. This is the only
  timer that runs while nothing happens. Only local filesystems are asked: a network or FUSE
  filesystem whose other end is gone would block the thread.
- **Facts that need a system call of their own are read only where they can exist**: the target of
  symlinks, and the capabilities (`security.capability`) of files that have an x bit.
- **The model stores an array of structs.** Every operation reads or writes most fields of one
  entity. Only the wire format uses columns (ADR 0004).

## Alternatives considered

- **A pool of scan threads**: useful for the full system (2.1 million entries) and cold disks, but
  it has to solve events that arrive for a directory before its watch is registered. Postponed.
- **Applying inotify events one by one** (create, then modify, then move): the kernel merges and
  drops events, so the model would drift from the disk.
- **`listmount()` and `statmount()`** for the mount table: structured data instead of text to parse,
  but new system calls, and the notification would still come from mountinfo.
- **fanotify on the whole filesystem**: no watch per directory, but it needs CAP_SYS_ADMIN. After v1.
- **Watching paths instead of descriptors**: no descriptor per directory, but after a rename every
  path below it has to be corrected before the next lookup, and a lookup in between is wrong.
- **`std::filesystem::recursive_directory_iterator`**: much shorter, but it resolves full paths, one
  race after the other, and reports neither birth time nor mount.

## Consequences

- inotify does not report writes through `mmap`. Such a file updates with its next other event.
- The scan of a cold, slow disk is limited to one request at a time.
- If inotify watches or descriptors run out, part of the city is not live. The page says so.
- Three facts can lag, because no event reports them: the space btrfs allocates after a file was
  written, the link count of a file's other names when one of them is added or removed, and whether
  the target of a symlink still exists.
- To find broken links, the source asks whether their targets exist, also outside the roots. It never
  opens or lists them. A target on a dead network mount blocks the scan until that mount times out.
- A filesystem with a watched root can't be unmounted while the server runs ("target is busy").
- If another program renames directories while the source looks, the model can hold two directories
  inside each other for one tick. The events of those renames are already queued and correct it.
