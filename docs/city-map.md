# City map: where the inventory is seen

Every part of the [inventory](procpolis-inventory.md) has a place in the city
([ADR 0016](adr/0016-every-fact-has-a-place.md)). This is the plan; [scope.md](scope.md) says which row comes when.

| Part of the inventory | Where it is | What you see | From |
| --- | --- | --- | --- |
| Filesystem and storage | The files: folders are districts, files are buildings | Height is size; lenses color rights, types and filesystems | M1 |
| Processors, load | Power station | One tower per processor, filled as far as it is busy | M2 |
| Interrupts, softirqs | Bell tower | One tower per device, the taller the more often it rings | M2 |
| Memory, swap, huge pages, paging | Reservoir | Tanks: how much is used for what, and what moves in and out | M2 |
| Temperatures, fans, battery | Weather station | One tower per sensor, the warmer the redder; a battery is a tank | M2 |
| Kernel version, configuration, taint, livepatches | Citadel, the keep | The tallest tower; one house per build option next to it | M2 |
| LSMs, lockdown, Secure Boot, SELinux, hardening | Citadel, the wall | One tower per protection: green holds, orange could be stronger | M2 |
| Kernel modules | Citadel, inside the wall | One house per module, unsigned ones stand out | M2 |
| System images, boot entries | Shipyard | One building per image: running, waiting for a restart, or kept for going back | M2 |
| Processes | Inhabitants, on the roof of the program they run | One figure per process: height is memory, color is load | M3 |
| Kernel threads | Citadel, the staff | One figure per thread | M3 |
| Processes whose program isn’t in the city | Guest house | One square each for containers and other folders, for those hidden from us, and for deleted programs | M3 |
| Cgroups, systemd units, users | Town hall | Plates inside plates like the real hierarchy, one building per group; a click leads to its members | M3 |
| Namespaces, containers, sandboxes | Town hall | Who shares a sandbox with whom | M3, later |
| Terminals, shared memory (memfd), file locks | Town hall | One building per terminal, shared piece and locked file; a click leads to the processes | M3 |
| Rights, state and disk use of processes | The inhabitants | Colors: safety, user, state, disk use. Everything else is in the inspector | M3 |
| System calls | Gates in the front of the citadel’s wall | Twelve kinds: the wider, the more calls per second; the redder, the larger its share. Only with `just sensor-up syscalls` | M4 |
| Program starts and exits | Light from the citadel to the program | The building glows blue for a start, green for a good end, red for a failure. A build becomes a storm | M4 |
| Which programs start, and how often | Town hall, the registry | One building per program of the last minute: height is starts, red means failures | M4 |
| Interfaces, sockets | City gates and the roads to them | Traffic; gates that are open to the world glow | M5 |
| Pipes, Unix sockets | Roads and tunnels between inhabitants | Who talks to whom | M5, later |
| Unit states, D-Bus, journal | Town hall and newspaper | Units, messages, log lines | later |
| Devices, GPU, storage health | Harbor | One dock per device | later |

A fact without a place in this table still shows up, as a plain building in the quarter "Unsorted".
