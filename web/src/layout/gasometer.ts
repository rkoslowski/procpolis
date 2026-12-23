import type { CivicPlan, LandmarkModel } from './civic-layout';
import {
  cells,
  inSteps,
  litOf,
  PLINTH,
  METER,
  planOn,
  room,
  type Size,
  type Span,
} from './landmark';
import type { Building, Quarter } from './quarter';
import type { Box, Rect } from './treemap';

// The Schöneberg Gasometer (ADR 0033, docs/visual-design.md): all memory is one gas holder. Its tank is a telescope of
// rings, one for each use of memory, that rise in the frame. This says where each thing stands and which model it
// has; scene/kit/gasometer.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  gasSite: [122, 14, 166],
  gasFrame: [67, 80, 67],
  liftKernel: [58, 10, 58],
  liftDrivers: [58, 10, 58],
  liftPrograms: [58, 10, 58],
  liftShared: [58, 10, 58],
  liftGlass: [58, 10, 58],
  liftRim: [59, 0.7, 59],
  liftRoof: [58, 4, 58],
  scale: [8, 80, 5],
  scaleBar: [2.4, 68, 0.3],
  ball: [18, 21, 18],
  ballGauge: [3.4, 15, 1.2],
  ballBar: [1.5, 13, 0.3],
  holder: [26, 19, 26],
  holderBell: [20, 12, 20],
  yard: [32, 16, 22],
  block: [8.6, 4.2, 8.6],
  pumpHouse: [9.4, 8, 11],
  pipe: [4, 5, 24],
  flow: [4, 4, 22],
  flare: [6, 46, 6],
  flame: [6, 11, 6],
  gasShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** The rings of the tank, from the ground up. What the kernel can give away at once is on top, and of glass. */
const LIFTS: readonly (readonly [id: string, model: LandmarkModel & keyof typeof MODELS])[] = [
  ['memory/Kernel', 'liftKernel'],
  ['memory/Drivers', 'liftDrivers'],
  ['memory/Programs', 'liftPrograms'],
  ['memory/Shared memory', 'liftShared'],
  ['memory/Files kept ready', 'liftGlass'],
];
/** Where the rings begin and where they would end if all memory was in use. */
export const TANK: Span = [5, 73];
/** Places for blocks in the yard. */
export const YARD = { columns: 3, rows: 2, layers: 3, apart: 9.6, high: 4.6 } as const;

const TANK_Z = -109;
const SCALE = { x: 44, z: -88 } as const;
const PUMPS_X: Span = [-59, 59];
const PUMPS_Z = -60;
const SWAP_X: Span = [-58, -4];
const YARD_X = 32;
const FRONT_Z: Span = [-44, -4];
/** In front, where the tank doesn't hide it. */
const FLARE = { x: 55, z: -30 } as const;
/** Pumps that take something out of memory. The others bring something in. */
const OUTWARD: ReadonlySet<string> = new Set([
  'paging/pgpgout',
  'paging/pswpout',
  'paging/pgsteal_kswapd',
  'paging/pgsteal_direct',
]);
const KILLED = 'paging/oom_kill';

export function placeGasometer(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, middle, front, around, put, open, placeRest } = planOn(quarter, ground, MODELS);
  const others: { readonly building: Building; readonly place: (b: Building, box: Box) => void }[] =
    [];
  put('gasSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the tank: a ring for each use, as high as its share of all memory ---
  const memory = open('Memory', [-34, 34], [TANK_Z - 34, TANK_Z + 34]);
  const left = new Map(memory.buildings.map((building) => [building.id, building]));
  const takeOut = (id: string): Building | undefined => {
    const building = left.get(id);
    left.delete(id);
    return building;
  };
  const all = takeOut('memory/all');
  if (memory.buildings.length > 0) {
    put('gasFrame', all ?? null, [0, 0, TANK_Z]);
  }
  if (all !== undefined) {
    const [wide, high, deep] = MODELS.scale;
    memory.place(all, around(SCALE.x, SCALE.z, wide, [0, high], deep), {
      also: [around(0, TANK_Z, MODELS.gasFrame[0], [TANK[1], MODELS.gasFrame[1]])],
    });
    put('scale', all, [SCALE.x, 0, SCALE.z]);
    const used = inSteps(all.level ?? 0);
    if (used > 0) {
      put('scaleBar', all, [SCALE.x, TANK[0], SCALE.z + deep / 2 - 0.1], {
        high: MODELS.scaleBar[1] * used,
        tint: all.shade,
        lit: true,
      });
    }
  }
  const lifts = LIFTS.flatMap(([id, model]) => {
    const building = takeOut(id);
    return building === undefined ? [] : [{ building, model }];
  });
  // Together they can't be more than everything, but they are read one after the other.
  const sum = Math.max(
    1,
    lifts.reduce((total, { building }) => total + (building.level ?? 0), 0),
  );
  let y = TANK[0];
  lifts.forEach(({ building, model }, i) => {
    const high = Math.max(0.3, (TANK[1] - TANK[0]) * inSteps((building.level ?? 0) / sum));
    const wide = MODELS.liftKernel[0] - i * 1.6;
    const size = wide / MODELS.liftKernel[0];
    if (model === 'liftGlass') {
      put('liftRoof', null, [0, y, TANK_Z], { size });
    }
    memory.place(building, around(0, TANK_Z, wide, [y, y + high]), {
      // On the front, or the names of all rings would be in the middle of the tank.
      label: {
        x: middle,
        y: (PLINTH + y + high / 2) * METER,
        z: front + (TANK_Z + wide / 2 + 3) * METER,
      },
    });
    put(model, building, [0, y, TANK_Z], { size, high });
    y += high;
    put('liftRim', building, [0, y - MODELS.liftRim[1], TANK_Z], {
      size: wide / (MODELS.liftRim[0] - 1),
      high: Math.min(high, MODELS.liftRim[1]),
    });
  });
  const empty = takeOut('memory/Empty');
  if (empty !== undefined) {
    const low = Math.min(y, TANK[1] - 0.3);
    memory.place(empty, around(0, TANK_Z, MODELS.liftKernel[0], [low, TANK[1]]), {
      label: { x: middle, y: (PLINTH + (low + TANK[1]) / 2) * METER, z: front + TANK_Z * METER },
    });
  }

  // --- the yard: memory in large blocks ---
  const huge = takeOut('memory/Huge pages');
  if (huge !== undefined) {
    const z = (FRONT_Z[0] + FRONT_Z[1]) / 2;
    const [wide, high, deep] = MODELS.yard;
    memory.place(huge, around(YARD_X, z, wide, [0, high], deep));
    put('yard', huge, [YARD_X, 0, z]);
    const { columns, rows, layers, apart, high: layer } = YARD;
    for (let k = 0; k < litOf(huge.level ?? 0, columns * rows * layers); k++) {
      const column = k % columns;
      const row = Math.floor(k / columns) % rows;
      put('block', huge, [
        YARD_X + (column - (columns - 1) / 2) * apart,
        0.5 + Math.floor(k / columns / rows) * layer,
        z + (row - (rows - 1) / 2) * apart,
      ]);
    }
  }
  others.push(...[...left.values()].map((building) => ({ building, place: memory.place })));

  // --- swap: compressed in a ball, as gas under pressure is, or in a small gas holder for a disk ---
  const swap = open('Swap', SWAP_X, FRONT_Z);
  const lots = cells(swap.buildings.length, SWAP_X, FRONT_Z);
  const size = room(lots, MODELS.holder[0]) / MODELS.holder[0];
  swap.buildings.forEach((building, i) => {
    const [x, z] = lots[i] ?? [0, 0];
    const share = inSteps(building.level ?? 0);
    if (building.id.includes('zram')) {
      const [wide, high, deep] = MODELS.ball;
      swap.place(building, around(x, z, (wide + 4) * size, [0, high * size], deep * size));
      put('ball', building, [x, 0, z], { size });
      const at = z + (deep / 2 + 0.6) * size;
      put('ballGauge', building, [x, 0, at], { size });
      if (share > 0) {
        put('ballBar', building, [x, 1 * size, at + (MODELS.ballGauge[2] / 2) * size], {
          size,
          high: MODELS.ballBar[1] * share * size,
          tint: building.shade,
          lit: true,
        });
      }
      return;
    }
    const [wide, high] = MODELS.holder;
    swap.place(building, around(x, z, wide * size, [0, high * size]));
    put('holder', building, [x, 0, z], { size });
    put('holderBell', building, [x, 2.4 * size, z], {
      size,
      high: (0.8 + (MODELS.holderBell[1] - 0.8) * share) * size,
    });
  });

  // --- the pumps: arrows in a pipe show which way, their color how much ---
  const paging = open('Pumps', PUMPS_X, [PUMPS_Z - 12.5, PUMPS_Z + 12.5]);
  const pumps = paging.buildings.filter(({ id }) => id !== KILLED);
  const apart = (PUMPS_X[1] - PUMPS_X[0]) / Math.max(1, pumps.length);
  const pump = Math.min(1, apart / 14);
  pumps.forEach((building, i) => {
    const x = PUMPS_X[0] + (i + 0.5) * apart;
    const [, high] = MODELS.pumpHouse;
    paging.place(building, around(x, PUMPS_Z, 13.4 * pump, [0, high * pump], MODELS.pipe[2]));
    put('pumpHouse', building, [x - 2 * pump, 0, PUMPS_Z + 5], { size: pump });
    const pipe = x + 4.7 * pump;
    put('pipe', building, [pipe, 0, PUMPS_Z], { wide: MODELS.pipe[0] * pump });
    if (building.shade !== 'quiet') {
      put('flow', building, [pipe, 0.9, PUMPS_Z], {
        wide: MODELS.flow[0] * pump,
        tint: building.shade,
        lit: true,
        // The arrows are 7 m apart, so after a round each is where the next one was.
        move: {
          kind: 'flow',
          pace: 0.2 + 1.2 * (typeof building.shade === 'number' ? building.shade : 0),
          reach: 7 * METER,
        },
        ...(OUTWARD.has(building.id) && { turn: Math.PI }),
      });
    }
  });
  // When nothing else helps, a gasworks burns gas off, and the kernel ends a program.
  for (const building of paging.buildings.filter(({ id }) => id === KILLED)) {
    const [wide, high] = MODELS.flare;
    paging.place(building, around(FLARE.x, FLARE.z, wide, [0, high]));
    put('flare', building, [FLARE.x, 0, FLARE.z]);
    if (building.shade !== 'quiet') {
      put('flame', building, [FLARE.x, high - 0.5, FLARE.z], { tint: 'alarm', lit: true });
    }
  }

  placeRest('gasShed', others, [-59, 59], [-163, -146]);
  return plan;
}
