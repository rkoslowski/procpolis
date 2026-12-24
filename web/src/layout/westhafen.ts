import { WATER } from './center';
import type { CivicPlan } from './civic-layout';
import { METER, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The Westhafen (ADR 0033, docs/visual-design.md): every image of the system is a ship, and where it lies says whether it
// runs. This says where each thing stands and which model it has; scene/kit/westhafen.ts builds the models. In meters,
// see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** How deep a ship goes. */
const DRAFT = 1.8;

/** The models, with their width, height and depth. */
export const MODELS = {
  harborSite: [96, 14, 112],
  crane: [12, 30, 12],
  ship: [62, 21, 13],
  shipLights: [62, 21, 13],
  shipFlag: [5, 9, 0.6],
  slip: [66, 4.4, 15],
  dock: [68, 5, 18],
  harborShed: [44, 7, 12],
} as const satisfies Record<string, Size>;

/** Where the ships lie, from the front to the back, and west of the crane. */
const SHIPS_X = -12;
export const BASIN: Span = [-32, -4];
const SLIPWAY: Span = [-54, -36];
const DOCK: Span = [-94, -58];

export function placeWesthafen(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('harborSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  put('harborShed', null, [SHIPS_X, 0, -103]);
  // Next to the ramp, with its arm over the ship there.
  put('crane', null, [30, 0, (SLIPWAY[0] + SLIPWAY[1]) / 2], { turn: -Math.PI / 2 });

  // --- ships: in the water, on the slipway or in the dock ---
  const images = open('Systems', [-46, 22], [DOCK[0], BASIN[1]]);
  const [long, tall, wide] = MODELS.ship;
  const berth = (
    ships: readonly Building[],
    [back, front]: Span,
    y: number,
    under: 'slip' | 'dock' | null,
  ): void => {
    const deep = (front - back) / Math.max(1, ships.length);
    const size = Math.min(1, (deep * 0.85) / (under === null ? wide : MODELS[under][2]));
    ships.forEach((building, i) => {
      const z = front - (i + 0.5) * deep;
      const low = y * size;
      images.place(
        building,
        around(SHIPS_X, z, long * size, [low, low + tall * size], wide * size),
      );
      // One that nobody has started for a while is as gray as the dock.
      const isKept = under === 'dock';
      put('ship', building, [SHIPS_X, low, z], {
        size,
        ...(isKept ? { tint: 'quiet' as const } : {}),
      });
      if (under !== null) {
        put(under, null, [SHIPS_X, 0, z], { size });
      } else {
        put('shipLights', building, [SHIPS_X, low, z], { size, tint: 'light', lit: true });
      }
      if (!isKept) {
        put('shipFlag', building, [SHIPS_X - 26 * size, low + 7 * size, z], {
          size,
          tint: building.shade,
        });
      }
    });
  };
  const runs = images.buildings.filter(({ shade }) => shade === 'good');
  const next = images.buildings.filter(({ shade }) => shade === 'info');
  berth(runs, BASIN, -WATER - DRAFT, null);
  berth(next, SLIPWAY, 3.2, 'slip');
  berth(
    images.buildings.filter((image) => !runs.includes(image) && !next.includes(image)),
    DOCK,
    0.6,
    'dock',
  );
  return plan;
}
