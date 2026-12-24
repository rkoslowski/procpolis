# 39. The page is a network map

- Date: 2026-12-24
- Status: Accepted

## Context

Around the city stood seven panels, all open at once: the state of the connection, the quarters, the inhabitants, the recent changes, the
mounts, the colors and the time of day. That was right while the data was new, but it was too much to look at, and nothing said where to
start. Three sketches were made: a signpost, a network map of the S-Bahn, and the plaque of a viewing deck. The user chose the map.

## Decision

**At first there is only the city**, with a small round network map in the corner, a button "Light and color", and one hint that goes away
for good after the first click.

**The landmarks are stations.** Those north of the Spree are on the green line, those south of it on the yellow one, from west to east as
in the city (`ui/network.ts`). The ring is the Ringbahn, with as many trains as run in the city. A station shows its most important value.

**A red station needs attention, and only for something one can act on**: services that failed, programs that crashed or need a restart, a
battery that is nearly empty, firmware updates. A protection that could be stronger doesn't count: it stays like that for years, and a
station that is always red says nothing.

**The map opens over the city**, with a search for places, programs and files (`ui/find.ts`). It also holds the running programs, the recent
changes, and an explanation of what one sees and how to move. The slash key opens it, and Escape goes one step back.

**What is selected gets a card.** It starts with the most important value and what the thing is, then a few facts; the others are one click
away, but never a warning. Its foot is the piece of the line with the next stations. The mounts are on the card of Storage.

**The connection is only mentioned while something is wrong.** How many files and processes there are stands at the foot of the map.

**In the city, only landmarks have signs.** Other names are plain text, and folders get one only when they are large on screen.

**The font is Cantarell**, served by our own server, because the policy allows nothing else, and the page must look the same everywhere. It is
the unchanged file, with its license (SIL OFL 1.1) next to it in `web/src/fonts/`.

## Alternatives considered

- **The signpost** has the least at first, but covers the middle of the city when it is open.
- **The viewing deck** is always there, so it is the least calm.
- **A framework for the page**: it is one page with a few parts, and plain DOM code does it without another dependency.
- **An index for the search**: looking at every name takes less than 20 ms with 300,000 files, so there is nothing to keep up to date.

## Consequences

- A new landmark becomes a station by itself. What needs attention there has to be added to `careFor()`.
- Nothing that the panels showed is gone, but some of it is one click further away.
- On a phone the lines run from top to bottom, with the names beside them.
