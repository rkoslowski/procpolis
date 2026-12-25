# 37. A city on a river, with a natural edge

- Date: 2026-12-24
- Status: Accepted. Replaces "one center in the middle of the city" of [ADR 0035](0035-a-center-on-the-spree.md) and the square paths of
  [ADR 0036](0036-districts-made-of-plots.md). Which files lie on which bank is replaced by [ADR 0043](0043-both-banks-get-the-same.md)

## Context

Seen from above, the city was a large rectangle. A straight, green strip with the river divided it, and all landmarks stood next to each
other in that strip. The user wanted a natural outline, a river that runs through the city with everything else built around it, landmarks
that are spread over the inner city, and the Ringbahn around them.

## Decision

**First the land, then the files.** `layout/terrain.ts` decides what each spot is: river, landmark, tracks, land for files, or outside of the city.
It needs nothing but the number of plots, so the same files give the same land. The files take what is left.

**The outline is a sum of waves.** For each direction, a few long and short waves say how much further than usual the city reaches. How many streets there
will be is only known once they are there. So a half is laid out, measured, and laid out again with a smaller outline, until at most about a
twentieth of the land is left over.

**The path goes around obstacles.** It used to be one Hilbert curve in a square. Now it consists of blocks of 8 by 8 plots. They follow a larger
Hilbert curve, but only inside of the city. Where it would leave the city and come back elsewhere, the path takes the shortest way
through free blocks at the edge. So whatever is close on the path is still close on the ground.

**The larger the city, the further apart the landmarks.** In a small city they stand side by side, as before. From about 20,000 files on
they move apart, until whole districts lie between them. They keep their order from west to east, so they never touch. True to scale stays: only the distances grow.

**The river has a fixed course.** It bends between the landmarks and further outside. The system stays on its north bank, everything else on the
south bank. A promenade and a road follow both banks, and bridges cross it wherever there are houses on both sides.

**The Ringbahn runs around the landmarks** on a viaduct of brick, as soon as they are spread. No house stands below it. Its trains
show the load of the system, the average of the last minute: one for each tenth of what the processors can take on. With ten trains, every processor has
work. Up to twenty run when programs have to wait, and none without any load. Their number says it, not their speed, so it can be read at a
glance and without motion too. A click on the line opens the load in the info panel.

## Alternatives considered

- **Cutting the outline out of the old square path**: the first attempt. Folders were torn apart at the edge, large areas stayed
  green, and 300,000 files took 12.6 seconds.
- **A river between any two halves of equal size**: a course that depends on the files would move every time they grow.
- **Landmarks among the files, where the folders they are about lie**: closer to a real city, but they would move with every new layout.
- **Trees or fields along a straight edge**: hides the rectangle from the ground, not from above.

## Consequences

- Laying out 300,000 files takes about 1.25 seconds instead of 0.56, because the outline has to be fitted. It is still done in slices next to the
  old city, so the picture goes on.
- A flight over 300,000 files is as smooth as before: 12 of 1,149 pictures took longer than 25 ms in Chromium (before: 13 of
  1,151), and 231 of 901 in Firefox (before: 222 of 909). So Firefox has the same old problem, and not a new one.
  Later it turned out that most of it came from measuring Firefox without a window ([ADR 0038](0038-models-from-a-worker.md)).
- A corner of the river, a notch in the edge or a landmark can lie between two parts of a folder. Its piece of the path goes on behind it.
- When a city grows so much that it gets a new outline, the landmarks can move a little.
- A small city has no Ringbahn. There, the load is only in the info panel of the power station, as before.
