# Performance plan: a large city that stays smooth and beautiful

- Date: 2026-12-23
- Status: In progress. Items 1, 7, 10, 12, 13, 14, 18 and 20 are built ([ADR 0038](adr/0038-models-from-a-worker.md)), item 8 is dropped

The city draws one box per file, and real buildings near the camera. This plan lists what can make that faster, what each item
gains, and what it does to the look. It belongs to step 13 of the [building plan](plan-new-center.md), "measure and clean up".

## Where it stands

60 pictures per second leave 16.7 ms for each. Time of the graphics card per frame, at 1600 × 857 pixels:

| View | 300,000 files | 1,000,000 files |
| --- | --- | --- |
| Whole city | 10 to 11 ms | 20 ms |
| Over a district | 12 ms | 16 ms |
| Over a district, pixel ratio 2 (a sharp screen) | 25 ms | 26 ms |
| Whole city, pixel ratio 2 | 23 ms | 33 ms |
| Fast flight of the camera | 60 fps, but single frames take up to 150 ms | about 30 fps |

So there are three problems: sharp screens, stutter, and very large cities.

**How this was measured:** with made-up cities from `web/bench.html`, in Chrome without a window, on an integrated Radeon 780M, with the
code just before commit `5caf070`. Another program used the computer at times, so expect an error of about 1 ms. **Not measured:** Firefox,
a real system, and other graphics cards. The flight was faster than people usually move, so its shadows are a worst case.

## Rules for the look

- Only what is smaller than about 2 pixels gets simpler, or everything for as long as the camera moves. At rest, the quality is full.
- Nothing pops. One level of detail fades into the next.
- Landmarks and the houses nearby never get worse.
- Each item is compared in pictures before and after: whole city, district, street and center, by day and at night.

## The list

### A. Draw less

1. **Skip boxes outside the picture** (built, `scene/boxes.ts`). Neighbors share a tile, and tiles outside the picture aren't drawn.
   - Gain, if no box outside were drawn: 20 to 12.5 ms for the whole city and 16 to 7 ms over a district, with a million files. Tiles are
     coarser, so they get a little less.
   - Look: the same.
2. **Merge distant boxes into blocks.** With a million files, 333,000 of the 444,000 boxes in the picture are smaller than 2 pixels. A
   distant folder becomes one block with the average color and height of its houses.
   - Look: the same if the limit is right. The risk is a visible change of color, also under a lens and with lit windows.
3. **A simpler surface far away.** Where windows are too small to see, the shader shouldn't compute them.
   - Gain: at most 5 to 6 ms with a million files, with plain walls everywhere. With 300,000 files at most 2 ms.
4. **Smaller data per box.** Each has a 4×4 matrix, a color and a look, 78 bytes. Position, size and color fit into about 24.
   - Gain: less memory, and faster changes. The effect on the frame isn't measured.
5. **Skip landmarks outside the picture**, and choose their detail by their size on screen. Today they are always drawn, and all change at
   the same distance (`DETAILED_WITHIN` in `scene/landmarks.ts`).
   - Gain: about 1 ms, and about 100 draw calls.

### B. Sharp screens

6. **Adaptive resolution.** A little lower while the camera moves, full at rest. Today the pixel ratio is fixed, up to 2 (`scene/city.ts`).
   - Gain: 6 to 8 ms with a ratio of 1.5 instead of 2.
   - Look: slightly softer in motion only.

### C. Shadows

7. **Redraw shadows less often** (built: at most about eight times per second). They were drawn again when the light's view moves, and each time a building changes its level of
   detail. In the fast flight that was nearly every frame.
   - Gain: 2 ms for each redraw with 300,000 files, 4 ms with a million.
   - Look: a shadow may follow a few frames late. That must not be visible.
8. **Leave out houses whose shadow falls outside the picture** (dropped on 2026-12-24). The shadows cover a fixed area around the view, so they
   stay right while the camera moves inside it. Without the houses at its edge, they would have to be drawn again with every
   movement, which is what item 7 ended.
9. **Two or three shadow maps** instead of one: sharp nearby, coarse far away. It costs time, but looks better.

### D. Stutter

10. **Build models in the background** (built, see [ADR 0038](adr/0038-models-from-a-worker.md)). Until now, each is built when it is first seen (`batch()` in `scene/models.ts`).
    - Gain: the largest take 25 to 40 ms each. Several at once cause the frames of 150 ms.
11. **Prepare the shaders at the start** (`compileAsync` in Three.js). Its share of the stutter isn't measured.
12. **Find nearby models faster** (built: a folder is skipped if neither one plot nor its highest building would be large enough). From high up the search takes 12 ms with 300,000 files and 24 ms with a million, though almost no
    house is large enough. A folder is searched if the folder is large on screen. If each folder knew its largest building, most
    could be skipped.

### E. Live changes

13. **Update only parks that changed** (built differently: everything is written again, but a slice with every picture). One file with another size rewrites all parks, streets and window lights.
    - Gain: 6 to 19 ms per change with 300,000 files, 25 to 29 ms with a million.
14. **Recolor in portions** (built, both the sorting and the painting). Another view recolors every file at once, and an open view does so once a minute.
    - Gain: a pause of 50 to 140 ms with 300,000 files, about 180 ms with a million.
15. **Decode and lay out in a Web Worker.** `store/` and `layout/` have no DOM and no Three.js for this reason (ADR 0008).
    - Gain: a pause of 0.13 to 0.2 s with 300,000 files, 0.55 s with a million. The time for decoding isn't measured.
16. **Grow without starting over.** When the reserved room is full, all boxes are written anew.
    - Gain: a pause of 0.1 to 0.2 s with 300,000 files, 0.44 s with a million.

### F. Memory and battery

17. **Store names more compactly**, for example as bytes that are decoded when shown. The test page used up to 330 MB with 300,000
    files and 740 MB with a million. How much of that is names isn't measured.
18. **30 instead of 60 pictures per second while nobody touches the city** (built, from one second after the last movement). It saves power, and the city disturbs less what it
    shows: its own load is part of the picture.

### G. Safety net

19. **Quality levels**: automatic, high and low. Automatic follows the measured time per frame.
20. **A speed test that can be repeated** (built: `bench.html?view=flight`, which also says what the late pictures did), with fixed views, a fixed flight, and the longest frames, not only the average. It comes early,
    because every other item needs it.

## Beauty to buy with the time saved

None of these is measured, so each starts with a test.

- **A middle level of detail.** A large program has 48,000 triangles, so the budget of 1.5 million is enough for 31 of them. With a middle
  level, many more houses could look good.
- **Soft shading** in corners and under eaves, which makes houses stand firmly on the ground.
- **At night**, a gentle glow around lights.
- **By day**, reflections in the Spree and the shadows of clouds.

## Order

| Step | Items | Why |
| --- | --- | --- |
| 1 | 20, 1, 10, 12, 7 | Measuring first, then most of the stutter goes, and the look stays the same |
| 2 | 6, 13, 14, 8, 18 | Sharp screens, live changes, battery |
| 3 | 2, 3, 4, 15, 16, 17 | Only needed for very large cities. Measure again before each |
| 4 | 9 and the middle level of detail, then the rest of the beauty | Pays with what steps 1 to 3 saved |

**Measured again on 2026-12-24:** on a sharp screen, 3 of 566 pictures of a flight are late in Chromium and 6 of 583 in Firefox. So item 6 isn't needed on
the Radeon 780M.

**After items 12, 13, 14 and 18**, the same day, with 300,000 files and `bench.html?view=changes`. The longest time that all scripts took for one picture:

| What happens | Before | After |
| --- | --- | --- |
| Other colors | 121 ms | 20 ms |
| Back to no colors | 71 ms | 15 ms |
| A file comes | 27 ms | 11 ms |
| A file goes | 20 ms | 7 ms |
| Choosing the models while the camera moves | 3.7 ms | 0.2 ms |

Items 5, 11 and 19 are small or depend on the others, and fit in wherever their code is touched anyway.

**Goal:** no frame over 33 ms in the flight with 300,000 files, 60 frames per second on a sharp screen at rest and in motion, and at least 55
over any view of a million files at a pixel ratio of 1.

## Not in this plan

- **WebGPU.** It could sort out hidden boxes on the graphics card, but its renderer in Three.js doesn't take our surface shaders. All of them
  would have to be rewritten. ADR 0008 put it off, and the items above should be enough. If they aren't, that needs an ADR of its own.
- **Fewer files or landmarks.** Everything keeps its place. Only how it is drawn changes.
