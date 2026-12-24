# 43. Both banks of the river get about the same

- Date: 2026-12-24
- Status: Accepted. Replaces "the system stays on its north bank, everything else on the south bank" of
  [ADR 0037](0037-a-city-on-a-river.md)

## Context

The files of the system stood north of the river, all others south of it. Most computers have much more of one than of the other. So one bank was a
city and the other one a few houses with landmarks, and the center lay at the edge instead of in the middle. Besides, each large
folder kept its free ground in one piece, an eighth of all it has. In a large city that was a huge meadow, often right at the center.

The user wanted houses all around the center, about the same on all sides, but not perfectly even.

## Decision

**One line, cut near its middle.** All top folders stand in a line, those of the system first. What comes before the middle goes north, the rest
goes south. A bank may have 4 percent of the plots more than its half, because an even city isn't worth more folders on both banks.

**Only the folders on the cut have ground on both banks.** If the middle lies in a large folder, it is cut between two of its folders, and if
necessary again inside of one of them. Its own files stay together, in the north. That is one folder on each level, for example `/usr` and
`/usr/share`. All others lie on one bank, in one piece, as before. The fence around a selected folder goes around both parts.

**The cut stays until the city is laid out anew.** New files go to where their folder is, and a new top folder to the bank that has less.

**Free ground lies in small parks,** of 12 to 51 plots, between the houses of a large folder. It is still an eighth.

**The outline fits more closely.** What is left over at the end of the path is a park in the east. It was meant to be 5 percent of the land at most, but
in 42 made-up cities it was up to 24. The outline is now looked for from both sides, too small and too large, and the smallest one that
is large enough wins: 3.5 percent on average, and 12 in the worst city, in the same time.

## Alternatives considered

- **Keep the banks, and move the landmarks into the middle of the larger part**: then the river would run along the edge of the city.
- **Give each folder to the bank with less**: folders next to each other in the tree would lie on different banks, without any rule that can be explained.
- **One path across the river**: the simplest rule, but a path that crosses at bridges tears many folders apart instead of a few.

## Consequences

- "North is the system" is not true any more. The names on the ground and the info panel say what a folder belongs to.
- The name of a folder on both banks stands on its part in the north.
- Rarely, a street still cuts a corner off a folder: 35 times in 150 made-up cities, and 70 times before.
- A city that was drawn before looks different once.
