# Building plan: the new center

- Date: 2026-12-23
- Status: Accepted, in progress. Steps that are done have a ✓

This plan builds everything that the review decided. The decisions themselves are in [todo.md](todo.md), and this plan doesn't
repeat all of them. It says in which order they are built, what each step touches, and how to see that it works.

## What changes

| Today | After |
| --- | --- |
| 13 landmarks in a row behind the city, larger the more files there are | One center on the Spree in the middle of the city, true to scale |
| Nearly every fact has a building | Fewer things to look at. The rest is in the info panel of its landmark |
| Running programs are people, lit windows and roads in four colors | Only light, and roads in two colors |
| Seven colors of glow | Three |
| Files in gray blocks on an empty plane | Streets, parks, meadows and woods |

**What stays as it is:** the sensor, the server, the protocol and the recordings. Everything the new look needs already
reaches the browser. The only change outside of `web/` is the setting for the user's own folder (step 14).

## Rules for every step

- Each step ends in a city that runs, with small local commits. Nothing is pushed without an OK.
- What loses its building is still listed in the info panel of its landmark. No fact gets lost, and the test that nothing ends up in
  the quarter "Unsorted" stays.
- Code of removed things goes in the same step: model, layout, tests and texts.
- Each step updates `visual-design.md`, `city-map.md` and the rows in `scope.md` whose form changes (Place or Look to Detail).
- Checks: Prettier, ESLint, tsc and Vitest, pictures of the made-up city (`web/bench.html`) and of the real one, and at least
  55 frames per second in the real city.
- After each step: what to run, where to look, and what was not tested.

## Part 1: the foundation

Everything else depends on these steps, so they come first. After them, the old landmarks stand in the new center.

### ✓ Step 1: write the decision down

- New ADR 0035, "A center on the Spree, true to scale". It replaces parts of ADR 0033 (landmarks measured in sides of the city, "the
  layout does not change") and amends ADR 0029 (what a compound looks like) and ADR 0034 (runtimes lose their buildings, images
  move to the container terminal). What runs still has a place of its own there.

### ✓ Step 2: things that are only in the info panel

- A place can be a **detail**: it has a name, facts and processes like any other, but no box of its own. The list of its
  landmark shows it, a click opens its facts, and the marker and the camera go to the landmark.
- Why this way: about 20 kinds of things move to the info panel. With one tool for all of them, each move is a line in the layout of
  its landmark. The alternative, a text block written by hand for each, would need new code every time.
- Touches `layout/civic-layout.ts`, `layout/landmark.ts`, `scene/landmarks.ts`, `ui/places.ts`.

### ✓ Step 3: true scale, in the middle

- One meter of a landmark is as long as one of a house: `METER` becomes a constant length, no longer a share of the city. The TV Tower
  gets its real 368 m.
- The city of files is divided into two halves, with a strip of fixed width between them: system folders (`/usr`, `/run`, `/tmp`,
  `/dev/shm`, …) on one side, all others on the other. If there is only one kind, the strip lies at its edge.
- In the strip flows the Spree, with bridges. The center stands on its banks. The rest of the strip is meadow, and gets its trees in step 12.
- The plots stand in six groups instead of a row, and each is only as large as what is on it.
- The camera starts low over the center.
- Touches `layout/treemap.ts`, `layout/civic-layout.ts`, `layout/landmark.ts`, `scene/city.ts`, `scene/landmarks.ts`. Tests: a new
  file still moves no other folder, no folder reaches into the strip, plots don't overlap, picking works in the new places.
- **Risk:** the largest step. In a city 14 km wide the center is small, so labels, level of detail and the range of the camera need care.

### ✓ Step 4: nothing is broken, nothing is too much

- A landmark without data is not built. A small park takes its plot.
- One helper for limits: with more things than fit, one model stands for several, and the label says so.
- Touches `layout/landmark.ts` and `layout/civic-layout.ts`. Tests: a machine without disks, sensors, images or battery, and one with
  128 cores.

## Part 2: how the city shows that something happens

Before the landmarks, because each of them uses it.

### ✓ Step 5: light instead of people

- Remove the figures (`layout/figures.ts`, `scene/figures.ts`, their tests).
- More processes light more windows, as today. New: the harder they work, the warmer the light, from soft yellow to bright orange.
- A selected process has a white ring around its building.

### ✓ Step 6: roads, glow and views

- **Roads:** two colors, one line each, lights in the direction of the data, faint when silent. None to libraries. One network road
  per program. It leads to its van at the City gates.
- **Glow:** white, blue and red, on the edges of the roof and on the street. It fades out, and red stays for ten seconds. Today all
  glows last equally long, and the code that ends them relies on that, so it has to change.
- **Views:** Normal, Running programs, Kind of file, Recently changed, Security, Filesystem. "Recently changed" gets older by itself, so
  it is sorted again once a minute.

## Part 3: the landmarks, group by group

For each: new or changed models in `scene/kit/`, where they stand in `layout/`, what moves to the info panel, tests, texts. All sizes in real
meters; small things that say something two to three times larger; where the size is open, by importance (large, medium, small in
[todo.md](todo.md)).

| Step | Group | What is built | What goes |
| --- | --- | --- | --- |
| ✓ 7 | **Power** | Power station: turbines flat on the roofs. Substation with gray transformers, power lines, ten battery containers and one charging post. Solar field for the graphics card, "load unknown" when it doesn't say. Fire station: a gate per device, interrupt lines of one device together | Coal wagons, load tower, control room, cinema, screens, Bell tower |
| ✓ 8 | **Government** | Reichstag: bollards, visitor pavilion, long office building with a window per module, windows lit by working kernel threads. TV Tower: three thermometers, flat computer fans, highest temperature on the label. Town hall: about 20 high-rises in two blocks, World Clock, burnt-out houses, one house per real person | Flags on the lawn, entrance checks, barriers, white domes, cabins, module blocks; gray cabinets; squares on squares, signs on roofs, board, tiny houses |
| ✓ 9 | **Storage** | Gasometer: total on the label, shorter chimney with a flame that flickers. Roundhouse per disk: ten stalls, incoming track, turntable | Brick tower, yard of huge pages; subway station and its cars |
| ✓ 10 | **Harbor** | Shipyard: labels that say what a ship is, one crane, low shed. Container terminal: containers, parcels, sandpit, open doors with a red glow, stacks of images and the yellow crane at the back | Boot menu, warehouse; courtyards, huts |
| ✓ 11 | **Programs and City gates** | Apps: glass towers in three or four shapes, the tallest in the middle, unused runtimes on the label. Workshop: one large brick hall. Tacheles: ruin and one hostel. City gates: gate, bridge, vans that drive, market hall, East Side Gallery, readable labels | Runtime towers, add-ons, tent building; machines, benches, camera, parcel; inn, house with shutters, sculptures; antenna, doors, stalls, tents, toll house |

Details that need care:

- **How full a disk is:** the used space of all filesystems on it, each counted once, even when it is mounted several times (btrfs) or
  lies on an encrypted partition. What is not mounted is not known, and the label says so.
- **Bollards** keep their three heights, so that they can also be told apart without color.
- **Gaps in the East Side Gallery:** one per program, IPv4 and IPv6 together. Without firewalld, every program that listens to all
  networks is a gap.
- **Real persons:** accounts that can log in and have an ordinary user number, not those of the system.
- **What runs in a container** has no building of its own, so roads and the marker lead to the container.

## Part 4: the city of files

### ✓ Step 12: buildings, parks and ground

- **Buildings:** libraries of yellow brick, archives of light concrete, towers from about 10 MB.
- **Parks:** folders grow in steps of a quarter instead of doubling, so that at most about a fifth is free. Groups of trees from
  far away, paths and a pond in the largest.
- **Streets:** asphalt, lines and lamps between large folders.
- **Around the city:** meadows and woods that fade out in the haze.
- **Risk:** trees and lamps must not cost more the more files there are. They get a fixed budget, like the detailed models today.

### ✓ Step 13: measure and clean up

- Measure 400,000 and 1,000,000 files, and repair what became slow.
- Look at every landmark once by day and once at night, and once in Firefox.
- Bring README, `visual-design.md` and `city-map.md` in line with what is there.

## Part 5: other machines

### ✓ Step 14: the user's own folder

- A setting for `just run` and `just sensor-up`, with the home folder as the default. Today it is the folder that this repository
  is in.
- First a test with a very large home. ADR 0033 measured 43 frames per second over a district with a million files. If that is
  too slow, only the part of the city in the picture is sent to the graphics card.

### ✓ Step 15: two virtual machines

- The whole city in normal Fedora and in Ubuntu, with and without `just sensor-up`. Fix what breaks, and list what is missing there.
- Whether the programs built on Fedora start on Ubuntu at all is open. If not, the way to install them needs a decision, and an ADR.
- Done 2026-12-23. They start on Ubuntu 26.04, not on 24.04. What is missing where: [Other systems](dev-setup.md#other-systems).

## When it is pushed

Three pull requests, each after an OK: parts 1 and 2 together with what is already on this branch, then part 3, then parts 4 and 5.
Before each, also the slow checks: the build with Clang, the thread checks (TSan) and `just service-test`.

## Not in this plan

- Fog, bloom, buildings that grow smoothly, and lines from the kernel to started programs: the rest of step 6 of the visual pass. Decided since
  then, see [todo.md](todo.md).
- Load of Intel and NVIDIA graphics cards.
- Replay in the browser, redaction, public demo and video: they follow after this, as `scope.md` says.
- The sensor still reads everything, also what is only in the info panel now.

## Where each point of the review is built

| Section in todo.md | Step |
| --- | --- |
| Power station, Bell tower; battery of the TV Tower | 7 |
| Reichstag, TV Tower, Town hall | 8 |
| Gasometer, Storage | 9 |
| Shipyard, Compounds; container images of Software | 10 |
| Guest house, City gates, Workshop, Software | 11 |
| Buildings of files, Parks, Ground (the Spree: 3) | 12 |
| Figures | 5 |
| Roads, Glow, "Color by" views | 6 |
| Size of the landmarks, placement | 3 |
| Other machines: no data, limits | 4 |
| Other machines: graphics card | 7 |
| Other machines: own folder, virtual machines | 14, 15 |
