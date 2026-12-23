import type { CivicPlan } from './civic-layout';
import {
  cells,
  IDLE,
  litOf,
  METER,
  numberOf,
  PLINTH,
  planOn,
  room,
  type Size,
  type Span,
} from './landmark';
import { clamp, type Building, type Quarter } from './quarter';
import type { Box, Rect } from './treemap';

// The power station (ADR 0033, docs/visual-design.md): a cooling tower for each core of the processor, and in front
// of the plant a cinema for each graphics card, because it makes the pictures. This says where each thing stands and
// which model it has; scene/kit/power-station.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no
// DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  powerSite: [122, 14, 211],
  coolingTower: [26, 42, 26],
  steam: [12, 12, 12],
  hall: [13, 9, 9],
  hallLight: [2, 5.4, 0.6],
  turbine: [6.8, 6.6, 2.4],
  rotor: [5.6, 5.6, 0.8],
  siding: [13, 0.4, 2.6],
  wagon: [2.8, 2.4, 2.2],
  loadTower: [9, 38, 9],
  loadBar: [1.5, 30, 0.3],
  controlRoom: [52, 10, 14],
  dial: [6.6, 6.6, 0.6],
  needle: [6.6, 6.6, 0.2],
  pylon: [9, 24, 4],
  wires: [16, 4, 8],
  cinema: [44, 19, 38],
  foyerLight: [2.7, 5.6, 0.8],
  openAir: [15, 7.4, 13],
  billboard: [22, 9.6, 1.2],
  posterA: [3, 3.7, 0.2],
  posterB: [3, 3.7, 0.2],
  posterC: [3, 3.7, 0.2],
  shed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Windows at the front of a hall, and how far apart they are. */
export const HALL = { windows: 4, bay: 3.1 } as const;
/** The same for the glass front of the cinema, and how high that begins. */
export const FOYER = { windows: 12, bay: 3, floor: 6 } as const;
/** Places for posters on the wall next to the cinema. */
export const POSTERS = { columns: 6, rows: 2, apart: 3.5 } as const;

const CORES_X: Span = [-59, 59];
const CORES_Z: Span = [-209, -90];
/** The ground of a core: the tower at the back, its halls before it, and in front of them the coal. */
const CORE = { width: 28, depth: 40, tower: -6.5, hall: 12, siding: 18 } as const;
/** On the left, so that the dials behind the square on the right can be seen. */
const CINEMA_X: Span = [-59, 13];
const CINEMA_Z: Span = [-60, -4];
/** The lawns on the right, for screens without a house. */
const LAWNS_X: Span = [18, 47];
const LAWNS_Z: Span = [-54, -17];
const CONTROL_Z = -78;
const CONTROL_ROOM = 32;
const LOAD_TOWER = -5;
const PYLONS: Span = [-54, -18];
const MOST_WAGONS = 4;
/** How high steam rises, and in how many puffs. */
const STEAM = 24;
const PUFFS = 12;
/** The clock rate at which a turbine turns once a second. */
const ONE_TURN = 5e9;
/** The columns that leave the most room for each, and how large it can be. */
function gridFor(count: number, wide: number, deep: number): { columns: number; scale: number } {
  let best = { columns: 1, scale: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const scale = Math.min(
      wide / columns / CORE.width,
      deep / Math.ceil(count / columns) / CORE.depth,
    );
    if (scale > best.scale) {
      best = { columns, scale };
    }
  }
  return { ...best, scale: Math.min(1.2, best.scale) };
}

/** The threads of each core. Cores of different chips can have the same number. */
function coresOf(threads: readonly Building[]): Building[][] {
  const cores = new Map<string, Building[]>();
  for (const thread of threads) {
    const core = numberOf(thread, 'processors', 'core');
    const chip = numberOf(thread, 'processors', 'package') ?? 0;
    const key = core === null ? thread.id : `${String(chip)}/${String(core)}`;
    cores.set(key, [...(cores.get(key) ?? []), thread]);
  }
  return [...cores.values()];
}

export function placePowerStation(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open, placeRest } = planOn(quarter, ground, MODELS);
  const others: { readonly building: Building; readonly place: (b: Building, box: Box) => void }[] =
    [];
  put('powerSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the cinema: a part of its front is lit, and its posters are the memory in use ---
  const cinemas = open('Cinema', CINEMA_X, CINEMA_Z);
  // A card without hardware of its own, such as a dock over USB, only shows what another one has drawn.
  const isCard = ({ facts }: Building): boolean => facts.some(({ key }) => key === 'device');
  const screens = cinemas.buildings.filter((one) => !isCard(one));
  const onLawn = cells(screens.length, LAWNS_X, LAWNS_Z);
  const [screenWide, screenHigh, screenDeep] = MODELS.openAir;
  const screen = room(onLawn, screenWide) / screenWide;
  screens.forEach((building, i) => {
    const [x, z] = onLawn[i] ?? [0, 0];
    const box = around(x, z, screenWide * screen, [0, screenHigh * screen], screenDeep * screen);
    cinemas.place(building, box);
    put('openAir', building, [x, 0, z], { size: screen });
  });
  const cards = cinemas.buildings.filter(isCard);
  const lots = cells(cards.length, CINEMA_X, CINEMA_Z);
  const lotRows = new Set(lots.map(([, z]) => z)).size;
  const lotColumns = new Set(lots.map(([x]) => x)).size;
  const s = Math.min(
    1,
    (CINEMA_X[1] - CINEMA_X[0]) / Math.max(1, lotColumns) / 72,
    (CINEMA_Z[1] - CINEMA_Z[0]) / Math.max(1, lotRows) / 40,
  );
  cards.forEach((building, i) => {
    const [x, z] = lots[i] ?? [0, 0];
    const [wide, high, deep] = MODELS.cinema;
    const house = x - 13 * s;
    const wall: Span = [x + 23 * s, z + 14 * s];
    const [wallWide, wallHigh, wallDeep] = MODELS.billboard;
    cinemas.place(building, around(house, z, wide * s, [0, high * s], deep * s), {
      also: [around(...wall, wallWide * s, [0, wallHigh * s], wallDeep * s)],
    });
    put('cinema', building, [house, 0, z], { size: s });
    for (let k = 0; k < litOf(building.level ?? 0, FOYER.windows); k++) {
      const at = house + (k - (FOYER.windows - 1) / 2) * FOYER.bay * s;
      put('foyerLight', building, [at, FOYER.floor * s, z + (deep / 2 - 1.2) * s], {
        size: s,
        tint: 'light',
        lit: true,
      });
    }
    put('billboard', building, [wall[0], 0, wall[1]], { size: s });
    const memory = numberOf(building, 'gpus', 'memory') ?? 0;
    const used = numberOf(building, 'gpus', 'memory used') ?? 0;
    const { columns, rows, apart } = POSTERS;
    for (let k = 0; k < litOf(memory > 0 ? used / memory : 0, columns * rows); k++) {
      const at = wall[0] + ((k % columns) - (columns - 1) / 2) * apart * s;
      const y = Math.floor(k / columns) === 0 ? 5 : 0.8;
      const model = (['posterA', 'posterB', 'posterC'] as const)[k % 3] ?? 'posterA';
      put(model, building, [at, y * s, wall[1] + 0.65 * s], { size: s });
    }
  });

  // --- the control strip: load, dials for the time spent waiting, and the power lines ---
  const threads = open('Processors', CORES_X, CORES_Z);
  const control = open('Control room', [-59, 59], [CONTROL_Z - 9, CONTROL_Z + 9]);
  const starting = (prefix: string): Building[] =>
    control.buildings.filter(({ id }) => id.startsWith(prefix));
  const [load, dials, meters] = [starting('load/'), starting('pressure/'), starting('energy/')];
  for (const building of load) {
    const [wide, high] = MODELS.loadTower;
    control.place(building, around(LOAD_TOWER, CONTROL_Z, wide, [0, high]));
    put('loadTower', building, [LOAD_TOWER, 0, CONTROL_Z]);
    ['load 1 min', 'load 5 min', 'load 15 min'].forEach((key, i) => {
      const share = (numberOf(building, 'load', key) ?? 0) / Math.max(1, threads.buildings.length);
      if (share >= IDLE) {
        put('loadBar', building, [LOAD_TOWER + (i - 1) * 2.5, 4, CONTROL_Z + wide / 2 - 0.1], {
          high: MODELS.loadBar[1] * clamp(share),
          // More programs want to run than there are processors.
          tint: share > 1 ? 'alarm' : 'light',
          lit: true,
        });
      }
    });
  }
  if (dials.length > 0) {
    put('controlRoom', null, [CONTROL_ROOM, 0, CONTROL_Z]);
  }
  const apart = 50 / Math.max(1, dials.length);
  const dial = Math.min(1, apart / 7.4);
  dials.forEach((building, i) => {
    const x = CONTROL_ROOM + (i - (dials.length - 1) / 2) * Math.min(apart, 11);
    const [size, , thick] = MODELS.dial;
    const z = CONTROL_Z + MODELS.controlRoom[2] / 2;
    control.place(building, around(x, z, size * dial, [1.4, 1.4 + size * dial], thick * 2));
    put('dial', building, [x, 1.4, z], { size: dial });
    // Like the hand of a clock, from the lower left over the top to the lower right.
    const lean = 0.75 * Math.PI * (1 - 2 * clamp(building.level ?? 0));
    put('needle', building, [x, 1.4, z + 0.45], { size: dial, lean });
  });
  const span = (PYLONS[1] - PYLONS[0]) / Math.max(1, meters.length);
  meters.forEach((building, i) => {
    const [wide, high, deep] = MODELS.pylon;
    const size = Math.min(1, span / (wide + 2));
    const x = PYLONS[0] + i * span;
    control.place(building, around(x, CONTROL_Z, wide * size, [0, high * size], deep * size));
    put('pylon', building, [x, 0, CONTROL_Z], { size });
    put('wires', building, [x + span / 2, 18.6 * size, CONTROL_Z], {
      size,
      wide: span,
      ...(typeof building.shade === 'number' ? { tint: building.shade, lit: true } : {}),
    });
    if (i === meters.length - 1) {
      put('pylon', null, [x + span, 0, CONTROL_Z], { size });
    }
  });
  others.push(
    ...control.buildings
      .filter((building) => ![...load, ...dials, ...meters].includes(building))
      .map((building) => ({ building, place: control.place })),
  );

  // --- the plant: a tower per core, a hall per thread, and coal for what waits ---
  const queues = open('Queues', CORES_X, CORES_Z);
  const queueOf = new Map(queues.buildings.map((building) => [building.id, building]));
  const cores = coresOf(threads.buildings);
  const { columns, scale } = gridFor(
    cores.length,
    CORES_X[1] - CORES_X[0],
    CORES_Z[1] - CORES_Z[0],
  );
  const rows = Math.ceil(cores.length / columns);
  cores.forEach((core, i) => {
    const x = CORES_X[0] + (((i % columns) + 0.5) * (CORES_X[1] - CORES_X[0])) / columns;
    const z = CORES_Z[1] - ((Math.floor(i / columns) + 0.5) * (CORES_Z[1] - CORES_Z[0])) / rows;
    const [towerWide, towerHigh] = MODELS.coolingTower;
    const towerZ = z + CORE.tower * scale;
    put('coolingTower', core[0] ?? null, [x, 0, towerZ], { size: scale });
    const busy = core.reduce((sum, { level }) => sum + (level ?? 0), 0) / core.length;
    if (busy >= IDLE) {
      const size = scale * (0.35 + 0.65 * clamp(busy));
      const [puff] = MODELS.steam;
      const move = {
        kind: 'rise',
        pace: 0.05 + 0.1 * clamp(busy),
        reach: STEAM * size * METER,
      } as const;
      for (let n = 0; n < PUFFS; n++) {
        // Not in a straight line, but always the same one.
        const [aside, back] = [Math.sin(n * 2.4) * 3.2, Math.cos(n * 2.4) * 2.6];
        const at = [
          x + aside * size,
          towerHigh * scale - (puff / 3) * size,
          towerZ + back * size,
        ] as const;
        put('steam', core[0] ?? null, at, { size, move: { ...move, start: n / PUFFS } });
      }
    }
    const each = (towerWide * scale) / core.length;
    const [hallWide, , hallDeep] = MODELS.hall;
    const wide = Math.min(hallWide * scale, each * 0.97);
    core.forEach((thread, k) => {
      const at = x + (k - (core.length - 1) / 2) * each;
      const hallZ = z + CORE.hall * scale;
      const stretch = wide / hallWide;
      const wheel = scale * Math.min(1, stretch);
      const [roofY, roofZ] = [7.45 * scale, hallZ + (hallDeep / 2 - 1.5) * scale];
      const top = roofY + MODELS.turbine[1] * wheel;
      threads.place(thread, around(at, hallZ, wide, [0, top], hallDeep * scale), {
        // The tower belongs to all threads of its core, so each gets a slice of it.
        also: [around(at, towerZ, each, [0, towerHigh * scale], towerWide * scale)],
      });
      put('hall', thread, [at, 0, hallZ], { size: scale, wide });
      put('turbine', thread, [at, roofY, roofZ], { size: wheel });
      const clock = numberOf(thread, 'cpu', 'frequency') ?? 0;
      put('rotor', thread, [at, roofY + 0.7 * wheel, roofZ + 0.5 * wheel], {
        size: wheel,
        // A processor that has nothing to do sleeps, whatever its clock rate.
        move: { kind: 'spin', pace: (thread.level ?? 0) < IDLE ? 0 : clock / ONE_TURN },
      });
      for (let n = 0; n < litOf(thread.level ?? 0, HALL.windows); n++) {
        const window = at + (n - (HALL.windows - 1) / 2) * HALL.bay * stretch;
        put('hallLight', thread, [window, 0.8 * scale, hallZ + (hallDeep / 2 - 0.35) * scale], {
          size: scale,
          wide: MODELS.hallLight[0] * stretch,
          tint: 'light',
          lit: true,
        });
      }
      const queue = queueOf.get(thread.id.replace('cpu/', 'run queues/'));
      if (queue === undefined) {
        return;
      }
      queueOf.delete(queue.id);
      const trackZ = z + CORE.siding * scale;
      const [, wagonHigh, wagonDeep] = MODELS.wagon;
      queues.place(queue, around(at, trackZ, wide, [0, wagonHigh * scale], wagonDeep * scale));
      put('siding', queue, [at, 0, trackZ], { size: scale, wide });
      const wagons =
        queue.shade === 'quiet' ? 0 : 1 + Math.round(clamp(queue.height) * (MOST_WAGONS - 1));
      for (let n = 0; n < wagons; n++) {
        const wagon = at + (n - (MOST_WAGONS - 1) / 2) * 3.1 * stretch;
        put('wagon', queue, [wagon, 0.3 * scale, trackZ], {
          size: scale,
          wide: MODELS.wagon[0] * stretch,
        });
      }
    });
  });
  others.push(...[...queueOf.values()].map((building) => ({ building, place: queues.place })));

  placeRest('shed', others, [-59, 59], [-67, -61]);
  return plan;
}
