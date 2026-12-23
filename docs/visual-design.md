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
| Ground | Where something lives: a folder, a mount, a quarter | A district is a plate; its material shows the filesystem |
| Footprint and height | How big it is (in stages: shed, house, block, tower, skyscraper) | A 2 GB file is a skyscraper |
| Shape | What kind of thing it is | A program is a brick Gewerbehof, a library a long warehouse |
| Base color | Calm, by kind; only a lens recolors | A lens "More rights" paints the rest gray |
| Lit windows | Activity going on inside, now | A program with running processes has lit windows, more of them for more processes. At night their light falls on the street, so it shows from far away too |
| Glow, for a moment | Something just happened | Blue: started; green: ended well; red: failed; purple: ended for lack of memory; white: changed |
| Marks on the roof | Something is wrong or special, and stays | A red beacon for a failed unit, smoke for a crash, a flag for setuid |
| Motion | Flow: work, data, traffic. The more, the faster; what stands still has nothing to do | Turbines turn with the clock rate, trains drive while a disk is read or written, lights run along the roads to the network |
| Figures | Processes, the inhabitants | They walk or sit in front of their program's building, once the camera is close |
| Sky and weather | The vitals of the whole machine | Heat haze with temperature, fog with memory pressure |

## 2. Quarter by quarter (Place and Look rows)

### The center on the Spree

All landmarks stand in the middle of the city, on both banks of the Spree ([ADR 0035](adr/0035-a-center-on-the-spree.md)). Behind it lie
the files of the system, in front of it all others. One meter of a landmark is as long as one of a house.

| Bank | From west to east |
| --- | --- |
| North | Power (Power station, and next to it the interrupts); government (Reichstag, TV Tower, Town hall); harbor (Shipyard, compounds) |
| South | Storage (Gasometer, disks); City gates, at the end of the bridge from the TV Tower; programs (Software, Workshop, Guest house) |

A landmark that has nothing to show on this machine is a small park. When there are more things than fit, one stands for several,
and its label says so.

### The districts: the files

| Row | Looks like |
| --- | --- |
| Directory tree | Districts are plates, subfolders plates on plates; a big folder is a wide plaza |
| Free places in a folder | Park with trees: room for more files here. The grid of a folder grows by doubling, so up to half of it is free |
| File metadata | Size is the stage and height; the age could weather the facade (old = darker) |
| File types | Shape: a directory is a plaza, a file a building, everything else a kiosk with a signpost |
| Content type | Shape of the building, see the table below |
| Mount tree | A mount starts a new plate, raised or lowered, with a border |
| Filesystem types, Volatile dirs | Ground material: btrfs stone, ext4 brick, tmpfs water-like glass (it is gone at the next start), overlay/composefs metal grating, vfat sand |
| Disk usage | A gauge at the edge of the mount's plate; a nearly full plate gets cracks |
| setuid / world-writable / capabilities | Lens "More rights" (recolors); also a small flag on the roof of setuid programs, always visible |
| SELinux file labels | Lens (recolors) |
| File change events | White glow |
| Live file I/O | Glow: blue-green while read, orange while written (`just sensor-up files`) |
| Lifecycle events, exit codes | The program's building glows: blue at a start, green or red at the end |
| Shared libraries | Lens "Running programs": warehouses lit while in use; roads to their users when the library is selected |
| OOM kills | Purple glow and a mark |
| Page cache residency | (Maybe) lit windows, if a way is found |

**What a file is** (shape), each in five sizes, from the shed of an almost empty file to the tower of a huge one:

| File | Building |
| --- | --- |
| Program | Gewerbehof: red brick, large arched workshop windows, a chimney |
| Library | Long brick warehouse with many loading doors |
| Text, documents, settings | Mietshaus: the ochre house that grows from Laube to Hochhaus |
| Script or source code | Office block with a stone grid. One building for both, decided on 2026-12-23: the data has one category for them |
| Pictures, sounds, media | Baugruppe: white, wood, a lot of glass |
| Archive | Grain silo: round tubes of brick, so nobody takes it for the warehouse of the libraries |
| Link, socket, pipe, device | Kiosk with a signpost: it leads somewhere else. Always the same size |
| Unknown | Plattenbau: plain, and nothing says what is inside |

### Inhabitants: the processes

| Row | Looks like |
| --- | --- |
| Process list | A figure per process in front of the building of its program, up to 60 at one building. Only drawn once the camera is close. Clothes mean nothing. The selected one has a white ring |
| State | Works: walks around the building. Waits: sits. Stuck on the disk (D): stands with a red dot above the head. Stopped: stands |
| Zombies and orphans | Gray, see-through figures: ended but not collected yet, or left behind by their session |
| CPU usage | How fast a figure walks; it starts to walk at 1% of a processor |
| I/O counters | A box in the arms while it reads from or writes to a disk |
| Per-process usage (memory) | Taller with more memory |
| Per-process traffic live | An antenna with a flickering tip while it has TCP traffic |

**Roads** lead from the selected process, building or connection to everything it is connected with, high over the houses:

| Color | Leads to |
| --- | --- |
| Orange, wide | The network: its connection at the City gates. Lights run along two lanes, one out and one in, more of them for more bytes; a dark lane is silent |
| Yellow | Whoever holds another end of its pipes |
| Turquoise | Whoever is at the other end of its local sockets, or of a TCP connection that never leaves this computer |
| Pink, thin | The libraries it has loaded, at most 80 drawn; from a library to everyone who uses it |

Only the network has lights, because only for TCP does the kernel say how much flows. The legend in the inspector counts all of them.

### Power station: processors and load

**Berlin model:** a generic Kraftwerk with big cooling towers. The steam above them is the load.

| Row | Looks like |
| --- | --- |
| CPU topology | One cooling tower per core, its hardware threads as machine halls at its foot |
| CPU usage | The busier a thread, the more windows of its hall are lit; the busier the core, the higher and faster the steam |
| CPU frequency and idle states | An idle core goes dark. The clock rate is in the inspector; the turbine on the roof of the hall turns with it, once a second at 5 GHz, and stands while there is nothing to do |
| Run queue per CPU, Scheduler | Up to four coal wagons in front of each hall: programs that wait for it |
| Uptime and load average | The load tower: three bars (1, 5, 15 minutes), full when as many programs want to run as there are processors, and red above that |
| Memory pressure, PSI | The control room: a dial for each thing that programs wait for |
| Energy use | Power lines glow, from blue to red with the watts, one stretch per meter |
| GPU | A cinema in the style of Kino International, because it makes the pictures: the front lights up as far as it is busy, and as many of the twelve posters hang as memory is in use. A card without a GPU of its own (DisplayLink) is an open-air screen |

### Gasometer: memory

**Berlin model:** the Schöneberg Gasometer. The tank of a real one is a telescope of rings that rise in the steel frame. Here, each
ring is one use of memory, so a look at it says how much is in use and for what.

| Row | Looks like |
| --- | --- |
| System totals, Kernel memory, Kernel memory use | Rings as high as their share, from below: kernel (slate), drivers (sand), programs (red), shared memory (ochre). On their lid stands a ring of milk glass: copies of files, which the kernel can give away at once. The empty frame above is empty memory. A scale on the brick tower beside it says how much is in use, from blue to red |
| What the kernel counts nowhere | The ring "Drivers": what remains when all other parts are counted, mostly memory of a graphics chip without its own |
| Huge pages and THP | A yard with room for 18 large blocks, one for each 18th of all memory |
| Swap, zram and swap | zram is a ball, because gas under pressure is kept in balls, with a scale; swap on a disk is a small gas holder that rises |
| Paging activity | A pump house for each kind. Arrows on its pipe point to the tank or away from it, and their color says how much; no arrows, no work. They travel along the pipe, the more is moved the faster |
| Programs that the kernel ended because memory ran out | A flare, which burns while it happens |

### Bell tower: interrupts

**Berlin model:** the Carillon in the Tiergarten, a tower full of bells.

| Row | Looks like |
| --- | --- |
| Interrupts | A bell per device, in rows between the dark slabs of the tower. One that rings swings and shines, from blue to red with how often; a silent one is plain bronze. Calls between processors ring in a frame in front of it, on the left |
| Softirqs | Smaller bells in the frame on the right |

### TV Tower: temperatures and power

**Berlin model:** the TV Tower, visible from everywhere, at about 60% of its real height so that it fits the view.

| Row | Looks like |
| --- | --- |
| Temperatures | The bands of windows around the sphere shine from blue to red, for the sensor that is closest to its limit. That is not always the hottest one: each part has its own. At the foot stands a thermometer per sensor: the height is the temperature, the color how close it is to its limit, and a red mark is that limit, where the driver tells |
| Fans | A fan in a round case with a ring that shines while it turns, from blue to red. The blades turn with its speed, sixty times slower than the real ones |
| Voltage, current, power, clock rates | Gray cabinets as on every sidewalk, with a bar |
| Power and battery | A battery of ten slices, lit as far as it is charged, orange when nearly empty. A charger per socket, green and with a cable when plugged in |
| (whole city) | Heat haze and a warmer light when hot, with step 6. Daylight or night as you choose: the panel "Time of day" |

### Reichstag: the kernel and its protections

**Berlin model:** the Reichstag with its glass dome. No walls: protections are flags on the lawn in front of it.

| Row | Looks like |
| --- | --- |
| Version and build config | The building itself, with the version as a label over the portico, where the real one has its inscription |
| Kernel log | A red light in the dome while the kernel wrote errors |
| Secure Boot, lockdown, Yama, hardening sysctls, module signing, Thunderbolt | Flagpoles on the lawn: a green flag at the top when the protection holds, an orange one half way down when it could be stronger or is off, none when there is nothing to judge |
| Active LSMs | Entrance checks on the way to the portal, in the order the kernel asks them |
| CPU vulnerability mitigations | Panes of the glass dome: clear when safe, dark when vulnerable |
| SELinux mode and policy | The large flag on the roof, with the same meaning as the others |
| Syscall gates | Twelve doors behind the columns, dark without calls, and the more calls the wider the light |
| Kernel threads | The staff, in the four corner towers |
| Loaded modules | The offices of the members of parliament, small buildings beside it; unsigned ones marked |
| Livepatches | Scaffolding |
| eBPF programs that processes hold | Site offices behind the house, stacked by their number |
| SELinux denials live | Barriers before the entrance checks, one per broken rule: closed when refused, open when only noted |
| Audit subsystem | The Teufelsberg listening station behind the house: a white dome per type of record, the larger the more records |

### Harbour: the system images (now "Shipyard")

**Berlin model:** the Westhafen, one ship per image.

| Row | Looks like |
| --- | --- |
| ostree / composefs deployments, Boot entries | Ships: the running one in the water with lights on, the next one on the slipway, older ones gray in the dry dock. A line per boot entry on the board of the warehouse |

### Guest house: programs from elsewhere

**Berlin model:** the Tacheles, a ruin that people still lived and worked in.

| Row | Looks like |
| --- | --- |
| Deleted executables | A ruin: the program is gone, its people are still there. The more they are, the more windows are lit |
| (from elsewhere) | An inn with foreign flags, lit in the same way |
| (hidden) | A house with closed shutters. Only cracks of light tell how many live there |

### City gates: the network

**Berlin model:** the Brandenburg Gate for the interface with the default route, the Oberbaumbrücke for the others.

| Row | Looks like |
| --- | --- |
| Interfaces, Interface traffic | The Brandenburg Gate for the default route; it stands there even when there is none. For each other interface a piece of the Oberbaumbrücke over the river; side by side they are one bridge. Up to five passages or arches are lit, from blue to red with the traffic. Errors turn the Quadriga or the flag orange, and an interface that is down has a gray flag |
| Wi-Fi | An antenna on its gate with up to four signal bars |
| Neighbors | Tents outside, in front of the gate; the router is a cart with a mast. Red: it doesn't answer |
| TCP/UDP sockets, Listening attack surface, Exposure | A doorway each. Open, in red light: anybody can come in. Closed: green when only this computer can use it, blue when it is on one address or the firewall keeps others out |
| Connections | A van each on the street behind the gate, with a load as high as what it carried; gray when it is closing |
| Firewall | A toll house in front of the gate for each zone. Its bar is up when it lets in nearly everything |
| Unix domain sockets, Wayland clients | A market behind the gate, where clients meet their server (display, message bus): the more are connected, the larger the stall |
| Connections, Anonymous pipes (motion) | Roads from what is selected, see "Inhabitants" |

### Compounds: containers and sandboxes

**Berlin model:** courtyards behind courtyards, like the Hackesche Höfe.

| Row | Looks like |
| --- | --- |
| Podman containers | A courtyard with a wall and a gate, in blue and white glazed brick. The more processes, the more windows to the yard are lit |
| toolbox/distrobox | The same, but its gate stands open to your home, with a lit house over it |
| Flatpak apps and sandboxes | The same in ocher and brown |
| Escape surface | A breach in the wall with a red light behind it, and those yards stand in front. The lantern at the gate says it too: green, red, or blue when the settings can't be read |
| Virtual machines | A house of its own behind high walls: a whole computer in the computer |
| Namespace groups | Huts in front of the yards, with a panel of fence for each kind of namespace that is their own: eight panels leave no gap |

### Software: what is installed apart from the system

**Berlin model:** Potsdamer Platz for Flatpak, and the student village of shipping containers in Plänterwald for container images
([ADR 0034](adr/0034-flatpak-and-images-as-summaries.md)). The height is the disk space, on one scale for all of them: from 1 MB to
10 GB, each factor of ten is the same step.

| Row | Looks like |
| --- | --- |
| Flatpak apps | A glass tower each. Floors are lit while the app runs, more with more processes |
| (runtimes) | A brick tower with a golden crown each, lit while one of its apps runs. Dark gray when no installed app is built on it |
| (add-ons that belong to no single app or runtime) | Lower blocks with fronts of clay. All other add-ons count as part of what they extend |
| (Flatpak's repository) | The round forum with the tent roof: as high as what belongs to no installed app. A kiosk when there is next to nothing |
| Image layers | A stack of containers per image, lit while a container made from it runs. Dark gray without a name. The colors mean nothing |
| (image storage) | A crane, as high as all layers together, each counted once |

### Workshop: devices

**Berlin model:** the halls of the old railway works (RAW), one machine per device.

| Row | Looks like |
| --- | --- |
| PCI tree | Machines in the large hall, each with a cable to the bridge it is behind; bridges are low signal boxes. The halls have lost their roofs, so that you can look in. A green lamp: a driver runs it. Gray: none has taken it |
| USB tree | Workbenches in the small hall, with a cable to their hub; the root of each bus is a reel of cable |
| Input devices | Desks with levers and buttons |
| Firmware updates | A parcel that waits in the yard |
| Camera and microphone | In the yard in front of the halls, with a red light over them while a program has them open |
| Hotplug events | A new device glows; of a removed one only its gray footprint stays for ten minutes |

### Storage: the disks

**Berlin model:** a U-Bahn station cut open, one level per layer. Encryption is a vault door, like that of the club Tresor.

| Row | Looks like |
| --- | --- |
| Block devices, Storage devices | A cut through the ground, one level per layer: the disk is the tunnel at the bottom, its partitions the halls above it, LUKS or LVM above those. Half of the width is shared out by size, the other half evenly, so that small partitions can be seen. Lamps are on in what is used |
| Disk traffic | The train in the tunnel: it drives to and fro with its lights on while the disk is read or written, the more the faster. Below 1 KiB per second it stands, dark |
| LUKS | The wall in front of an encrypted partition with its vault door: open when unlocked, closed when not. The hall above it, with its lockers, is the readable side |
| Mounts, btrfs subvolumes | A lit shaft up to an entrance with a blue U on the street, where the files are. Which subvolumes, the inspector says |
| zram, loop devices | Cars in the yard in front of the cut, because they are no disks. A removed device is a flat trolley |

### Town hall: who belongs together

**Berlin model:** the Rotes Rathaus, with the World Clock and the blocks of flats of Alexanderplatz in front of it.

| Row | Looks like |
| --- | --- |
| Hierarchy, Units, Unit to process mapping, User instance | Squares on squares (slices), with a block of flats per service and app: height is memory |
| CPU (of a group) | The floors that are lit, from blue to red |
| Unit states | Failed: a red light on the roof; starting or stopping: a blue one that blinks |
| Units without processes | Small houses with closed shutters; a porter's booth for a socket that waits for the first program |
| Freezer | Ice on the roof |
| Timers, Scheduled jobs | Panels around the World Clock, in the order they run next; the next one is in front and lit |
| Clocks and time sync | The clock in the tower of the town hall: green when synchronized, orange when not |
| Journal, live stream | A red or yellow flag while a unit wrote errors or warnings; an advertising column (Litfaßsäule) for who has no block of its own. The messages themselves are in the inspector |
| Core dumps, Crashes | Burnt-out houses with dark smoke rising, the larger the more often. Smoke from the building of the program itself comes with step 6 |
| Users and groups | A house per user, as large as what they run, lit while they run something, its door open in red light when they may become root without a password; clubhouses for the groups |
| Security exposure score | Grouping of the inhabitants (well, partly, hardly locked in) |
| (registry) | A board with a line for each program started in the last minute, the longer the more often, green to red by how many failed |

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

- Figures for processes appear only up close (2026-12-23): from far away they would be smaller than a pixel.
- Roads only for what is selected (2026-12-23): all of them would turn the city into spaghetti.
- Day and night both, with a control for the time of day. It starts at 15:00 and says nothing about the system;
  "Like the clock" makes it follow the real time.
