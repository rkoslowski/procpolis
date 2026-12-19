# 28. Fewer, stronger rows: a row stays if it teaches and fits

- Date: 2026-12-19
- Status: Accepted. Supersedes [ADR 0016](0016-every-fact-has-a-place.md). Keeps [ADR 0023](0023-plain-until-the-data-is-there.md)
  (all data first, the beautiful city last) and [ADR 0018](0018-sensor-link.md) (the sensor takes no input).

## Context

After M1 to M5 and part of T1, 109 of the 230 inventory rows worked. ADR 0016 promised a place in the city for every
fact. Followed to the end, that makes the city a pile of everything that can be measured: a block per terminal, per
locked file, per route, per build option of the kernel. The goal of the project is to **learn about this system**, and a
city that shows everything is overwhelming. Some rows were also only possible with rights the user declined on
2026-12-18 (`CAP_SYS_ADMIN`, `CAP_NET_ADMIN`, `CAP_AUDIT_CONTROL`), or would read the user's session bus, which neither
the sensor (its own user) nor the server (opens nothing) can reach.

## Decision

**A row stays only if it teaches something about this system and fits the city naturally.** The user and Claude went
through all 13 sections of the inventory on 2026-12-19, row by row. Each kept row has one of three forms, recorded in
the column Form of `docs/scope.md`:

- **Place**: a building, district, ground or light of its own.
- **Look**: it changes how existing buildings look: height, color, a mark, a lens.
- **Detail**: it is only in the inspector, when you click or hover.

**Rows were dropped** for these reasons, each written next to its row: they need a declined right; they live on the
user's session bus; they would put private data into every recording (DNS lookups, D-Bus messages) or ask outside
services (reverse DNS); they are large eBPF work with abstract output (futexes, workqueues); or the name already says it
(hidden files). 45 rows are out now, 28 of them new.

**Ways in without new rights** were found during the review and replace dropped plans: firewalld, rpm-ostree and
fwupd answer read-only questions over D-Bus to anyone, and the journal (with the kernel's messages, as `dmesg_restrict`
is 1) can be read through sd-journal with `CAP_DAC_READ_SEARCH`, which the sensor already holds.

**Places that only showed that something was measured go**, and their data stays in the inspector: the town hall
sections for terminals, file locks and shared memory; the blocks for addresses, routes, rules and pipes in the City
gates; the section "Build options" of the citadel. File lenses shrink from eleven to five.

**New places** where the data forms a whole: compounds (containers, toolboxes, Flatpak apps, VMs), the workshop
(devices), the storage stack (disks under the city), the timetable (timers and the clock), a GPU tower.

**Lit windows** (which files are in the page cache) are swept slowly over all files instead of "where you look":
the browser can't tell the sensor where to look, because the sensor takes no input (ADR 0018).

The remaining work is re-cut into seven tracks R1 to R7, ordered by the interface each one teaches.

## Consequences

- A new idea for the city has to say which form it takes and what it teaches; "we can measure it" is not enough.
- Dropped rows can come back, with a reason in `docs/scope.md`, like any change of scope.
- The collector still reads what stays as Detail; only the web app loses places and lenses.
- About 77 rows are left before M6, most of them details.
