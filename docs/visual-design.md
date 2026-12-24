# Visual design: what every inventory row looks like

The style is the Berlin of today, built by code ([ADR 0033](adr/0033-berlin-from-a-kit.md)). Decided with the user on
2026-12-22: the buildings for files, their meaning, and the Berlin model of each quarter. How the single rows look inside a
quarter is still a draft, settled when that quarter is built. The forms Place, Look and Detail come from
[scope.md](scope.md) (ADR 0028).

The models are simplified so that you recognize them, not exact copies.

## 1. The visual language: one meaning per channel

So that looks never collide, each visual channel carries one kind of meaning everywhere in the city:

| Channel | Means | Example |
| --- | --- | --- |
| Ground | Where something lives: a folder, a mount, a quarter | A district is paved ground with an uneven outline, and a subfolder a lighter one inside it |
| Footprint and height | How big it is (in stages: shed, house, block, tower, skyscraper) | A 2 GB file is a skyscraper |
| Shape | What kind of thing it is | A program is a brick Gewerbehof, a library a long warehouse |
| Base color | Calm, by kind; only a lens recolors | A lens "More rights" paints the rest gray |
| Lit windows | Activity going on inside, now | A program with running processes has lit windows, more of them for more processes, and warmer light the harder they work: from soft yellow to bright orange. At night the light falls on the street, so it shows from far away too |
| Glow, for a moment | Something just happened | On the edge of the roof and on the street. Blue: started; white: changed; red: failed, which stays for ten seconds and isn't covered by the others |
| Marks on the roof | Something is wrong or special, and stays | A red beacon for a failed unit, smoke for a crash |
| Motion | Flow: work, data, traffic. The more, the faster; what stands still has nothing to do | Turbines turn with the clock rate, the turntable of a disk turns while it is read or written, vans drive through the gate while a program sends |
| Rising and sinking | A file is new, or was deleted | A house comes out of the ground, or goes into it, in less than a second. Never with reduced motion |
| A light in the air | The kernel starts a program (execve) | From the dome of the Reichstag to the program, blue like its glow. At most 24 at a time, and never with reduced motion |
| Ring | What is selected | A white ring around the building of the selected process |
| Sky and weather | The vitals of the whole machine | Heat haze with temperature, fog with memory pressure |

**Names**: only landmarks and the Ringbahn have a white sign. All other names are plain text, and folders get one only when they are
large on screen.

**The page around the city** is a network map of the S-Bahn: the landmarks are stations on two lines, and a red station needs attention
([ADR 0039](adr/0039-the-page-is-a-network-map.md)). The "info panel" and the "inspector" in this document are the card of what is
selected.

## 2. Quarter by quarter (Place and Look rows)

### The center on the Spree

The Spree winds through the city, with a promenade, a road and bridges ([ADR 0037](adr/0037-a-city-on-a-river.md)). Houses surround
the center on all sides: each bank gets about half of the files, those of the system first, from the north on
([ADR 0043](adr/0043-both-banks-get-the-same.md)). The landmarks stand in the inner city on both banks: side by side in a small city, and with whole
districts between them in a large one. One meter of a landmark is as long as one of a house
([ADR 0035](adr/0035-a-center-on-the-spree.md)).

| Bank | From west to east |
| --- | --- |
| North | Power (Power station, Fire station); government (Reichstag, TV Tower, Town hall); harbor (Shipyard, Container terminal) |
| South | Storage (Gasometer, disks); City gates, across the river from the TV Tower; programs (Apps, Workshop, Tacheles) |

Once the landmarks are spread, the **Ringbahn** runs around them on a viaduct of brick, with red and ochre trains in both directions. They
show the load of the last minute: a train for each tenth of what the processors can take on. With ten, every processor has work; with up to
twenty, programs wait. The label says the number, and a click opens it in the info panel.

A landmark that has nothing to show on this machine is a small park. When there are more things than fit, one stands for several,
and its label says so.

### The districts: the files

| Row | Looks like |
| --- | --- |
| Directory tree | A folder is connected ground with uneven borders and round corners, inside that of its parent ([ADR 0036](adr/0036-districts-made-of-plots.md)). The deeper it lies, the lighter its paving. Around large folders (60 plots or more) run streets with asphalt, white lines, trees and lamps |
| Free places in a folder | Park with trees: room for more files here, at least an eighth of each large folder. The largest parks have paths and a pond, like the Tiergarten |
| Deleted files | A bare lot of sand, until a new file takes it. Its neighbors of the same house show bare brick walls |
| Files that are alike | Up to 12 texts, or 12 files of source code, that are neighbors in one folder and have about the same size form one house: rows, corners and blocks around a yard. Each file is a section with its own door, and a low wall on the roof shows where it ends. The info panel says how many files share the house |
| File metadata | Size is the stage and height; the age could weather the facade (old = darker) |
| File types | Shape: a directory is a plaza, a file a building, everything else a kiosk with a signpost |
| Content type | Shape of the building, see the table below |
| Mount tree | No ground of its own: a mount looks like any other folder. The info panel names the filesystem of a file |
| Filesystem types, Volatile dirs | The view "Filesystem" (recolors). No ground of its own |
| Disk usage | The roundhouse in the center, see Storage |
| setuid / world-writable / capabilities | The view "Security" (recolors), in three groups; the inspector says which right it is |
| File change events | White glow |
| Live file I/O | White glow while written (`just sensor-up files`); who reads is only in the inspector |
| Lifecycle events, exit codes | The program's building glows: blue at a start, red when it failed. A good end doesn't show |
| Shared libraries | The view "Running programs": warehouses in use; who uses one is in its inspector |
| OOM kills | Red glow, and a burnt-out house in the Town hall |

**What a file is** (shape), each in five sizes, from the shed of an almost empty file to the tower of a huge one:

| File | Building |
| --- | --- |
| Program | Gewerbehof: red brick, large arched workshop windows, a chimney |
| Library | Long warehouse of yellow brick with many loading doors |
| Text, documents, settings | Mietshaus: the ochre house that grows from Laube to Hochhaus |
| Script or source code | Office block with a stone grid. One building for both, decided on 2026-12-23: the data has one category for them |
| Pictures, sounds, media | Baugruppe: white, wood, a lot of glass |
| Archive | Grain silo: round tubes of light concrete, so nobody takes it for the brick of programs and libraries |
| Link, socket, pipe, device | Kiosk with a signpost: it leads somewhere else. Always the same size |
| Unknown | Plattenbau: plain, and nothing says what is inside |

The sizes begin at 0, 2 KB, 8 KB, 48 KB and 10 MB. Only the last one is a tower. As part of a house, a text or a file of source code has 3 floors
from 2 KB, 5 from 8 KB, 7 from 48 KB and 10 from 1 MB. Smaller and larger ones always stand alone.

**The edge** of the city is uneven, with bays and tongues, and the same for the same files. **Around the city** lie meadows and woods that fade out in the haze. They mean nothing. Trees and lamps have a fixed budget, so they
cost the same in a city of any size.

### Inhabitants: the processes

| Row | Looks like |
| --- | --- |
| Process list | Lit windows in the building of the program, more of them for more processes. A white ring marks the building of the selected one |
| CPU usage | How warm that light is: soft yellow at rest, bright orange once they keep a whole processor busy |
| State, zombies and orphans, I/O counters, memory, traffic | Only in the inspector and in the groups of the list |

**Roads** lead from the selected process or building to everything it is connected with, high over the houses:

| Color | Leads to |
| --- | --- |
| Orange | The network: one road per program to its van at the City gates. Lights run outward for what is sent and inward for what is received, more of them for more bytes. A silent road is thin and faint |
| Turquoise | Other programs on this computer, over pipes or local sockets |

Only the network has lights, because only for TCP does the kernel say how much flows. The legend in the inspector counts all of them,
and says how many are pipes. The libraries of a process are a list in its inspector.

**Views** (`Color by`): Normal, Running programs, Kind of file, Recently changed (in the last hour, day or week; sorted again once a
minute), Security (runs with extra rights; anyone may change it; extra rights for some users) and Filesystem.

### Power station: processors, watts and battery

**Berlin model:** a generic Kraftwerk with big cooling towers. The steam above them is the load.

| Row | Looks like |
| --- | --- |
| CPU topology | One cooling tower per core, its hardware threads as machine halls at its foot. With more than 16 cores, a tower stands for several, and its label says so |
| CPU usage | The busier a thread, the more windows of its hall are lit; the busier the core, the higher and faster the steam |
| CPU frequency and idle states | The turbine that lies on the roof of the hall turns with the clock rate, once a second at 5 GHz, and stands while there is nothing to do |
| Energy use | In front of the plant a substation with gray transformers, and the power lines behind it. Both shine from blue to red with the watts |
| Power and battery | Ten white containers with a strip of light each: one per 10% of charge, orange when nearly empty. One post beside them, green when plugged in |
| GPU | A field of twenty solar panels: the busier the graphics card, the more of them shine. "Load unknown" when the driver doesn't say. A card without a GPU of its own (DisplayLink) is only in the info panel |
| Load average | The trains of the Ringbahn, see "The center on the Spree". A small city has none, so there it is only in the info panel |
| Run queue per CPU, pressure (PSI), memory of the graphics card | Only in the info panel |

### Fire station: interrupts

**Berlin model:** a fire station of brick from around 1900, with a tower for the hoses. It is small: this is less important.

| Row | Looks like |
| --- | --- |
| Interrupts | A red gate per device; the lines of one device share it. The lamp above it flashes while the device calls, the more often the faster and the redder, but never more than three times a second. Without a call it is dark |
| Softirqs, calls between processors | Only in the info panel |

### Gasometer: memory

**Berlin model:** the Schöneberg Gasometer. The tank of a real one is a telescope of rings that rise in the steel frame. Here, each
ring is one use of memory, so a look at it says how much is in use and for what.

| Row | Looks like |
| --- | --- |
| System totals, Kernel memory, Kernel memory use | Rings as high as their share, from below: kernel (slate), drivers (sand), programs (red), shared memory (ochre). On their lid stands a ring of milk glass: copies of files, which the kernel can give away at once. The empty frame above is empty memory. The label on the frame says how much is in use |
| What the kernel counts nowhere | The ring "Drivers": what remains when all other parts are counted, mostly memory of a graphics chip without its own |
| Huge pages and THP | Only in the info panel |
| Swap, zram and swap | zram is a ball, because gas under pressure is kept in balls, with a scale; swap on a disk is a small gas holder that rises |
| Paging activity | A pump house for each kind. Arrows on its pipe point to the tank or away from it, and their color says how much; no arrows, no work. They travel along the pipe, the more is moved the faster |
| Programs that the kernel ended because memory ran out | A flare, whose flame flickers while it happens |

### TV Tower: temperatures and fans

**Berlin model:** the TV Tower with its real height of 368 meters, visible from everywhere.

| Row | Looks like |
| --- | --- |
| Temperatures | The bands of windows around the sphere shine from blue to red, for the sensor that is closest to its limit. That is not always the hottest one: each part has its own. The label over the sphere says the highest temperature. At the foot stand the three thermometers that are closest to their limit: the height is the temperature, the color how close it is, and a red mark is the limit, where the driver tells |
| Fans | Computer fans as large as houses, flat in low cooling units. The blades turn with their speed, a hundred times slower than the real ones; the ring of light goes from dark to red the faster they are |
| The other thermometers, voltage, current, power, clock rates | Only in the info panel |

### Reichstag: the kernel and its protections

**Berlin model:** the Reichstag with its glass dome, and beside it the Paul-Löbe-Haus. No walls: a row of security bollards protects it.

| Row | Looks like |
| --- | --- |
| Version and build config | The building itself, with the version as a label over the portico, where the real one has its inscription |
| Kernel log | A red light in the dome while the kernel wrote errors |
| Secure Boot, lockdown, Yama, hardening sysctls, module signing, Thunderbolt | Security bollards before the lawn, two to three times larger than real ones: up with a green ring when the protection holds, half up with an orange ring when it could be stronger, sunk into the ground when it is off or there is nothing to judge |
| SELinux mode and policy | The large flag on the roof: at the top and green, half way down and orange, or a bare pole |
| Active LSMs, SELinux denials live | One glass visitor pavilion. The edge of its roof flashes red for a minute when SELinux refuses something. Its info panel lists the modules in the order the kernel asks them, and what was refused |
| CPU vulnerability mitigations | Panes of the glass dome: clear when safe, dark when vulnerable |
| Syscall gates | Twelve doors behind the columns, dark without calls, and the more calls the wider the light |
| Kernel threads | The more they work, the more windows of the house are lit |
| Loaded modules | A long office building with a window per module: lit when something uses it, dark when it is only loaded, orange without a valid signature. It is as long as it takes to give each its window |
| Livepatches | Scaffolding |
| eBPF programs that processes hold, audit log | Only in the info panel |

### Shipyard: the system images

**Berlin model:** the Westhafen, one ship per image.

| Row | Looks like |
| --- | --- |
| ostree / composefs deployments | Ships, and their labels say which is which: "Running" in the water with lights on, "After the next restart" on the ramp next to the crane, "Previous" in the dry dock. The version is in the info panel |
| Boot entries, boot timeline | Only in the info panel |

### Tacheles: programs without a building

**Berlin model:** the Tacheles, a ruin that people still lived and worked in, and a small hostel next to it.

| Row | Looks like |
| --- | --- |
| Deleted executables | The ruin: the program is gone, but it still runs. The more processes, the more windows are lit. The label says what to do: "5 programs need a restart" |
| (from elsewhere, hidden) | One hostel for both, lit in the same way. The groups are in its info panel |

### City gates: the network

**Berlin model:** the Brandenburg Gate for the interface with the default route, the Oberbaumbrücke for the others, and the East Side
Gallery in front of them. The paintings are made up and mean nothing.

| Row | Looks like |
| --- | --- |
| Interfaces, Interface traffic | The Brandenburg Gate for the default route; it stands there even when there is none. For each other interface a piece of the Oberbaumbrücke over the river; side by side they are one bridge. Up to five passages or arches are lit, from blue to red with the traffic. Errors turn the Quadriga or the flag orange, and an interface that is down has a gray flag. The labels say "Wi-Fi", "Cable" or "VPN" |
| Firewall, Listening attack surface, Exposure | The painted wall across the front. A gap with a red light for each program that can be reached from outside, IPv4 and IPv6 together. Closed everywhere else. Without firewalld, every program that listens to all networks is a gap |
| Connections | A van per program with connections to other computers; all programs of a container or an app share one. It drives through the gate and back while data flows, the more the faster, and parks when none does. It always finishes its round |
| Unix domain sockets, Wayland clients | One market hall behind the gate, where the programs of this computer meet. Its info panel lists them |
| Wi-Fi signal, neighbors, zones of the firewall, who waits only for this computer, connections inside it | Only in the info panel |
| Connections, Anonymous pipes (motion) | Roads from what is selected, see "Inhabitants" |

### Container terminal: containers and sandboxes

**Berlin model:** a container terminal, as in the Westhafen: one concrete yard. The containers are two and a half times as large as
real ones, and their colors mean nothing.

| Row | Looks like |
| --- | --- |
| Podman containers | A shipping container each, with its name on the side |
| toolbox/distrobox | The same with a wide open side, because it shares the home folder on purpose |
| Flatpak apps (running) | A parcel on a pallet each, with the name of the app |
| Virtual machines | A white container with cooling units and a generator of its own: a whole computer in the computer |
| Namespace groups | One sandpit for all other sandboxes. The label says how many they are |
| Escape surface | The doors, or the lid, stand open with a red glow: something leads out |
| Image layers | At the back, a stack of containers per image. The higher, the more disk space, from 1 MB to 10 GB, each factor of ten the same step. Dark without a name |
| (image storage) | The yellow crane. Its label says how much space all images take together, each layer counted once |

### Apps: what is installed apart from the system

**Berlin model:** Potsdamer Platz
([ADR 0034](adr/0034-flatpak-and-images-as-summaries.md)). The height is the disk space, on one scale with the container images: from
1 MB to 10 GB, each factor of ten is the same step.

| Row | Looks like |
| --- | --- |
| Flatpak apps | A glass tower each, the highest in the middle. Floors are lit while the app runs, more with more processes. The four shapes mean nothing |
| (runtimes that no app needs) | The label says how many, and how much space they take |
| (runtimes, add-ons, Flatpak's repository) | Only in the info panel. Apps lead to their runtime, and back |

### Workshop: devices

**Berlin model:** one brick hall of the old railway works (RAW), for all devices together.

| Row | Looks like |
| --- | --- |
| PCI tree, USB tree, input devices, firmware updates, camera and microphone, hotplug events | Only in the info panel. What needs attention, such as an open camera, comes first |

### Storage: the disks

**Berlin model:** the roundhouses of the railway, as in Pankow and Schöneweide. One roundhouse per disk; more than four share them.

| Row | Looks like |
| --- | --- |
| Block devices, Storage devices | Ten stalls of brick in a circle around a turntable, and a track that leads in. The label says how large the disk is and how full |
| Disk usage | A steam locomotive looks out of a stall for each 10% that is full. Counted are all filesystems on the disk that are mounted, each once, also through encryption. What is not mounted is unknown, and the label says how much that is |
| Disk traffic | The turntable: it turns while the disk is read or written, the more the faster. Below 1 KiB per second it stands |
| Partitions, LUKS, LVM, mounts, btrfs subvolumes, zram, loop devices | Only in the info panel, from the disk to what is made from it |

### Town hall: who belongs together

**Berlin model:** the Rotes Rathaus with the World Clock in front of it, between two blocks of high-rises.

| Row | Looks like |
| --- | --- |
| cgroup hierarchy and units | Two blocks: "Your apps" and "System services". Only the ten groups of each that use the most memory have a high-rise, and those that failed. The height is the memory, and as many floors are lit as the group keeps a processor busy. The label has the name people know ("firefox"), and says when a unit failed. The info panel has the whole tree |
| Timers and the clock | The World Clock: a panel per timer, the one that runs next in front and lit. The clock in the tower is green while the time is right, orange when it is not |
| Users | A house for each real person: an account that can log in and is not one of the system. Lit windows when they run something, an open red door when they may become root without a password |
| Crashes and programs ended for lack of memory | A burnt-out house each, with smoke |
| Registry of starts, journal, units without processes, other accounts, groups of users | Only in the info panel |

## 3. Information only (Detail): the inspector

These 75 rows stay text in the inspector, the panel you get by clicking. The visual pass gives the inspector a better
layout (sections, small charts, links between things), but no building changes for them.

- Files: ELF hardening, hard links, symlinks (target), ACLs, extended attributes, immutable flags, sparse files, file locks.
- Processes: tree, threads, command line and folders, sessions, credentials, processor and affinity, scheduling class,
  context switches, OOM score, ptrace, seccomp, signals, delay accounting.
- Memory: memory map, writable and executable regions, memfd, buddy allocator, slab caches, page faults.
- systemd: dependencies, socket activation, sandboxing, drop-ins, Quadlets, logins, boot timeline.
- cgroups: membership, I/O, PIDs, pressure, cpuset, device access.
- Containers: namespace types, user mappings, the layers of a running container, container networking, chroot, virtual machines.
- Security: logins, sudo, credentials, capabilities, SELinux domains, input device readers, eBPF programs.
- Network: addresses, routes and rules, socket owners, connection health, XDP, netlink sockets.
- IPC: named pipes, the system bus, shared memory, memfd sharing, event fds.
- Kernel: taint flags, eBPF maps, pstore crashes, firmware.
- Hardware: CPU caches, driver and module, IOMMU groups, TPM.
- Time: package changes.

## 4. Questions that are settled

- No figures for processes (2026-12-23): people were too complicated. Lit windows say how many run and how hard they work.
- Three colors of glow, two of roads (2026-12-23): seven and four were more than anybody can remember.
- Roads only for what is selected (2026-12-23): all of them would turn the city into spaghetti.
- Day and night both, with a control for the time of day. It starts at 15:00 and says nothing about the system;
  "Like the clock" makes it follow the real time.
