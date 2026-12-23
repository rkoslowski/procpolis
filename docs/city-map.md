# City map: where the inventory is seen

What has a **place** or changes the **look** of the city ([ADR 0028](adr/0028-fewer-stronger-rows.md)). Everything else
that is kept is a detail in the inspector. [scope.md](scope.md) has every row, its form and its track.

| Part of the inventory | Where it is | What you see | From |
| --- | --- | --- | --- |
| Folders and files | The files: folders are districts, files are buildings | Height is size; a building flashes when it changes | M1 |
| File types, rights, filesystems, SELinux labels | The files | Five lenses: what a file is (program, library, script, text, …), "more rights or anyone may change it", filesystem, SELinux labels, running programs and the libraries they use | M1, T1, R5 |
| Mounts, disks | A mount starts a district on its own ground; the quarter Storage in the east, a station of the U-Bahn cut open: each disk is a tunnel with a train, as long as the disk is large, its partitions are halls above it, and LUKS or LVM lie above those | How full the ground is. The lamps of a hall are on when it is in use; where files are mounted, a lit shaft leads up to an entrance on the street. An encrypted partition has a vault door, open or closed. What only behaves like a disk (zram, loop) is a car in the yard | M1, R4 |
| Page cache | The files | Lit windows: files that are in memory | R5 |
| Processors, load, GPU, energy | Power station | A cooling tower per core with steam for its load, a hall per processor with lit windows, coal wagons for programs that wait, a load tower, dials for the pressure, power lines for the watts. In front of it a cinema per GPU: its front shows how busy it is, its posters the memory in use | M2, R4, R5, M6 |
| Interrupts, softirqs | Bell tower | The Carillon: a bell per device in the tower, one per kind of call between processors in the left frame, and one per kind of follow-up work in the right one. A bell that rings hangs askew and shines, from blue to red the more often it rings; a silent one is plain bronze | M2, M6 |
| Memory, swap, huge pages, paging | Gasometer | One tank with a ring for each use of memory, as high as its share; the ring of glass is what the kernel can give away at once, and the frame above it is empty memory. In front of it swap (a ball when compressed), blocks for huge pages, and pumps with arrows for what moves in and out; a flare burns while the kernel ends programs | M2, M6 |
| Temperatures, fans, battery | TV Tower | The sphere shines in the color of the sensor that is closest to its limit, visible from everywhere. At its foot a thermometer per sensor with a red mark at its limit, a fan per fan, a cabinet per electric meter, batteries filled as far as they are charged, and chargers with a cable when plugged in | M2, M6 |
| Kernel version, taint, livepatches, saved crashes | Reichstag, the house | The name over the portico; a red light in the dome while the kernel reports errors; a scaffold per livepatch; how many crash reports it saved, and the last | M2, R3, M6 |
| Protections: lockdown, Secure Boot, SELinux, hardening, module signing, IMA, EVM, Thunderbolt | Reichstag, the lawn | One flag per protection: at the top it holds, orange and half way down it could be stronger, a bare pole has nothing to judge. SELinux has the large flag on the roof | M2, R1, R4, M6 |
| Security modules (LSMs) | Reichstag, the way to the door | One check each, in the order in which the kernel asks them | M2, M6 |
| Holes in the design of processors | Reichstag, the dome | One pane each: clear is safe, dark is not | M2, M6 |
| Kernel modules | Reichstag, beside the house | One office per module, the larger the higher; unsigned ones orange | M2, M6 |
| eBPF programs that processes hold | Reichstag, behind the house | A stack of site offices per kind of program, its holders as people | R1, M6 |
| System calls | Reichstag, behind the columns | Twelve doors, one per kind: the wider the light, the more calls per second. Only with `just sensor-up syscalls` | M4, M6 |
| Kernel threads | Reichstag, the four towers | One place for all, with a list | M3, M6 |
| Audit log | Reichstag, behind the house | A listening station: one white dome per type of record, the larger the more; one says whether the log is read | T1, M6 |
| SELinux denials | Reichstag, in front of the checks | One barrier per broken rule: closed when refused, open when only noted | T1, M6 |
| System images | Shipyard | The Westhafen: a ship per image. The one that runs lies in the water with lights on and a green flag, the one that starts next waits on the slipway with a blue flag, and those kept for going back lie gray in the dry dock. The board on the warehouse has a line for each entry of the boot menu. The running ship tells how long this boot took, phase by phase | M2, R3 |
| Processes | The building of the program they run | A click on it lists them. No shape of their own until M6 ([ADR 0023](adr/0023-plain-until-the-data-is-there.md)) | M3 |
| Program starts, exits, crashes, OOM kills | The building of the program | Blue for a start, green for a good end, red for a failure, purple if the kernel ended it because memory ran out; crashes and OOM kills also have a building in the town hall. A process says which signals it got, and from whom | M4, R3, R6 |
| Files that are read or written now | The building of the file | A faint blue-green glow for reading, orange for writing. Only with `just sensor-up files` | R6 |
| Processes whose program isn't in the city | Guest house | The Tacheles, a ruin, for deleted programs: the file is gone, its people are still there. In front of it an inn with flags for programs in folders the city doesn't show, and a house with closed shutters for those hidden from us. The more people, the more windows are lit; those of compounds live there | M3, R2 |
| Containers, toolboxes, Flatpak apps, VMs, other sandboxes | Compounds, east of the City gates | One compound each, with its processes; red when it has a way out to the host. Beside them, processes that share namespaces without being a known container | R2 |
| Control groups and systemd units, users | Town hall | Plates inside plates like the real hierarchy, with what systemd says about each unit; units without processes in a section of their own, failed ones red; frozen groups blue; how well a service is locked in, as a way to group the inhabitants | M3, R3 |
| Timers and the clock | Town hall, the timetable | One building per timer, with what it starts and when; the clock green when synchronized; cron and at only where they exist | R3 |
| Which programs start, and how often | Town hall, the registry | One building per program of the last minute: height is starts, red means failures | M4 |
| Warnings, errors and crashes | Town hall, on the unit; sections Journal and Crashes | A unit is red while it wrote errors to the journal in the last hour; what has no building gets one in Journal; each program that crashed since the boot is a red building in Crashes | R3 |
| Devices: PCI, USB, input | Workshop, in the east | One building per device, by how it is connected, with its driver, module and IOMMU group; gray without a driver; the root of each USB bus low. A new device lights up, a removed one stays for ten minutes, flat and gray | R4 |
| Interfaces, neighbors | City gates | One gate per interface, as tall as its traffic; the main gate has the default route; devices of the local network wait outside | M5 |
| Sockets | City gates: doors, connections, local sockets | A door is red when it listens to every network and the firewall lets it through; the firewall's zones stand next to the gates. Connections are as tall as what they carried. Local sockets (display, message bus) with their clients. A socket that systemd made says which unit it starts | M5, R3 |
| Devices | Workshop | One building per device (PCI, USB, input, camera, microphone), appearing and vanishing live; camera and microphone light up while in use | R4 |
| Pipes, shared memory, traffic between processes | Roads and tunnels between buildings | Who talks to whom | M6 |

A fact without a place in this table still shows up, as a plain building in the quarter "Unsorted".
