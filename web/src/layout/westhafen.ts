import type { CivicPlan } from './civic-layout';
import { METER, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The Westhafen (ADR 0033, docs/visual-design.md): every image of the system is a ship, and where it lies says whether it
// runs. This says where each thing stands and which model it has; scene/kit/westhafen.ts builds the models. In meters,
// see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** How far the water lies below the quay, and how deep a ship goes. */
export const WATER = 1.5;
const DRAFT = 1.8;

/** The models, with their width, height and depth. */
export const MODELS = {
  harborSite: [78, 14, 166],
  granary: [74, 47, 24],
  crane: [12, 30, 12],
  ship: [62, 21, 13],
  shipLights: [62, 21, 13],
  shipFlag: [5, 9, 0.6],
  slip: [66, 4.4, 15],
  dock: [68, 5, 18],
  bootSign: [34, 3, 0.6],
  harborShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Where the ships lie, from the front to the back. The last one ends where the warehouse begins. */
const BASIN: Span = [-46, -4];
const SLIPWAY: Span = [-76, -52];
const DOCK: Span = [-112, -80];
const GRANARY_Z = -146;
/** The board on the warehouse, where the ships are announced. */
export const BOARD = { x: [-33, 5], y: [9, 23], z: GRANARY_Z + 12.6 } as const;

export function placeWesthafen(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, boxAt, put, open, placeRest } = planOn(quarter, ground, MODELS);
  put('harborSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  put('granary', null, [0, 0, GRANARY_Z]);
  put('crane', null, [-30, 0, -48]);
  put('crane', null, [31, 0, -48], { turn: Math.PI });

  // --- ships: in the water, on the slipway or in the dock ---
  const images = open('Images', [-38, 38], [DOCK[0], BASIN[1]]);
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
      images.place(building, around(0, z, long * size, [low, low + tall * size], wide * size));
      // One that nobody has started for a while is as gray as the dock.
      const isKept = under === 'dock';
      put('ship', building, [0, low, z], { size, ...(isKept ? { tint: 'quiet' as const } : {}) });
      if (under !== null) {
        put(under, null, [0, 0, z], { size });
      } else {
        put('shipLights', building, [0, low, z], { size, tint: 'light', lit: true });
      }
      if (!isKept) {
        put('shipFlag', building, [-26 * size, low + 7 * size, z], { size, tint: building.shade });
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

  // --- the boot menu: a line for each entry on the board of the warehouse ---
  const { x, y, z } = BOARD;
  const menu = open('Boot menu', x, [z - 0.6, z + 3], 0, [boxAt(x, y, [z - 0.5, z - 0.4])]);
  const line = Math.min(
    MODELS.bootSign[1] * 1.4,
    (y[1] - y[0]) / Math.max(1, menu.buildings.length),
  );
  menu.buildings.forEach((building, i) => {
    const [signWide, , thick] = MODELS.bootSign;
    const high = line / 1.4;
    const low = y[1] - (i + 0.5) * line - high / 2;
    const atX = (x[0] + x[1]) / 2;
    menu.place(building, around(atX, z, signWide, [low, low + high], thick));
    put('bootSign', building, [atX, low, z], { high, tint: 'light', lit: true });
  });
  placeRest('harborShed', [], [-37, 37], [-120, -114]);
  return plan;
}
