# 34. Flatpak apps and container images are summaries, not files

- Date: 2026-12-23
- Status: Accepted. Amends [ADR 0029](0029-compounds.md): what is installed appears, not only what runs.
  Follows the rule of [ADR 0028](0028-fewer-stronger-rows.md).
  Amended by [ADR 0035](0035-a-center-on-the-spree.md): runtimes have no building, images stand at the container terminal

## Context

ADR 0029 shows an app or a container only while it runs. What is installed takes a lot of the disk, and the city says nothing
about it. Scanning those folders like any other would show it in the wrong way. On the development machine, Flatpak's
installation has 530,000 entries and the container storage of one user 253,000, more than the 405,000 files of the whole city. Their
names are hashes or repeat what is in `/usr`, and nobody would learn from them which app they belong to.

Adding sizes up is wrong too. Flatpak hard-links the files of apps and runtimes into its own repository, and images share layers:

| | Added up one by one | On the disk |
| --- | --- | --- |
| Flatpak apps and runtimes | 22.9 GiB | 16.6 GiB |
| 21 container images | 18.1 GiB | 9.7 GiB |

## Decision

**One building per installed app, per runtime and per container image**, for the system-wide installation and that of the user.

| | Flatpak | Container images |
| --- | --- | --- |
| Height | Disk space it uses | Disk space it uses |
| Kind | App or runtime | Image |
| Lit | The app is running | A container from it is running |
| On click | Version, permissions, its runtime | Name and tag, number of layers, the containers that use it |

**Shared space.** The height is everything a thing uses, shared or not. A click says how much only it uses. The total of the quarter
counts everything once. Flatpak's repository is a building of its own, for what no installed app or runtime uses.

**Running apps and containers stay compounds.** Each is linked to the building of its app or image.

**Where it is read.** Flatpak: the folders of the installation, with `metadata` (permissions, runtime) and `deploy` (version). Podman:
`images.json`, `layers.json` and `containers.json`. Both are written by others, so they get size limits, tests with hostile input and
a fuzz target, and files of a user are only read if that user owns them (ADR 0029).

**A counter in the sensor adds up the disk space.** It remembers each inode once, and sends totals, never a file name. After the first
count, only new apps and layers are counted, and Flatpak's repository after each change of the installation.

**The file scanner skips these folders**, if a root of the city ever contains them.

**Everything else stays file by file**: `/usr`, `/etc`, `/boot`, the rest of `/var`, the ostree repository of the system, and also
`node_modules`, `.git` and caches. That is a rule for the day a root contains them. Most of them are in no root today, and this
decision doesn't add any.

## Alternatives considered

- **Sizes from the files' own records** (`deploy`, `layers.json`): no counting, but they give the size of the content, not the disk space,
  and don't know what is shared.
- **Each shared file split among those who use it**: heights add up to the total, but installing one app would shrink others.
- **Asking Flatpak and Podman**: the sensor takes no input from services of a user (ADR 0018, ADR 0029).

## Consequences

- No change of the protocol: apps, runtimes and images travel as facts (ADR 0015).
- No new right: the sensor's service has `CAP_DAC_READ_SEARCH`. Without it (`just run` alone), the system-wide images are missing and some
  folders of the user's storage can't be counted, and the city says so.
- Counting Flatpak took 1.2 s when the kernel had everything in memory. After a restart it takes longer; that is not measured.
- Docker's images are left out, as its containers are not recognized either (ADR 0029).

## As built

What the decision left open, or what turned out differently:

- **Add-ons are part of what they extend.** On the development machine, 70 of 77 runtimes are add-ons such as translations and
  drivers. Those that name something installed are counted with it. The other 18 have a building of their own that says what they were made
  for. That doesn't mean they are unneeded: themes and 32-bit parts are used by several.
- **After a change, the whole Flatpak installation is counted again**, not only new apps: each file has to be compared with all others to know
  what is shared. Between changes, nothing is counted, and the sensor rests at least 20 times as long as a count took. Layers never change, so
  each of them is counted once.
- **The first count comes after the list**: names, versions and permissions are there at once, and the heights follow some seconds later.
- **Permissions are those of the installation.** What the user changed (`flatpak override`) is not read.
- **Images are counted without what containers wrote**: the layer of a container is no part of its image.
- **Only the overlay driver** of the container storage is known, Podman's default. With another one, its images are missing.
- **An installation that is created while the sensor runs** is skipped by the file scanner only after the next server connects.
- The totals match an independent count: 18.2 GiB for Flatpak with everything in its folder, 9.7 GiB for the images.
