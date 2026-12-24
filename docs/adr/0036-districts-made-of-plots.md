# 36. Districts made of plots, and houses that grow together

- Date: 2026-12-24
- Status: Accepted. Replaces the treemap for files of [ADR 0008](0008-frontend-and-layout.md), and "folders grow in small steps" of
  [ADR 0035](0035-a-center-on-the-spree.md). The quarters inside of landmarks still use the treemap.
  The path through a square is replaced by [ADR 0037](0037-a-city-on-a-river.md)

## Context

In the treemap, a folder was a rectangle, cut into smaller rectangles. That is easy to compute, but no city looks like it. The user wanted
folders that look connected without being one large rectangle, and houses that grow together as in Berlin. Both were tried on a test
page first, and the user liked them.

## Decision

**All plots have the same size, 20 by 20 m.** A winding path visits each of them, a Hilbert curve: whatever is close on the path is close on
the ground. A folder gets the next piece of the path, first for its files, then for its folders by name. So its ground is connected,
compact, and inside that of its parent. The two halves of the city have a path each.

**Folders with 60 plots or more are districts.** Where a later plot of one district would touch another one, it becomes a street. Streets that
connect nothing are green instead. Sometimes a street cuts off a few plots of a folder. They become green too, and the folder goes on
further along the path.

**A district has room to grow.** At least an eighth of it is free, and shows as park. The free ground of the folders inside counts, because
real folders lie up to twenty deep: with an eighth at every level, half of the city would be empty.

**A running city keeps its places.** A new file takes a free plot of its folder. A deleted one leaves a bare lot. Only when a folder is full, the
smallest district around it that has room is laid out again, on the ground that it has. So the city depends on its history now: after
many changes, it can differ from one that was just started. Until now, the same files always gave the same city. This was a nice rule for tests, but it
moved houses only to keep it.

**A new city is built next to the old one.** Laying out a million files takes more than a second. This is needed when the page opens, when the first
scan ends, and after changes so large that whole districts have no room left. The work is cut into slices of a few milliseconds, one with every
picture, and the finished city replaces the one before. A file that comes in between is added right after that.

**The ground is flat.** Folders used to stand on each other like steps, one meter for each level. Now all houses stand at the same height, and how
deep a folder lies shows as the shade of its paving. A single surface can draw all of it from a map with one point per plot.

**Houses that are alike and next to each other are one building**, up to twelve files of one folder. Each file is a section with its own
door. A section only has to know which of its eight neighbors belong to it. Turned into place, 15 shapes cover all 47 neighborhoods, and a few
more those with a bare wall next to a bare lot. A house stays within a square of 8 by 8 plots, so a change only concerns the houses in it.

## Alternatives considered

- **Voronoi cells** (each folder owns whatever is nearest to its center): the most natural outlines, but slanted edges on which no
  house fits, and a small change moves many borders.
- **Placing each file next to its folder's others wherever there is room**: grows like a real city, but gaps between folders fill up at random, and
  whoever comes late ends up in pieces.
- **A treemap with rounded corners**: far less work, but still rectangles in rectangles.
- **Laying out everything after each change**, as before: simple, and the same files give the same city. But one new file then moves
  up to 12% of all others, because everything after it on the path moves along.
- **A Web Worker for the layout**, as ADR 0008 foresaw: it would need a copy of every name first, and copying a million of them stops the
  picture as well. The scene can't move into it anyway, and that is almost half of the work.

## Consequences

- Measured with the shape of real folders (403,000 entries): 12.5% of the ground is park and 15% streets. One new file or folder moves
  0.1% of the others on average, and 4% in the worst of 150 tries.
- Laying out everything takes about twice as long as with the treemap. But the picture no longer stops for two seconds with a million
  files: when the new city replaces the old one, one picture takes 0.1 to 0.3 seconds.
- Making room has one budget per picture (60,000 plots). A folder without room asks the larger one around it, and so on. When thousands of
  folders were full at once, during a slow scan, each of them went all the way up again, and the picture stood still for 12 seconds. Now the
  first one that finds no room within the budget calls for a new city instead.
- What is under the mouse is found by going from plot to plot along the line of sight. The treemap needed a search through folders.
- The layout is the only part that changed its data. The sensor, the server, the protocol and old recordings stay as they are.
