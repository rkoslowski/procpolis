# 35. A center on the Spree, true to scale, with fewer things in it

- Date: 2026-12-23
- Status: Accepted. Replaces parts of [ADR 0033](0033-berlin-from-a-kit.md): how large the landmarks are, where they stand, and "the layout
  does not change". Amends [ADR 0029](0029-compounds.md) (what a compound looks like) and
  [ADR 0034](0034-flatpak-and-images-as-summaries.md) (runtimes have no building, images stand at the container terminal).
  The strip in the middle is replaced by [ADR 0037](0037-a-city-on-a-river.md)

## Context

All landmarks were built, and the user went through them one by one. Nearly every fact had a thing of its own to look at: 57 bells,
186 offices, over a hundred market stalls. Many looked alike and could only be told apart by a click, and then the info panel said it better.

They also stood in a row behind the files that was three and a half times as wide as the city, and grew with the number of files. With
410,000 files, the TV Tower would have been 5,800 m high next to houses of 16 m.

## Decision

**Only what says something at a glance has a building.** Everything else is a *detail*: it is in the list of its landmark, with the
same facts, processes and links as before, but has no box of its own. Selecting it marks the landmark. A plan says what stands in the city;
whatever it leaves out becomes a detail by itself, so no fact can get lost.

**True to scale.** One meter of a landmark is as long as one of a house, on every machine. Small things that say something (containers,
fans, bollards, batteries) are two to three times larger than life.

**One center in the middle of the city.** The files lie in two halves: folders of the system behind it, all others in front. Between them is a
strip of fixed depth with the Spree in it, and the landmarks stand on its banks in six groups. The strip lies at the origin of the
scene, so it never moves, however the files grow.

**A landmark without data is a park**, and each landmark has a limit for how much it shows. The label says so when there is more.

**Folders grow in small steps.** A folder has room for up to a quarter more than it holds, not for the next power of two as in ADR 0033.
So about a tenth of the ground is free instead of up to half, and the city looks built, not empty. The price: a new file in a small folder moves
its neighbors more often. Only the width of the whole city still doubles, because everything would move with it. Between large parts
of a folder the layout leaves room for a street.

**Light instead of figures.** Lit windows say that somebody is there, and their color how hard they work.

## Alternatives considered

- **Landmarks as large as before**: readable from the overview, but a different world next to the houses.
- **A row at the edge, at true scale**: no change of the layout, but far from most files, and outside of the city it belongs to.
- **A clearing in the treemap, wherever the largest folders meet**: closer to a real city, but it would move whenever they grow.
- **Texts written by hand for what lost its building**: shorter lists, but new code for each kind of thing, and easy to forget one.

## Consequences

- From high above, the center is a spot of one kilometer in a city of many. So the camera starts over it, and its name can be read
  from everywhere.
- The sensor, the server and the protocol don't change. Old recordings play in the new city.
- The layout knows which roots belong to the system: by the first folder of their path. `/var/home`, `/run/media` and whatever
  it doesn't know count as the user's own.
- The figures of processes and their code are gone.
