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
| Processes, threads, kernel threads | Inhabitants, next to the program they run; kernel threads stay in the citadel | Who runs, as whom, and how busy | M3 |
| Cgroups, systemd units | Zones around inhabitants | Walls with a meter for processor, memory and I/O | M3 |
| Namespaces, containers, sandboxes | Walled compounds | Who shares a wall with whom | M3, later |
| System calls | Gates in the wall of the citadel | How often each one opens | M4 |
| Program starts and exits | Flashes from the citadel to the program | A build becomes a storm | M4 |
| Interfaces, sockets | City gates and the roads to them | Traffic; gates that are open to the world glow | M5 |
| Pipes, Unix sockets, shared memory | Roads and tunnels between inhabitants | Who talks to whom | M5, later |
| systemd, D-Bus, journal | Town hall and newspaper | Units, messages, log lines | later |
| Devices, GPU, storage health | Harbor | One dock per device | later |

A fact without a place in this table still shows up, as a plain building in the quarter "Unsorted".
