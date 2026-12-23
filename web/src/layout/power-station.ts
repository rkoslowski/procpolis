import type { CivicPlan } from './civic-layout';
import {
  bundled,
  IDLE,
  litOf,
  METER,
  numberOf,
  PLINTH,
  planOn,
  type Size,
  type Span,
} from './landmark';
import { clamp, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// The power station (ADR 0033, ADR 0035, docs/visual-design.md): a cooling tower for each core of the processor. In
// front of the plant, from left to right: the substation for the watts, the battery, and a field of solar panels for
// the graphics card. This says where each thing stands and which model it has; scene/kit/power-station.ts builds the
// models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  powerSite: [122, 14, 156],
  coolingTower: [26, 42, 26],
  steam: [12, 12, 12],
  hall: [13, 9, 9],
  hallLight: [2, 5.4, 0.6],
  turbine: [8, 2, 8],
  rotor: [7, 0.7, 7],
  pylon: [9, 24, 4],
  wires: [16, 4, 8],
  substation: [38, 14, 44],
  transformer: [9, 9, 10],
  transformerLight: [5, 1.1, 0.2],
  batteryBox: [4.8, 5.4, 12],
  batteryLight: [3.4, 0.9, 0.2],
  charger: [3, 6, 2.4],
  chargerLight: [1.4, 2.4, 0.2],
  solarPanel: [8, 4.6, 6],
  solarLight: [7.4, 4.6, 6],
} as const satisfies Record<string, Size>;

/** Windows at the front of a hall, and how far apart they are. */
export const HALL = { windows: 4, bay: 3.1 } as const;
/** Containers for a battery: one per 10%. */
export const CELLS = 10;

const PLANT_X: Span = [-59, 59];
const PLANT_Z: Span = [-154, -64];
/** The ground of a core: the tower at the back, its halls before it. */
const CORE = { width: 28, depth: 36, tower: -4.5, hall: 13 } as const;
/** With more cores than this, a tower stands for several. */
const MOST_CORES = 16;
const LINES_Z = -57;
const PYLONS = [-53, -18, 18, 53] as const;
const FRONT_Z: Span = [-48, -4];
const SUBSTATION_X = -40;
const TRANSFORMERS = { x: [-52, -40, -28], z: [-32, -15] } as const;
const BATTERY_X: Span = [-15, 17];
const CHARGER = { x: 20, z: -7, size: 1.4 } as const;
const SOLAR_X: Span = [25, 59];
const PANELS = { columns: 4, rows: 5 } as const;
const MOST_BATTERIES = 2;
const MOST_CARDS = 3;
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

interface Hall {
  readonly building: Building;
  /** In hertz. */
  readonly clock: number;
}

/** What stands before each cooling tower: a hall per thread, or one for the threads of several cores. */
function towersFor(threads: readonly Building[]): Hall[][] {
  const clockOf = (thread: Building): number => numberOf(thread, 'cpu', 'frequency') ?? 0;
  const cores = coresOf(threads);
  if (cores.length <= MOST_CORES) {
    return cores.map((core) => core.map((building) => ({ building, clock: clockOf(building) })));
  }
  const each = Math.ceil(cores.length / MOST_CORES);
  return Array.from({ length: Math.ceil(cores.length / each) }, (_, i) => {
    const members = cores.slice(i * each, (i + 1) * each).flat();
    const clock = members.reduce((sum, one) => sum + clockOf(one), 0) / members.length;
    return bundled(members, 1).map((building) => ({ building, clock }));
  });
}

export function placePowerStation(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('powerSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the plant: a tower per core, and a hall per thread with a turbine on its roof ---
  const threads = open('Processors', PLANT_X, PLANT_Z);
  const towers = towersFor(threads.buildings);
  const [wide, deep] = [PLANT_X[1] - PLANT_X[0], PLANT_Z[1] - PLANT_Z[0]];
  const { columns, scale } = gridFor(towers.length, wide, deep);
  const rows = Math.ceil(towers.length / columns);
  towers.forEach((halls, i) => {
    const x = PLANT_X[0] + (((i % columns) + 0.5) * wide) / columns;
    const z = PLANT_Z[1] - ((Math.floor(i / columns) + 0.5) * deep) / rows;
    const first = halls[0]?.building ?? null;
    const [towerWide, towerHigh] = MODELS.coolingTower;
    const towerZ = z + CORE.tower * scale;
    put('coolingTower', first, [x, 0, towerZ], { size: scale });
    const busy = halls.reduce((sum, { building }) => sum + (building.level ?? 0), 0) / halls.length;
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
        put('steam', first, at, { size, move: { ...move, start: n / PUFFS } });
      }
    }
    const each = (towerWide * scale) / halls.length;
    const [hallWide, , hallDeep] = MODELS.hall;
    const width = Math.min(hallWide * scale, each * 0.97);
    halls.forEach(({ building, clock }, k) => {
      const at = x + (k - (halls.length - 1) / 2) * each;
      const hallZ = z + CORE.hall * scale;
      const stretch = width / hallWide;
      const wheel = scale * Math.min(1, stretch);
      const roof = 7.4 * scale;
      const top = roof + MODELS.turbine[1] * wheel;
      threads.place(building, around(at, hallZ, width, [0, top], hallDeep * scale), {
        // The tower belongs to all threads of its core, so each gets a slice of it.
        also: [around(at, towerZ, each, [0, towerHigh * scale], towerWide * scale)],
      });
      put('hall', building, [at, 0, hallZ], { size: scale, wide: width });
      put('turbine', building, [at, roof, hallZ], { size: wheel });
      put('rotor', building, [at, roof + 0.9 * wheel, hallZ], {
        size: wheel,
        // A processor that has nothing to do sleeps, whatever its clock rate.
        move: { kind: 'turn', pace: (building.level ?? 0) < IDLE ? 0 : clock / ONE_TURN },
      });
      for (let n = 0; n < litOf(building.level ?? 0, HALL.windows); n++) {
        const window = at + (n - (HALL.windows - 1) / 2) * HALL.bay * stretch;
        put('hallLight', building, [window, 0.8 * scale, hallZ + (hallDeep / 2 - 0.35) * scale], {
          size: scale,
          wide: MODELS.hallLight[0] * stretch,
          tint: 'light',
          lit: true,
        });
      }
    });
  });

  // --- the substation: gray transformers and power lines, in the color of the watts ---
  const [yardWide] = MODELS.substation;
  const yardZ = (FRONT_Z[0] + FRONT_Z[1]) / 2;
  const substation = open(
    'Substation',
    [SUBSTATION_X - yardWide / 2, SUBSTATION_X + yardWide / 2],
    FRONT_Z,
  );
  const meters = bundled(substation.buildings, TRANSFORMERS.x.length);
  if (meters.length > 0) {
    put('substation', null, [SUBSTATION_X, 0, yardZ]);
    const heatOf = ({ shade }: Building): number => (typeof shade === 'number' ? shade : -1);
    const [box, high, deepBox] = MODELS.transformer;
    TRANSFORMERS.x.forEach((x, i) => {
      const meter = meters[i] ?? null;
      if (meter !== null) {
        const [back, front] = TRANSFORMERS.z;
        const middle = (back + front) / 2;
        substation.place(meter, around(x, middle, box, [0, high], front - back + deepBox));
      }
      for (const z of TRANSFORMERS.z) {
        put('transformer', meter, [x, 0, z]);
        if (meter !== null && heatOf(meter) >= 0) {
          put('transformerLight', meter, [x, 1.6, z + deepBox / 2 - 0.4], {
            tint: meter.shade,
            lit: true,
          });
        }
      }
    });
    // The lines carry everything, so they show the meter that counts the most: the whole chip.
    const all = meters.reduce((most, meter) => (heatOf(meter) > heatOf(most) ? meter : most));
    PYLONS.forEach((x, i) => {
      const next = PYLONS[i + 1];
      put('pylon', all, [x, 0, LINES_Z]);
      if (next !== undefined) {
        put('wires', all, [(x + next) / 2, 18.6, LINES_Z], {
          wide: next - x,
          ...(heatOf(all) >= 0 ? { tint: all.shade, lit: true } : {}),
        });
      }
    });
  }

  // --- the battery: ten containers, of which as many shine as it is charged, and one post that feeds it ---
  const power = open('Battery', [BATTERY_X[0], CHARGER.x + 2.5], FRONT_Z);
  const batteries = power.buildings
    .filter(({ level }) => level !== null)
    // Those of the computer before those of a mouse.
    .sort((a, b) => Number(b.name.startsWith('BAT')) - Number(a.name.startsWith('BAT')))
    .slice(0, MOST_BATTERIES);
  const lot = (FRONT_Z[1] - FRONT_Z[0]) / Math.max(1, batteries.length);
  const [boxWide, boxHigh, boxDeep] = MODELS.batteryBox;
  const perRow = CELLS / 2;
  const fit = Math.min(
    1,
    (BATTERY_X[1] - BATTERY_X[0]) / perRow / (boxWide * 1.25),
    lot / 2 / (boxDeep * 1.15),
  );
  batteries.forEach((building, i) => {
    const middleX = (BATTERY_X[0] + BATTERY_X[1]) / 2;
    const middleZ = FRONT_Z[1] - (i + 0.5) * lot;
    const [apart, deeper] = [boxWide * 1.25 * fit, boxDeep * 1.15 * fit];
    power.place(
      building,
      around(middleX, middleZ, perRow * apart, [0, boxHigh * fit], 2 * deeper * 0.99),
    );
    const charged = Math.ceil(clamp(building.level ?? 0) * CELLS);
    for (let k = 0; k < CELLS; k++) {
      const x = middleX + ((k % perRow) - (perRow - 1) / 2) * apart;
      const z = middleZ + (k < perRow ? 0.5 : -0.5) * deeper;
      put('batteryBox', building, [x, 0, z], { size: fit });
      if (k < charged) {
        put('batteryLight', building, [x, 3.6 * fit, z + (boxDeep / 2 - 0.05) * fit], {
          size: fit,
          tint: building.shade,
          lit: true,
        });
      }
    }
  });
  const chargers = power.buildings.filter(({ level }) => level === null);
  const charger = chargers.find(({ shade }) => shade === 'good') ?? chargers[0];
  if (charger !== undefined) {
    const [postWide, postHigh, postDeep] = MODELS.charger;
    const { x, z, size } = CHARGER;
    power.place(charger, around(x, z, postWide * size, [0, postHigh * size], postDeep * size));
    put('charger', charger, [x, 0, z], { size });
    if (charger.shade === 'good') {
      put('chargerLight', charger, [x, 2.8 * size, z + (postDeep / 2) * size], {
        size,
        tint: 'good',
        lit: true,
      });
    }
  }

  // --- the solar field: the busier the graphics card, the more panels shine ---
  const field = open('Solar field', SOLAR_X, FRONT_Z);
  // A card without hardware of its own, such as a dock over USB, only shows what another one has drawn.
  const cards = bundled(
    field.buildings.filter(({ facts }) => facts.some(({ key }) => key === 'device')),
    MOST_CARDS,
  );
  const [panelWide, panelHigh] = MODELS.solarPanel;
  const strip = (FRONT_Z[1] - FRONT_Z[0]) / Math.max(1, cards.length);
  const cell = (SOLAR_X[1] - SOLAR_X[0]) / PANELS.columns;
  const panels = Math.min(1, strip / PANELS.rows / 7.6);
  cards.forEach((building, i) => {
    const middleX = (SOLAR_X[0] + SOLAR_X[1]) / 2;
    const middleZ = FRONT_Z[1] - (i + 0.5) * strip;
    field.place(
      building,
      around(middleX, middleZ, SOLAR_X[1] - SOLAR_X[0], [0, panelHigh * panels], strip * 0.98),
    );
    const count = PANELS.columns * PANELS.rows;
    const lit = litOf(building.level ?? 0, count);
    for (let k = 0; k < count; k++) {
      const x = SOLAR_X[0] + ((k % PANELS.columns) + 0.5) * cell;
      const row = Math.floor(k / PANELS.columns);
      const z = middleZ + ((PANELS.rows - 1) / 2 - row) * (strip / PANELS.rows);
      const more = { size: panels, wide: Math.min(panelWide, cell * 0.94) };
      put('solarPanel', building, [x, 0, z], more);
      if (k < lit) {
        put('solarLight', building, [x, 0.06, z], {
          ...more,
          wide: more.wide * 0.93,
          tint: 'light',
          lit: true,
        });
      }
    }
  });
  return plan;
}
