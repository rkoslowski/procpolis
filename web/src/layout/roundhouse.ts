import type { CivicPlan } from './civic-layout';
import {
  bundled,
  cells,
  inSteps,
  litOf,
  METER,
  PLINTH,
  planOn,
  room,
  type Size,
  type Span,
} from './landmark';
import type { Quarter } from './quarter';
import type { Rect } from './treemap';

// The disks as roundhouses, as railways had them in Pankow and Schöneweide (docs/visual-design.md): ten stalls in a circle
// around a turntable, and a gap for the track that leads in. This says where each thing stands and which model it has;
// scene/kit/roundhouse.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The circle, from the turntable to the back walls of the stalls. */
export const CIRCLE = { table: 12, gate: 28, back: 46 } as const;
/** Every stall takes a twelfth of the circle. The two that are missing are the way in. */
export const STALLS = 10;
export const WEDGE = (2 * Math.PI) / (STALLS + 2);
const STALL_WIDE = 2 * CIRCLE.back * Math.tan(WEDGE / 2);
const STALL_DEEP = CIRCLE.back - CIRCLE.gate;

/** The models, with their width, height and depth. */
export const MODELS = {
  diskSite: [112, 14, 112],
  roundhouseYard: [96, 1, 104],
  engineStall: [STALL_WIDE + 0.6, 15, STALL_DEEP + 1.2],
  turntable: [24, 6, 24],
  locomotive: [5, 7.4, 25],
  railWaterTower: [15, 38, 15],
} as const satisfies Record<string, Size>;

/** Where the noses of the locomotives are: half of each stands before its gate, where it can be seen. */
const NOSE = 15.5;
const X: Span = [-55, 55];
const Z: Span = [-111, -1];
/** More disks than that share a roundhouse. */
const MOST_DISKS = 4;
/** Rounds per second of the fastest turntable. */
const MOST_TURNS = 0.25;

export function placeRoundhouses(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('diskSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  const { buildings, place } = open('Disks', X, Z);
  const disks = bundled(buildings, MOST_DISKS);
  const spots = cells(disks.length, X, Z);
  const [wide, , deep] = MODELS.roundhouseYard;
  const most = Math.min(X[1] - X[0], Z[1] - Z[0]) / deep;
  // `room` keeps a quarter of the way to the neighbor free, which circles don't need.
  const size = Math.min(most, disks.length > 1 ? room(spots, Infinity) / 0.75 / deep : most);
  disks.forEach((building, i) => {
    const [x, z] = spots[i] ?? [0, 0];
    // The yard reaches a little further to the front, for the track that leads in.
    const middle = z - ((deep - wide) / 2) * size;
    const box = around(x, z, wide * size, [0, 14 * size], deep * size);
    place(building, box, {
      // Over the turntable, because the front belongs to the name of the quarter.
      label: {
        x: box.x + box.width / 2,
        y: box.base + box.height,
        z: ground.z + ground.depth + middle * METER,
      },
    });
    put('roundhouseYard', building, [x, 0, z], { size });
    const pace = building.pace ?? 0;
    put('turntable', building, [x, 0.2 * size, middle], {
      size,
      move: { kind: 'turn', pace: pace > 0 ? 0.02 + MOST_TURNS * inSteps(pace) : 0 },
    });
    const full = litOf(building.level ?? 0, STALLS);
    for (let k = 0; k < STALLS; k++) {
      // Clockwise, from the left of the way in.
      const angle = -(k + 1.5) * WEDGE;
      const at = (radius: number): readonly [number, number, number] => [
        x + Math.sin(angle) * radius * size,
        0,
        middle + Math.cos(angle) * radius * size,
      ];
      const turn = angle + Math.PI; // everything looks at the turntable
      put('engineStall', building, at((CIRCLE.gate + CIRCLE.back) / 2), { size, turn });
      if (k < full) {
        put('locomotive', building, at(NOSE + MODELS.locomotive[2] / 2), { size, turn });
      }
    }
  });
  if (disks.length === 1) {
    put('railWaterTower', null, [-46, 0, -12]);
  }
  return plan;
}
