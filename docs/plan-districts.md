# Building plan: districts and merged houses

- Date: 2026-12-24
- Status: Approved and built on 2026-12-24. What came out different is at the end

Folders become districts with uneven outlines instead of rectangles, and houses that are alike grow together. Both were tried
on a test page with a made-up home folder, and the look is decided. This plan brings it into the real city.

## What changes

| Today | After |
| --- | --- |
| A folder is a rectangle, cut into smaller ones | A folder is a connected district of equal plots, inside the district of its parent |
| Straight streets that cut a folder in two | Streets with trees around each large folder. They follow its outline |
| Every file stands alone | Text and source files of similar size form closed rows and blocks with a courtyard |
| How large a plot is depends on the folder | All plots have sides of 20 m |

**What stays as it is:** the center with its landmarks, the models of all other files, the sensor, the server, the protocol and the
recordings. Only `web/` and the docs change.

## How it works

- **One path visits every plot.** It is a Hilbert curve: a winding line on which neighbors stay close together. A folder gets the next
  piece of it, first for its files, then for its subfolders by name. So it is connected and lies inside its parent. The alternative, free
  round shapes (Voronoi cells), has slanted edges on which houses don't fit, and small changes move a lot.
- **Two paths,** one on each side of the center: folders of the system behind it, all others in front, as today.
- **Streets take plots.** Where a large folder (60 plots or more) touches another one, the plots of the later one become street.
- **Large folders get a fixed length of the path,** rounded up. What is left over is park. So a folder that grows inside doesn't move
  its neighbors.
- **A merged house** is up to 12 files of one folder, one kind and one height, which touch each other. The heights are 3, 5, 7 and 10
  floors. Each file is a section with its own door, and only has to know which of its eight neighbors belong to the same house. So a
  limited set of models covers every shape.

Measured with the made-up folder of 1,960 files, adding one file in 120 random places, and counting the files outside of its folder:

| Length of the path is rounded to | Free ground (parks) | Files that move, on average |
| --- | --- | --- |
| Not at all, as on the test page | 8% | 11.6% |
| Eighths | 12% | 4.3% |
| **Quarters (chosen)** | 18% | 1.6% |

In a similar test, today's city moved about 3%. Laying out 980,000 files took 1.8 seconds, and finding the pieces that lie apart
another second. That is too long for a frame, so step 3 matters.

## Rules for every step

As in the [plan of the new center](plan-new-center.md): each step ends in a city that runs, with small local commits; tests, texts and
removed code belong to the same step; at least 55 frames per second in the real city; nothing is pushed without an OK.

## Part 1: districts

### Step 1: write the decision down

- New ADR 0036, "Districts made of plots, and houses that grow together". It replaces the treemap of ADR 0008 and says why.
- It also covers a change of principle. Today the same files always give the same city. From now on a running city keeps its places
  (step 3), so after many changes it can differ from one that was just started.

### Step 2: the plan of the districts

- New `layout/districts.ts` with the path, the streets and the fixed lengths. No DOM and no Three.js, and typed arrays instead of an
  object per plot, because there can be more than a million.
- `CityLayout` keeps its columns (`x`, `z`, `width`, …), so models, labels, glows and roads go on working. New is the outline of a folder.
- Tests with random trees: every folder is connected and inside its parent, no two files share a plot, no district reaches into the
  center, and the order of arrival doesn't matter for a new city.

### Step 3: changes while the city runs

- A new file takes a free plot of its folder. A deleted one leaves an empty lot, which the next new file takes.
- Only when a folder is full, the smallest large folder around it is laid out again. If that doesn't fit its length either, the next one is.
- The first layout of a large city must not stop the picture. If it takes longer than 50 ms, it moves to a Web Worker, as ADR 0008 foresaw.
- Tests: thousands of random changes keep all rules of step 2, and a change inside a folder with room moves nothing else.
- **Risk:** the largest step. During the first scan, files arrive in batches and the city grows all the time.

### Step 4: ground, streets and parks

- Round outlines for folders, lawns and streets. Lines and lamps on the streets, ponds and paths in the large parks, as today.
- Woods around the city follow its uneven edge.
- The ground is built in tiles, and only the tiles that changed are built again.
- Clicking finds the plot under the pointer directly. The marker of a selected folder follows its outline.
- The old treemap goes, with its tests. `split()` stays if the landmarks still need it.

## Part 2: merged houses

### Step 5: sections

- The sections of the test page move to `scene/kit/`: tenements for text, stone offices for source code, with yards, fire walls and
  roofs. Files below 2 KiB stay garden huts, and those from 10 MiB stay towers.
- `layout/houses.ts` decides which files form a house. Tests: at most 12, all connected, all alike.
- `scene/models.ts` draws them within the fixed budget of triangles. From far away, a section is a box that touches its neighbors.

### Step 6: everything that shows something on a house

- Lit windows, glow, "Color by" views, the marker and roads work for one section, not for the whole house.
- The label and the info panel name the file. New in the panel: how many files are in the same house.
- An empty lot shows bare brick walls on both sides.

## Part 3: measure and clean up

### Step 7: the real city

- A made-up city with a million files, the real home folder, and Firefox: frames per second, memory, and the pause while loading.
- Pictures by day and night, from above and from the street.
- `visual-design.md`, `city-map.md`, `scope.md` and the README describe the new city.

## When it is pushed

Two pull requests, each after an OK: part 1, then parts 2 and 3. Before each, also the slow checks.

## What came out different

- **Slices instead of a Web Worker** (step 3). The names of a million files would have to be copied to the worker first, which stops the
  picture as well. [ADR 0036](adr/0036-districts-made-of-plots.md) has the details.
- **Flat ground.** Folders are no longer steps: how deep a folder lies shows as the shade of its paving.
- **At least an eighth is free**, not a quarter, and the free ground of the folders inside counts. With real folders, which lie much
  deeper than the made-up ones, quarters would have left half of the city empty.
- **The whole ground is one surface** that is drawn from a map with one point per plot (step 4), not tiles.
- **A house stays within a square of 8 by 8 plots**, so that a new file only concerns the houses around it.

## Not in this plan

- Merged houses for programs, libraries, archives and media. They are what one looks for, so they stay alone.
- Streets that bend freely. They follow the plots, with round corners.
- Going public (replay in the browser, redaction, demo, video) follows after this, as `scope.md` says.
