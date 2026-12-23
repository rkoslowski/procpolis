import type { CivicPlan } from './civic-layout';
import { litOf, METER, PLINTH, planOn, type Size } from './landmark';
import { logarithmic, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// The Tacheles, a ruin that people still lived and worked in (ADR 0033, ADR 0035, docs/visual-design.md): programs that
// go on running although their file is gone, and next to it a hostel for those whose file the city doesn't show. This says
// where the houses stand and which windows are lit; scene/kit/tacheles.ts builds the models. In meters, see landmark.ts.
// Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  guestSite: [104, 14, 60],
  ruin: [72, 34, 30],
  hostel: [22, 17, 16],
  guestLight: [1.7, 2.4, 0.2],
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
  hostel: { bay: 4, floor: 3.4, base: 3.8, sill: 0.6, floors: [3, 3, 3, 3, 3] },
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

const Z = -28;
const RUIN = -13;
const HOSTEL = 39;

export function placeTacheles(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('guestSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  /** The more programs, the more windows are lit. */
  const lights = (
    house: keyof typeof FRONTS,
    building: Building | null,
    x: number,
    count: number,
  ) => {
    const windows = scattered(windowsOf(FRONTS[house]));
    const front = Z + MODELS[house][2] / 2 - 0.4;
    const lit = count === 0 ? 0 : Math.max(1, litOf(logarithmic(count, 1000), windows.length));
    for (const [atX, atY] of windows.slice(0, lit)) {
      put('guestLight', building, [x + atX, atY, front], { tint: 'light', lit: true });
    }
  };

  const [wide, high, deep] = MODELS.ruin;
  const old = open('Old programs', [RUIN - wide / 2, RUIN + wide / 2], [Z - deep / 2, -4]);
  const [block] = old.buildings;
  put('ruin', block ?? null, [RUIN, 0, Z]);
  if (block !== undefined) {
    old.place(block, around(RUIN, Z, wide, [0, high], deep));
    lights('ruin', block, RUIN, block.people?.length ?? 0);
  }

  // One house for all others: who they are is in its info panel.
  const [w, h, d] = MODELS.hostel;
  const walls = around(HOSTEL, Z, w, [0, h], d);
  const { buildings } = open('Hostel', [HOSTEL - w / 2, HOSTEL + w / 2], [Z - d / 2, -4], 0, [
    walls,
  ]);
  put('hostel', null, [HOSTEL, 0, Z]);
  const count = buildings.reduce((sum, { people = [] }) => sum + people.length, 0);
  lights('hostel', null, HOSTEL, count);
  return plan;
}
