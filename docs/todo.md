# To do

Things to look at or discuss, not decided yet. What is decided goes to [scope.md](scope.md) or an [ADR](adr/).

- [x] **Review every building and landmark**: which parts can look better, which can be simpler, and which can go and be
      only a detail in the info panel.
      What is decided is built in the order of the [building plan](plan-new-center.md):
  - Power station
    - Keep the cooling towers, the steam and the brick halls. The turbine lies flat on the roof instead of standing up.
    - Remove the coal wagons and their tracks, the load tower, the control room with its dials and the screens on the
      lawn. What they show becomes a detail in the info panel.
    - In their place: the power lines and a small substation with gray transformers. Both stand for the watts.
    - Remove the cinema. The graphics card becomes a solar field: the busier it is, the more panels are lit. Its memory
      becomes a detail in the info panel.
  - Bell tower
    - Remove it. A brick fire station takes its place: a gate per device, and the lamp above it flashes while the device
      calls, faster the more often. Calls between processors and the follow-up work become details in the info panel.
  - Reichstag
    - Keep the building, the dome and the lit doors.
    - The white domes (audit log) and the cabins (eBPF programs) become details in the info panel.
    - The flags on the lawn become security bollards, one per protection: up with a green ring when it holds, half up
      with an orange ring when it could be stronger, sunk when it is off or there is nothing to judge. The large SELinux
      flag on the roof stays.
    - One glass visitor pavilion replaces the entrance checks and the barriers. It flashes red when SELinux refuses
      something. The security modules and the refused actions are in its info panel.
    - The kernel's threads leave the corner towers: the more of them work, the more windows of the building are lit.
    - One long office building (Paul-Löbe-Haus) replaces the blocks of the modules. A window per module: lit when
      something uses it, dark when it is only loaded, orange without a valid signature. The list is in its info panel.
  - Gasometer
    - Keep the tank with its rings, the ball, the small tank for swap on a disk, and all pump houses.
    - Remove the brick tower with the bar. The label of the tank says how much is in use.
    - Remove the yard: huge pages become a detail in the info panel.
    - The chimney gets shorter, with a flame that flickers and looks like one.
  - TV Tower
    - Keep the tower with its sphere. Its label says the highest temperature.
    - Keep only the three thermometers that are closest to their limit. The info panel lists all.
    - Remove the gray cabinets: voltage, current, power and clock rates become details in the info panel.
    - The fans become large computer fans that lie flat in a low cooling unit: wide curved blades and a ring of light.
      The faster they turn, the brighter the ring.
    - The battery and one charging post move to the substation of the power station. The battery becomes ten white
      containers with a strip of light each: one per 10% of charge, orange when nearly empty.
  - Shipyard
    - Keep the ships and their three places: in the water, on the ramp, in the dry dock.
    - The boot menu becomes a detail in the info panel. The large warehouse becomes a small, low shed.
    - Keep one crane, next to the ramp.
    - The labels say what a ship is: "Running", "After the next restart", "Previous". The version is in the info panel.
  - Guest house: less important, so keep it simple
    - It is called "Tacheles". Keep the ruin; its label says what to do: "5 programs need a restart".
    - One small hostel next to the ruin replaces the inn and the house with the shutters. Its info panel lists both
      groups: programs from elsewhere and hidden ones.
    - Remove the bent sculptures and the colored circle. The wall stays plain.
  - City gates
    - Keep the gate and the bridge with their lights. Remove the antenna: the signal becomes a detail in the info panel.
    - One market hall replaces the stalls of the local sockets. Its info panel lists them.
    - Remove the doors. The info panel lists who waits for connections and who can be reached from outside.
    - One van per program with connections. It drives through the gate while data flows and parks when none does.
    - Remove the tents and carts. The devices nearby are in the info panel of their gate.
    - The labels say "Wi-Fi", "Cable" or "VPN" instead of the names of the interfaces.
    - Remove the toll house. The firewall becomes a painted wall like the East Side Gallery, across the front of the
      gate: closed segments where it keeps others out, and a gap with a red light for each program that can be reached
      from outside.
  - Compounds
    - Remove the courtyards, the huts with fences, the lamps and the lit windows.
    - A container terminal takes their place, called "Container terminal", with everything on one concrete yard:
      - Podman container: a large, colored shipping container with its name on the side.
      - Toolbox or distrobox: the same with a wide open side, because it shares the home folder on purpose.
      - Flatpak app: a large flat parcel on a pallet, with its name.
      - Virtual machine: a container with a cooling unit and a generator of its own.
      - All other sandboxes: one sandpit, with their number on the label and the list in its info panel.
      - When something leads out: the doors or the lid stand open, with a red glow inside.
  - Workshop
    - One nice, large building replaces everything: the brick hall of the railway works with a closed roof. All devices,
      drivers and firmware updates are in its info panel.
  - Storage
    - Remove the subway station and the cars in the yard.
    - Each disk becomes a roundhouse, and it should look nice: ten stalls in a circle around a turntable, with a gap for
      one incoming track. A locomotive in a stall stands for each 10% that is full. The turntable turns while the disk
      is read or written, faster with more data. Partitions, encryption and compressed memory are in the info panel.
  - Software
    - It is called "Apps". Keep the glass towers with their lit floors, in three or four shapes, with the tallest in the
      middle like a skyline.
    - The stacks of the container images move to the back of the container terminal, and the yellow crane with them.
    - Runtimes and add-ons are in the info panel of the apps that use them. The label says when some are not needed
      anymore: "2 unused runtimes, 1.4 GB".
    - Remove the building with the tent roof. The sizes of the storage are in the info panel.
  - Town hall
    - Keep the town hall with its clock, the World Clock and the burnt-out houses.
    - Of the high-rises, keep only those that use a lot of memory or have a problem, about 20. The info panel lists all.
    - Remove the squares on squares. Two blocks replace them: "Your apps" and "System services".
    - Remove all signs on the roofs (red light, flag, ice) and the board of started programs. What failed is in the
      label and the info panel.
    - One house for each real person. The other accounts, the groups of users and the services that don't run are in the
      info panel.
  - Buildings of files
    - Keep all eight kinds and the five sizes.
    - Programs stay red brick, libraries become yellow brick, archives light concrete, so that they can be told apart
      from far away.
    - Towers begin at about 10 MB instead of 1 MB.
  - Figures
    - Remove the people: too complicated. Only light shows running programs: more lit windows for more processes, and
      a warmer light, from soft yellow to bright orange, the harder they work.
    - A selected process has a white ring around its building, and its roads start there. Its state, disk, network and
      memory are in the info panel.
  - Roads
    - Keep them only for what is selected, with lights that run along the network road.
    - Two colors are left: orange for the network, turquoise for other programs on this computer. The info panel says
      whether it is a pipe or a local socket.
    - Remove the roads to libraries. The info panel lists them.
    - One line instead of two lanes: lights run outward for what is sent and inward for what is received. A silent road
      is a faint line.
    - One network road per program, to its van at the City gates.
  - Parks
    - Folders grow in smaller steps, so that at most about a fifth of a folder is free.
    - Simple groups of trees can be seen from far away too.
    - The largest parks get paths and a pond, like the Tiergarten. Small ones stay a lawn with a tree or two.
  - Ground
    - Keep folders as steps: the deeper a folder, the higher its ground.
    - The gaps between large folders become streets with asphalt, white lines and lamps. Small folders keep the paving.
    - Meadows and woods around the city, which fade out in the haze.
    - The Spree with a few bridges between the landmarks and the files.
    - Don't build a different ground per filesystem ("Color by" shows it), nor a gauge and cracks for a full disk (the
      roundhouse shows it).
  - Glow
    - Three colors are left. White: the file was changed or written to. Blue: the program started. Red: something went
      wrong, out of memory included.
    - Remove the glows for a normal end and for reading.
    - It appears quickly and fades out softly. Red stays for about ten seconds.
    - The light is on the edges of the roof and on the street around it, so that the building stays visible.
  - "Color by" views
    - Six are left: Normal, Running programs, Kind of file, Recently changed, Security, Filesystem.
    - "Kind of file" is the new name of "What a file is"; the look without a view is "Normal".
    - "Security" replaces "More rights, or anyone may change it", with three groups: runs with extra rights, anyone may
      change it, extra rights for some users. The exact kind is in the info panel.
    - "Recently changed" is new: in the last hour, day or week.
    - Remove the view of the SELinux labels. The label is in the info panel of each file.
- [x] **Discuss the size of the landmarks** compared with the other buildings.
  - Landmarks are true to scale: one meter is as long as for the houses of the files, on every machine. Until now they
    grew with the number of files, and were about 26 times too large in a city of 410,000.
  - Small things that say something are two to three times larger than life: containers, fans, bollards, batteries.
  - Where a design leaves the size open, importance decides. Large: TV Tower, Reichstag, Power station, Gasometer.
    Medium: Town hall, City gates, Apps, Container terminal, Storage, Workshop. Small: fire station, Shipyard, Tacheles.
  - Each plot is only as large as what stands on it.
- [x] **Discuss the placement of everything**: which quarter stands where, and what stands where inside it.
  - The landmarks stand together in the middle of the city, on the banks of the Spree. The files lie around them: those
    of the system on one side, the user's own on the other. The city has to be divided up differently for that.
  - The camera starts low over the center, with all landmarks in view.
  - Groups: power (Power station with substation, battery and solar field, next to it the fire station), government
    (Reichstag, Town hall, the TV Tower in between), storage (Gasometer, roundhouses), harbor on the river (Shipyard,
    Container terminal), programs (Apps, Workshop, Tacheles). The City gates are at the end of the main street, where the
    road leaves the center.
- [x] **Discuss: would it work on other machines?** So far it only really ran on one computer. Linux with systemd only.
  - A landmark without any data isn't built. A small park takes its place.
  - Each landmark has a limit. With more than 16 cores, for example, a cooling tower stands for several, and the label
    says so.
  - The solar field says "load unknown" for a graphics card that doesn't report it (Intel, NVIDIA).
  - The folder with the user's own files is a setting, with the home folder as the default. Test a very large one first.
  - Once the new look is built, run the whole city in two virtual machines, normal Fedora and Ubuntu, and fix what
    breaks.
- [x] **Discuss the shape of folders**: a folder should look connected, but not be one large rectangle. More spread out, a bit
      fluid, still inside its parent folder.
  - Districts made of equal plots, with uneven outlines, round corners, and streets with trees around large folders.
- [x] **Discuss merged houses**: neighbors of the same kind and height become one larger building, in rows, L shapes or around a
      courtyard, as is typical for Berlin. Only for kinds where it makes sense, above all living houses.
  - Up to 12 text or source files of one folder and similar size. Each file keeps its own section, with its own door.
  - Programs, libraries, archives, media, towers and garden huts stay alone.
  - Both are built. How, and what came out different, is in the [plan for the districts](plan-districts.md).

## Before version 1

Decided on 2026-12-24: all of this belongs to version 1, the public demo and the video included.

**The city**

- [x] Try the city with its [districts and merged houses](plan-districts.md) in Firefox. It looks right, and in a real window it is smooth
      ([ADR 0038](adr/0038-models-from-a-worker.md)).
- [x] Less stutter: a worker builds the houses in the background ([ADR 0038](adr/0038-models-from-a-worker.md)).
- [x] Smooth when files change, and less power when nobody touches the city: items 12, 13, 14 and 18 of the
      [performance plan](plan-performance.md).
- [x] A natural edge: the city ends in a random, natural outline instead of a large rectangle
      ([ADR 0037](adr/0037-a-city-on-a-river.md)).
- [x] The river winds through the city, with houses and bridges along it.
- [x] Spread the landmarks: still in the inner city, but not all next to each other, with files between them.
- [x] The Ringbahn: a circle line of the S-Bahn around the inner city.
- [x] The trains of the Ringbahn show the load of the system: the higher it is, the more of them run.
- [x] A more beautiful and much calmer page around the city: a network map of the S-Bahn, with the landmarks as stations
      ([ADR 0039](adr/0039-the-page-is-a-network-map.md)).
- [x] Search: type the name of a file or program, and fly there.
- [x] Help for newcomers: what they see, and how to move. It is in the map, under "What you see".
- [x] Connect again by itself when the connection breaks, for example after the computer slept.
- [x] Decided on 2026-12-24: the page doesn't connect again by itself after a restart of the server. Each start makes a new token, for safety
      ([ADR 0006](adr/0006-transport-security.md)). The page asks for the new link, which can be pasted into the same tab.
- [x] A clear message when the browser can't draw in 3D, and when the graphics card stops doing so.
- [x] Links between facts in the info panel: from devices, disks, graphics cards and swap to what drives them, and back.
- [x] A first look from above, and a short tour past the landmarks, with one sentence for each.
- [x] New houses rise out of the ground, and those of deleted files sink into it.
- [x] A light flies from the kernel to each program that starts, at most 24 at a time, so that a build doesn't cover the city.
- [x] Houses all around the center, about the same on both banks ([ADR 0043](adr/0043-both-banks-get-the-same.md)).
- [x] A simpler picture for phones and slow computers, under "Light and color". It turns on by itself on a touch screen, or when
      the city is drawn slowly.
- [x] Marks on the time slider of a recording: how much happened, and where a program crashed.
- [x] Decided on 2026-12-24: no bloom. Used carefully, it is hardly visible, and by day a strong one is a white haze. On a sharp screen
      it doubled the time for a picture (12.8 to 25.1 ms).
- [ ] A last look at everything, by day and at night.

**Going public**

- [x] The demo VM, and a recording of the build storm in it: `just demo-vm IMAGE`, then `just demo-record`. 90 seconds, 40,000 files, 3,300
      programs started, 2.4 MB.
- [x] What a VM doesn't have (temperatures and fans, apps, a battery) is not in the demo. The card that greets visitors says so.
- [x] A jump in time leaves the houses where they are ([ADR 0040](adr/0040-replay-in-the-browser.md)).
- [x] The film: `just demo-film`, 55 seconds in eight scenes, and the same live on the demo page (`/#film`). Not published.
- [x] Replay in the browser, with a time slider ([ADR 0040](adr/0040-replay-in-the-browser.md)).
- [x] The redaction tool with its leak check: `just redact INPUT OUTPUT` ([ADR 0041](adr/0041-redaction.md)).
- [x] The demo website is ready: `just demo-site`, and a workflow that puts it online ([ADR 0009](adr/0009-recording-format-and-demo-privacy.md)).
      A visitor downloads about 3 MB.
- [ ] Put it online with the first release ([how](dev-setup.md#daily-work)), look at it on a real phone, and link it and the film in the README.
- [x] The README: pictures of a made-up city, and how to install it (for now: build it yourself).
- [ ] The description and the topics of the repository on GitHub.
- [ ] The tag `v1`, with a release.

**Behind the scenes**

- [x] A systemd unit for the server with a filter for system calls: `just server-up` ([ADR 0042](adr/0042-the-server-as-a-user-service.md)).
- [x] A test in CI that opens the city in a real browser: `just browser-test`.
- [x] A folder could lose what is in it, if one above it was renamed while it was read for the first time. A test had failed because of
      it now and then.
- [ ] The open pull request #19 (TypeScript 7) waits until typescript-eslint supports it.

## After version 1

- [ ] The attack chain video.
- [ ] Fog over the city when memory runs short.
- [ ] The whole filesystem with 2.1 million entries, through fanotify.
- [ ] An SELinux policy for the sensor.
- [ ] The load of Intel and NVIDIA graphics cards.
