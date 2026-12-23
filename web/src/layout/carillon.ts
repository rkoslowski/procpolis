import type { CivicPlan, Move } from './civic-layout';
import { cells, METER, PLINTH, planOn, room, type Size, type Span } from './landmark';
import type { Quarter } from './quarter';
import type { Rect } from './treemap';

// The Carillon in the Tiergarten (ADR 0033, docs/visual-design.md): every line that can call a processor away from its
// work is a bell. This says where each thing stands and which model it has; scene/kit/carillon.ts builds the models. In
// meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  bellSite: [94, 14, 166],
  carillon: [40, 92, 18],
  bellFrame: [41, 17, 7],
  bellBeam: [32, 0.8, 0.8],
  bell: [4, 4.4, 4],
  peal: [4, 4.4, 4],
  bellShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Where bells hang in the tower, between its slabs. */
const BELFRY: { readonly x: Span; readonly y: Span } = { x: [-15.5, 15.5], y: [17, 85] };
const TOWER_Z = -122;
/** The same in a frame on the ground. */
const FRAME: { readonly x: Span; readonly y: Span } = { x: [-19, 19], y: [2, 15.4] };
const FRAMES_Z = -58;
/** How far a ringing bell swings, and how often a second: from hardly ever to all the time. */
const SWING = 0.3;
const swings = (often: number): number => 0.3 + 0.9 * often;

export function placeCarillon(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open, placeRest } = planOn(quarter, ground, MODELS);
  put('bellSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  const [wide, tall, deep] = MODELS.bell;
  /** Hangs the bells of a section in rows, from the top left. */
  const hang = (
    { buildings, place }: ReturnType<typeof open>,
    x: Span,
    y: Span,
    z: number,
    largest: number,
  ): void => {
    const spots = cells(buildings.length, x, y);
    const size = room(spots, wide * largest) / wide;
    for (const row of new Set(spots.map(([, atY]) => atY))) {
      const high = MODELS.bellBeam[1] * size;
      put('bellBeam', null, [(x[0] + x[1]) / 2, row + (tall / 2) * size - high / 2, z], {
        size,
        wide: x[1] - x[0] + 1,
      });
    }
    buildings.forEach((building, i) => {
      const [atX, atY] = spots[i] ?? [0, 0];
      const low = atY - (tall * size) / 2;
      place(building, around(atX, z, wide * size, [low, low + tall * size], deep * size));
      const rings = building.shade !== 'quiet';
      if (!rings) {
        put('bell', building, [atX, low, z], { size });
        return;
      }
      const often = typeof building.shade === 'number' ? building.shade : 0;
      // Not all at once, or they would look like one.
      const move: Move = {
        kind: 'swing',
        pace: swings(often),
        reach: SWING,
        start: (i * 0.37) % 1,
      };
      put('bell', building, [atX, low, z], { size, move });
      put('peal', building, [atX, low, z], { size, move, tint: building.shade, lit: true });
    });
  };

  const [foot, high, thick] = MODELS.carillon;
  put('carillon', null, [0, 0, TOWER_Z]);
  hang(
    open('Devices', [-foot / 2 - 4, foot / 2 + 4], [TOWER_Z - 14, TOWER_Z + 14], 0, [
      around(0, TOWER_Z - 4, foot - 4, [0, high], thick - 9),
    ]),
    BELFRY.x,
    BELFRY.y,
    TOWER_Z + 5,
    1.6,
  );
  for (const [name, x, scale] of [
    ['Processors', -23, 1],
    ['Follow-up work', 23, 0.8],
  ] as const) {
    const section = open(name, [x - 21, x + 21], [FRAMES_Z - 6, FRAMES_Z + 6]);
    if (section.buildings.length === 0) {
      continue;
    }
    put('bellFrame', null, [x, 0, FRAMES_Z], { size: scale });
    const span = ([from, to]: Span, at = 0): Span => [at + from * scale, at + to * scale];
    hang(section, span(FRAME.x, x), span(FRAME.y), FRAMES_Z, 1.3 * scale);
  }
  placeRest('bellShed', [], [26, 45], [-160, -100]);
  return plan;
}
