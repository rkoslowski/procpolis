import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import type { CivicPlan } from './civic-layout';
import { cells, METER, numberOf, PLINTH, planOn, room, type Size, type Span } from './landmark';
import { clamp, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// The TV Tower (ADR 0033, docs/visual-design.md): its sphere shines in the color of the sensor that is closest to
// its limit, so it can be seen from everywhere. At its foot stand the thermometers, fans, meters and batteries.
// This says where each thing stands and which model it has; scene/kit/tv-tower.ts builds the models. In meters, see
// landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  tvSite: [100, 14, 166],
  // About 60% of the real one, or it would leave the picture as soon as somebody comes close.
  tvTower: [58, 221, 58],
  sphereGlow: [26, 12, 26],
  thermometer: [6, 17, 4],
  mercury: [1.1, 11.5, 0.3],
  bulb: [2.4, 2.4, 0.4],
  limit: [3.6, 0.35, 0.3],
  fan: [10, 11, 5],
  fanBlades: [9, 9, 1.4],
  breeze: [10, 10, 0.5],
  cabinet: [5, 6, 3],
  cabinetBar: [1.2, 3.4, 0.2],
  battery: [12, 16, 12],
  batteryCell: [10, 1, 10],
  charger: [3, 6, 2.4],
  chargerLight: [1.4, 2.4, 0.2],
  cable: [1, 0.8, 10],
  tvShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Where the scale of a thermometer begins. It ends at 100 °C. */
export const SCALE = 3.8;
/** Slices of a battery. */
export const CELLS = 10;
/** Where the bands of windows of the sphere begin. */
export const SPHERE = { y: 131, radius: 12, glow: 125 } as const;

const X: Span = [-47, 47];
const TOWER_Z = -132;
const THERMOMETERS_Z: Span = [-97, -53];
const METERS_Z: Span = [-50, -29];
const POWER_Z: Span = [-25, -3];
const BATTERIES_X: Span = [-47, -9];
const CHARGERS_X: Span = [-5, 47];
/** The line that all chargers feed. */
const LINE_Z = -21.5;

/** Rounds per second of the fastest fan. Real ones turn sixty times as fast, too fast to see. */
const MOST_TURNS = 1.5;
const isFan = ({ facts }: Building): boolean => facts.some(({ unit }) => unit === FactUnit.Rpm);

export function placeTvTower(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open, placeRest } = planOn(quarter, ground, MODELS);
  put('tvSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the tower: a click on it lists the thermometers ---
  const [foot, high] = MODELS.tvTower;
  const thermometers = open('Thermometers', X, THERMOMETERS_Z, 0, [
    around(0, TOWER_Z, 14, [0, high]),
    around(0, TOWER_Z, 2 * SPHERE.radius, [SPHERE.y - SPHERE.radius, SPHERE.y + SPHERE.radius]),
    around(0, TOWER_Z, foot - 2, [0, 9]),
  ]);
  put('tvTower', null, [0, 0, TOWER_Z]);
  const shades = thermometers.buildings.flatMap(({ shade }) =>
    typeof shade === 'number' ? [shade] : [],
  );
  if (shades.length > 0) {
    put('sphereGlow', null, [0, SPHERE.glow, TOWER_Z], { tint: Math.max(...shades), lit: true });
  }

  // --- a thermometer for each sensor: height is the temperature, color how close it is to its limit ---
  const spots = cells(thermometers.buildings.length, X, THERMOMETERS_Z);
  const size = room(spots, MODELS.thermometer[0] * 1.2) / MODELS.thermometer[0];
  thermometers.buildings.forEach((building, i) => {
    const [x, z] = spots[i] ?? [0, 0];
    const [wide, tall, deep] = MODELS.thermometer;
    thermometers.place(building, around(x, z, wide * size, [0, tall * size], deep * size));
    put('thermometer', building, [x, 0, z], { size });
    const face = z + (deep / 2 - 0.35) * size;
    const shines = { size, tint: building.shade, lit: true } as const;
    put('bulb', building, [x, 1.6 * size, face], shines);
    const column = MODELS.mercury[1] * size;
    put('mercury', building, [x, SCALE * size, face], {
      ...shines,
      high: Math.max(0.1, column * clamp(building.level ?? 0)),
    });
    const limit = numberOf(building, 'sensors', 'critical') ?? 0;
    // Some drivers send nonsense as the limit.
    if (limit > 0 && limit <= 100) {
      put('limit', building, [x, SCALE * size + (column * limit) / 100, face], { size });
    }
  });

  // --- fans, and cabinets for electricity ---
  const meters = open('Meters', X, METERS_Z);
  const lots = cells(meters.buildings.length, X, METERS_Z);
  const fit = room(lots, MODELS.fan[0]) / MODELS.fan[0];
  meters.buildings.forEach((building, i) => {
    const [x, z] = lots[i] ?? [0, 0];
    const share = clamp(building.level ?? 0);
    const model = isFan(building) ? 'fan' : 'cabinet';
    const [wide, tall, deep] = MODELS[model];
    meters.place(building, around(x, z, wide * fit, [0, tall * fit], deep * fit));
    put(model, building, [x, 0, z], { size: fit });
    if (model === 'fan') {
      put('fanBlades', building, [x, 1.3 * fit, z + 0.4 * fit], {
        size: fit,
        move: { kind: 'spin', pace: MOST_TURNS * share },
      });
    }
    if (share === 0) {
      return;
    }
    const face = z + (deep / 2) * fit;
    if (model === 'fan') {
      put('breeze', building, [x, 0.8 * fit, face], { size: fit, tint: share, lit: true });
    } else {
      put('cabinetBar', building, [x, 1.6 * fit, face - 0.2 * fit], {
        size: fit,
        high: MODELS.cabinetBar[1] * fit * share,
        tint: 'light',
        lit: true,
      });
    }
  });

  // --- batteries, and the chargers that feed them ---
  const power = open('Power', X, POWER_Z);
  const batteries = power.buildings.filter(({ level }) => level !== null);
  const stands = cells(batteries.length, BATTERIES_X, POWER_Z);
  const scale = room(stands, MODELS.battery[0]) / MODELS.battery[0];
  batteries.forEach((building, i) => {
    const [x, z] = stands[i] ?? [0, 0];
    const [wide, tall] = MODELS.battery;
    power.place(building, around(x, z, wide * scale, [0, tall * scale]));
    put('battery', building, [x, 0, z], { size: scale });
    const charged = Math.ceil(clamp(building.level ?? 0) * CELLS);
    for (let k = 0; k < charged; k++) {
      put('batteryCell', building, [x, (1.6 + k * 1.2) * scale, z], {
        size: scale,
        tint: building.shade,
        lit: true,
      });
    }
  });
  const chargers = power.buildings.filter(({ level }) => level === null);
  const apart = (CHARGERS_X[1] - CHARGERS_X[0]) / Math.max(1, chargers.length);
  const post = Math.min(1.4, (apart * 0.8) / MODELS.charger[0]);
  chargers.forEach((building, i) => {
    const x = CHARGERS_X[0] + (i + 0.5) * apart;
    const [wide, tall, deep] = MODELS.charger;
    const z = LINE_Z + MODELS.cable[2] + (deep / 2) * post;
    power.place(building, around(x, z, wide * post, [0, tall * post], deep * post));
    put('charger', building, [x, 0, z], { size: post });
    if (building.shade === 'good') {
      put('chargerLight', building, [x, 2.8 * post, z + (deep / 2) * post], {
        size: post,
        tint: 'good',
        lit: true,
      });
      put('cable', building, [x, 0, LINE_Z + MODELS.cable[2] / 2], { tint: 'good', lit: true });
    }
  });

  placeRest('tvShed', [], [32, 48], [-160, -104]);
  return plan;
}
