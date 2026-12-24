import type { CivicPlan } from './civic-layout';
import { bundled, METER, PLINTH, planOn, type Size } from './landmark';
import type { Quarter } from './quarter';
import type { Rect } from './treemap';

// The fire station (ADR 0035, docs/visual-design.md): every device that can call a processor away from its work has a
// gate, and the lamp above it flashes while it calls, the more often the faster. This says where each thing stands and
// which model it has; scene/kit/fire-station.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM
// and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  fireSite: [72, 14, 62],
  fireBay: [4.8, 11, 13],
  fireTower: [7, 27, 7],
  fireLamp: [1.7, 1.3, 1.7],
  fireTruck: [3.2, 3.8, 9],
} as const satisfies Record<string, Size>;

/** The rows of gates, from the back. The front one is only built when the back one is full. */
const ROWS = [-48, -14] as const;
const PER_ROW = 12;
const TOWER_X = -31;
/** The left end of the gates, next to the tower. */
const LEFT = -27;
/** Flashes per second: from hardly ever to all the time. More than three could harm people with epilepsy. */
const flashes = (often: number): number => 0.4 + 2.1 * often;

export function placeFireStation(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('fireSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  const [wide, high, deep] = MODELS.fireBay;
  const devices = open('Devices', [-35, 35], [-60, -3]);
  put('fireTower', null, [TOWER_X, 0, ROWS[0]]);
  const gates = bundled(devices.buildings, PER_ROW * ROWS.length);
  const inRow = gates.length > PER_ROW ? Math.ceil(gates.length / ROWS.length) : PER_ROW;
  gates.forEach((building, i) => {
    const x = LEFT + ((i % inRow) + 0.5) * wide;
    const z = ROWS[Math.floor(i / inRow)] ?? ROWS[0];
    devices.place(building, around(x, z, wide * 0.999, [0, high], deep));
    put('fireBay', building, [x, 0, z]);
    const { shade } = building;
    // One that is silent has no light at all.
    if (typeof shade === 'number') {
      put('fireLamp', building, [x, 6.1, z + deep / 2 - 0.2], {
        tint: shade,
        lit: true,
        // Not all at once.
        move: { kind: 'blink', pace: flashes(shade), start: (i * 0.37) % 1 },
      });
    }
  });
  put('fireTruck', null, [14, 0, -31], { turn: Math.PI / 2 });
  return plan;
}
