import type { CivicPlan } from './civic-layout';
import { bundled, METER, numberOf, PLINTH, planOn, type Size, type Span } from './landmark';
import { clamp, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// The TV Tower (ADR 0033, docs/visual-design.md): its sphere shines in the color of the sensor that is closest to
// its limit, so it can be seen from everywhere. At its foot stand the three hottest thermometers and the fans.
// This says where each thing stands and which model it has; scene/kit/tv-tower.ts builds the models. In meters, see
// landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  tvSite: [92, 14, 136],
  tvTower: [80, 368, 80],
  sphereGlow: [34, 16, 34],
  thermometer: [6, 17, 4],
  mercury: [1.1, 11.5, 0.3],
  bulb: [2.4, 2.4, 0.4],
  limit: [3.6, 0.35, 0.3],
  coolingUnit: [15, 4.6, 15],
  fanBlades: [11, 1.2, 11],
  fanRing: [13.4, 0.2, 13.4],
} as const satisfies Record<string, Size>;

/** Where the scale of a thermometer begins. It ends at 100 °C. */
export const SCALE = 3.8;
/** The sphere, and where its bands of windows begin. */
export const SPHERE = { y: 216, radius: 16, glow: 208 } as const;

const TOWER_Z = -94;
const THERMOMETERS_Z = -43;
/** What stands at the foot of the tower. The panel lists all. */
const CLOSEST = 3;
const APART = 22;
const FANS: { readonly x: Span; readonly z: Span } = { x: [-44, 44], z: [-34, -4] };
/** Fans per row, of which there are two. */
const IN_A_ROW = 5;

/** Rounds per second of the fastest fan. Real ones turn a hundred times as fast, too fast to see. */
const MOST_TURNS = 1;

const heatOf = ({ shade }: Building): number => (typeof shade === 'number' ? shade : 0);

export function placeTvTower(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('tvSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the tower: a click on it lists the thermometers ---
  const [foot, high] = MODELS.tvTower;
  const thermometers = open(
    'Thermometers',
    [-40, 40],
    [THERMOMETERS_Z - 4, THERMOMETERS_Z + 4],
    0,
    [
      around(0, TOWER_Z, 18, [0, high]),
      around(0, TOWER_Z, 2 * SPHERE.radius, [SPHERE.y - SPHERE.radius, SPHERE.y + SPHERE.radius]),
      around(0, TOWER_Z, foot - 4, [0, 12]),
    ],
    [0, SPHERE.y + SPHERE.radius + 6, TOWER_Z + SPHERE.radius],
  );
  put('tvTower', null, [0, 0, TOWER_Z]);
  if (thermometers.buildings.length > 0) {
    const tint = Math.max(...thermometers.buildings.map(heatOf));
    put('sphereGlow', null, [0, SPHERE.glow, TOWER_Z], { tint, lit: true });
  }

  // --- the thermometers closest to their limit: height is the temperature, color how close it is ---
  const closest = new Set(
    [...thermometers.buildings].sort((a, b) => heatOf(b) - heatOf(a)).slice(0, CLOSEST),
  );
  // In the order of their names, so that they change places as little as possible.
  const shown = thermometers.buildings.filter((building) => closest.has(building));
  shown.forEach((building, i) => {
    const x = (i - (shown.length - 1) / 2) * APART;
    const [wide, tall, deep] = MODELS.thermometer;
    thermometers.place(building, around(x, THERMOMETERS_Z, wide, [0, tall], deep));
    put('thermometer', building, [x, 0, THERMOMETERS_Z]);
    const face = THERMOMETERS_Z + deep / 2 - 0.35;
    const shines = { tint: building.shade, lit: true } as const;
    put('bulb', building, [x, 1.6, face], shines);
    const column = MODELS.mercury[1];
    put('mercury', building, [x, SCALE, face], {
      ...shines,
      high: Math.max(0.1, column * clamp(building.level ?? 0)),
    });
    const limit = numberOf(building, 'sensors', 'critical') ?? 0;
    // Some drivers send nonsense as the limit.
    if (limit > 0 && limit <= 100) {
      put('limit', building, [x, SCALE + (column * limit) / 100, face]);
    }
  });

  // --- fans like those in a computer, but huge and flat on the ground ---
  const fans = open('Fans', FANS.x, FANS.z);
  const units = bundled(fans.buildings, 2 * IN_A_ROW);
  units.forEach((building, i) => {
    const row = Math.floor(i / IN_A_ROW);
    const here = Math.min(IN_A_ROW, units.length - row * IN_A_ROW);
    const x = ((i % IN_A_ROW) - (here - 1) / 2) * 17.4;
    const z = -12 - row * 15.4;
    const share = clamp(building.level ?? 0);
    const [wide, tall] = MODELS.coolingUnit;
    fans.place(building, around(x, z, wide, [0, tall]));
    put('coolingUnit', building, [x, 0, z]);
    put('fanBlades', building, [x, tall - 1.7, z], {
      move: { kind: 'turn', pace: MOST_TURNS * share },
    });
    put('fanRing', building, [x, tall, z], share > 0 ? { tint: share, lit: true } : {});
  });
  return plan;
}
