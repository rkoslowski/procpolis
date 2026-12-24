# 23. The city stays plain until all data is there

- Date: 2026-12-17
- Status: Accepted. Amends [ADR 0016](0016-every-fact-has-a-place.md) and [ADR 0017](0017-processes.md) (processes as
  figures), and the order of the milestones in [docs/scope.md](../scope.md). Its condition is met: [ADR 0033](0033-berlin-from-a-kit.md) says how the city looks now

## Context

M3 drew every process as a figure on the roof of its program, and M4 drew lines of light from the kernel to each
program that starts. Both work. But 121 rows of the inventory are still open, and every one of them can ask for a
look of its own. How the city should look can be decided much better once it is known what it has to show.

## Decision

**Data first, looks last.** M5 (network) is followed by all seven tracks. M6, with the visual pass, the replay in the browser, the public
demo and the video, comes after them.

**Until then there is one language: blocks.** A new row gets a block in a quarter, its facts in the inspector, and
nothing else. No figures, lines or effects.

**Processes have no shape of their own.** They belong to the building of their program. Those without one belong to a block: one for
the threads of the kernel in the citadel, three in the guest house. A block is the higher, the more processes it stands for.
Clicking on a building or a block lists them, and every one can still be selected, inspected and found.

**A building lights up when its program starts or ends**: blue, green, or red for a failure. That is a color, not
another shape, and without it nobody would see that a build is running.

**The scene knows nothing about processes** (`web/src/scene/`). It draws files, quarters and colors. Where a process belongs is decided in
`layout/people.ts`.

## Direction for M6

Not decided, but this is what the code should not stand in the way of:

- Three.js stays. The stream, `store/` and `layout/` don't depend on it, so a new look only changes `scene/`.
- A kit of some 20 to 40 models instead of one box, drawn with instancing: detailed when near, boxes when far. Hundreds of
  thousands of files can't have a model each. The one mesh of today becomes one per model.
- The data chooses model, height, windows and light.
- Models come from code (Three.js, or Blender scripts) or from free kits, after checking each license. AI generators only for a few
  landmarks, and never with data of a real system.
- It begins with two or three small samples of a style on the same recording.

## Alternatives considered

- **Keep the figures and leave them alone**: no work today, but every change to the layout has to move them along, and M6
  would replace them anyway.
- **Processes only in the list**: less code still, but then kernel threads and containers have no place in the city (ADR 0016).
- **The visual pass right after M5**: an attractive demo much earlier, but a look made for half of the data.
- **Another engine** (Unreal, Godot): a second client for the stream, and a demo in the browser would be much harder.

## Consequences

- The load of a single process can't be seen in the scene any more, only in the list, the inspector and, for groups, the town hall.
- The public demo and the video come much later than planned.
- The code of the figures and the lines (since 2026-12-24 there are new ones, `web/src/scene/calls.ts`) is in the history: `web/src/scene/people.ts` and `streaks.ts`, before this ADR.
