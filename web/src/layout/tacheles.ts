import type { CivicPlan } from './civic-layout';
import { litOf, METER, PLINTH, planOn, type Size } from './landmark';
import { BLOCKS } from './people';
import type { Quarter } from './quarter';
import type { Rect } from './treemap';

// The Tacheles, a ruin that people still lived and worked in (ADR 0033, docs/visual-design.md): who runs a program that
// has no building in the city. This says where each house stands and which model it has; scene/kit/tacheles.ts builds the
// models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  guestSite: [89, 14, 166],
  ruin: [72, 34, 30],
  inn: [26, 29, 20],
  shuttered: [26, 23, 20],
  guestLight: [1.7, 2.4, 0.2],
  guestCrack: [0.3, 2.2, 0.2],
  guestHut: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Windows in a front: one per bay and floor. A ruin has lost some of its floors. */
export interface Front {
  readonly bay: number;
  readonly floor: number;
  /** The height of the lowest floor with windows. */
  readonly base: number;
  readonly sill: number;
  /** How many floors stand in each bay, from left to right. */
  readonly floors: readonly number[];
  /** Bays without windows: the arch goes through them. */
  readonly gate?: readonly number[];
}
export const WINDOW = { width: 1.7, height: 2.4 } as const;
export const FRONTS = {
  ruin: {
    bay: 4,
    floor: 5,
    base: 6,
    sill: 1.2,
    floors: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 4, 4, 3, 3, 2, 1, 1],
    gate: [6, 7, 8, 9],
  },
  inn: { bay: 4, floor: 4, base: 5, sill: 0.9, floors: [3, 3, 3, 3, 3, 3] },
  shuttered: { bay: 4, floor: 4, base: 1, sill: 0.9, floors: [4, 4, 4, 4, 4, 4] },
} as const satisfies Record<string, Front>;
/** Floors that the arch of the ruin takes. */
export const GATE_FLOORS = 3;

/** The middle of the sill of each window, in meters from the middle of the house. */
export function windowsOf(front: Front): (readonly [x: number, y: number])[] {
  const { bay, floor, base, sill, floors, gate = [] } = front;
  return floors.flatMap((count, i) =>
    Array.from({ length: count }, (_, k) => k)
      .filter((k) => !gate.includes(i) || k >= GATE_FLOORS)
      .map((k) => [(i + 0.5 - floors.length / 2) * bay, base + k * floor + sill] as const),
  );
}

/** People go to bed in no order. The same windows shine for the same number of people. */
const scattered = <T>(list: readonly T[]): T[] =>
  list
    .map((item, i) => ({ item, at: (Math.sin((i + 1) * 78.233) * 43758.5453) % 1 }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);

/** Who lives where. The ruin is the landmark, so the others leave it in view. */
const HOUSES = [
  { id: BLOCKS.foreign, model: 'inn', light: 'guestLight', x: -30, z: -56, size: 1 },
  { id: BLOCKS.hidden, model: 'shuttered', light: 'guestCrack', x: 30, z: -56, size: 1 },
  { id: BLOCKS.homeless, model: 'ruin', light: 'guestLight', x: 0, z: -118, size: 1.18 },
] as const;

export function placeTacheles(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open, placeRest } = planOn(quarter, ground, MODELS);
  put('guestSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  const guests = open('Guests', [-42, 42], [-140, -44]);
  for (const { id, model, light, x, z, size } of HOUSES) {
    const building = guests.buildings.find((one) => one.id === id) ?? null;
    put(model, building, [x, 0, z], { size });
    if (building === null) {
      continue;
    }
    const [wide, high, deep] = MODELS[model];
    guests.place(building, around(x, z, wide * size, [0, high * size], deep * size));
    const windows = scattered(windowsOf(FRONTS[model]));
    const lit = building.shade === 'quiet' ? 0 : litOf(building.height, windows.length);
    for (const [atX, atY] of windows.slice(0, lit)) {
      put(light, building, [x + atX * size, atY * size, z + (deep / 2 - 0.4) * size], {
        size,
        tint: 'light',
        lit: true,
      });
    }
  }
  const known: readonly string[] = HOUSES.map(({ id }) => id);
  placeRest(
    'guestHut',
    guests.buildings
      .filter(({ id }) => !known.includes(id))
      .map((building) => ({ building, place: guests.place })),
    [-42, 42],
    [-160, -142],
  );
  return plan;
}
