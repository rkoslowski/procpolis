import type { CivicPlan } from './civic-layout';
import { inSteps, litOf, METER, numberOf, PLINTH, planOn, textOf } from './landmark';
import type { PlaceIt, Size, Span } from './landmark';
import type { Building, Quarter, Shade } from './quarter';
import type { Rect } from './treemap';

// The Rotes Rathaus with the World Clock in front of it (ADR 0033, docs/visual-design.md), and on both sides the
// high-rises of the groups that need the most memory. This says where each thing stands and which model it has;
// scene/kit/rotes-rathaus.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  townSite: [176, 14, 164],
  rathaus: [88, 27, 44],
  rathausTower: [15, 84, 15],
  towerClock: [7.4, 7.4, 0.4],
  flatsLow: [10, 5, 10],
  flatsHouse: [10, 10, 10],
  flatsTall: [10, 20, 10],
  flatsTower: [10, 40, 10],
  flatsLight: [10, 2.5, 10],
  worldClock: [26, 17, 26],
  timerPanel: [2.6, 4, 0.5],
  burntHouse: [11, 12, 10],
  ember: [7.6, 7, 0.4],
  smoke: [5, 5, 5],
  userHouse: [8, 9, 8],
  userLight: [6.4, 1.6, 0.4],
  userDoor: [1.5, 2.3, 0.4],
} as const satisfies Record<string, Size>;

/** High-rises, from flat to high, with their number of floors. */
export const FLATS = [
  ['flatsLow', 2],
  ['flatsHouse', 4],
  ['flatsTall', 8],
  ['flatsTower', 16],
] as const;
/** The clock in the tower, by the height of its lower edge. */
export const CLOCK_Y = 47;
/** Where the panels of the World Clock hang, and how many it has at least. */
export const DRUM = { radius: 10.4, y: 5.6, panels: 24 } as const;
/** The windows upstairs in the house of a user, from the left, and their lower edge. */
export const USER_WINDOWS: readonly number[] = [-2.4, 0, 2.4];
export const USER_WINDOWS_Y = 3.4;

interface Field {
  readonly x: Span;
  readonly z: Span;
}
/** The two blocks of high-rises, beside the town hall. */
export const BLOCKS = {
  own: { x: [-86, -46], z: [-161, -57] },
  system: { x: [46, 86], z: [-161, -57] },
} as const satisfies Record<string, Field>;
export const PEOPLE: Field = { x: [-86, -46], z: [-48, -5] };
export const CRASHES: Field = { x: [46, 86], z: [-48, -5] };
const CLOCK: Field = { x: [-15, 15], z: [-70, -40] };
const RATHAUS_Z = -138;
/** The front of the tower, a little before that of the house. */
const TOWER_Z = -120.5;

/** High-rises in a block, and how many stand side by side. */
const MOST_HOUSES = 10;
const COLUMNS = 2;
const HOUSE = 15;
/** The lowest high-rise, and how much higher the highest one is. */
const LOW = 8;
const HIGHER = 54;

/** How high smoke rises, and in how many puffs. */
const SMOKE = 13;
const PUFFS = 7;

const isFailed = (building: Building): boolean => textOf(building, 'state') === 'failed';
/** Groups that have no others inside: those are what runs. */
const leavesOf = (building: Building): Building[] =>
  building.inside === undefined ? [building] : building.inside.flatMap(leavesOf);

/** Those with a problem and those that use the most memory, in the order of their names so that they stay in place. */
function largest(buildings: readonly Building[]): Building[] {
  const memory = (one: Building): number => numberOf(one, 'control groups', 'memory') ?? 0;
  return buildings
    .flatMap(leavesOf)
    .filter((one) => isFailed(one) || memory(one) > 0)
    .sort((a, b) => Number(isFailed(b)) - Number(isFailed(a)) || memory(b) - memory(a))
    .slice(0, MOST_HOUSES)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

export function placeRotesRathaus(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, fill, spread, open } = planOn(quarter, ground, MODELS);
  put('townSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  put('rathaus', null, [0, 0, RATHAUS_Z]);

  // --- high-rises: the height is the memory, and as many floors are lit as it keeps a processor busy ---
  const block = (buildings: readonly Building[], { x: xs, z: zs }: Field, place: PlaceIt): void => {
    const rows = MOST_HOUSES / COLUMNS;
    largest(buildings).forEach((building, i) => {
      const x = xs[0] + (((i % COLUMNS) + 0.5) * (xs[1] - xs[0])) / COLUMNS;
      const z = zs[1] - ((Math.floor(i / COLUMNS) + 0.5) * (zs[1] - zs[0])) / rows;
      const high = LOW + HIGHER * inSteps(building.height);
      const box = around(x, z, HOUSE, [0, high]);
      place(building, box);
      const slimness = high / HOUSE;
      const [model, floors] = FLATS.find((_, k) => slimness < 0.71 * 2 ** k) ?? FLATS[3];
      fill(model, building, box);
      if (typeof building.shade === 'number') {
        const floor = box.height / floors;
        for (let k = 0; k < litOf(building.shade, floors); k++) {
          const lit = { ...box, base: box.base + k * floor, height: floor };
          fill('flatsLight', building, lit, { tint: building.shade, lit: true });
        }
      }
    });
  };
  const own = open('Your apps', BLOCKS.own.x, BLOCKS.own.z);
  block(own.buildings, BLOCKS.own, own.place);
  const system = open('System services', BLOCKS.system.x, BLOCKS.system.z);
  block(system.buildings, BLOCKS.system, system.place);

  // --- the World Clock: who runs next is in front, the others follow around it; the time is in the tower ---
  const times = open('Timetable', CLOCK.x, CLOCK.z);
  const [middleX, middleZ] = [0, (CLOCK.z[0] + CLOCK.z[1]) / 2];
  put('worldClock', null, [middleX, 0, middleZ]);
  const [wide, high, deep] = MODELS.rathausTower;
  const clock = times.buildings.find(({ id }) => id.startsWith('clock/')) ?? null;
  put('rathausTower', clock, [0, 0, TOWER_Z]);
  if (clock !== null) {
    times.place(clock, around(0, TOWER_Z, wide, [0, high], deep));
    put('towerClock', clock, [0, CLOCK_Y, TOWER_Z + deep / 2 + 0.2], {
      tint: clock.shade,
      lit: true,
    });
  }
  const nextOf = (timer: Building): number => numberOf(timer, 'units', 'next') ?? Infinity;
  const timers = times.buildings
    .filter((timer) => timer !== clock)
    .sort((a, b) => (nextOf(a) === nextOf(b) ? 0 : nextOf(a) - nextOf(b)));
  const turn = (2 * Math.PI) / Math.max(DRUM.panels, timers.length);
  const chord = turn * DRUM.radius * 0.92;
  timers.forEach((timer, i) => {
    const x = middleX + Math.sin(i * turn) * DRUM.radius;
    const z = middleZ + Math.cos(i * turn) * DRUM.radius;
    const top = DRUM.y + MODELS.timerPanel[1];
    times.place(timer, around(x, z, chord * 0.7, [DRUM.y, top]));
    const isNext = i === 0 && nextOf(timer) < Infinity;
    const look: { tint?: Shade | 'light'; lit?: true } =
      timer.shade !== 'plain'
        ? { tint: timer.shade, lit: true }
        : isNext
          ? { tint: 'light', lit: true }
          : {};
    put('timerPanel', timer, [x, DRUM.y, z], { wide: chord, turn: i * turn, ...look });
  });

  // --- burnt-out houses ---
  const crashed = open('Crashes', CRASHES.x, CRASHES.z);
  spread(crashed.buildings, CRASHES.x, CRASHES.z, 18, (building, x, z, room) => {
    const size = room * (0.75 + 0.6 * inSteps(building.height));
    const [w, h, d] = MODELS.burntHouse;
    crashed.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('burntHouse', building, [x, 0, z], { size });
    put('ember', building, [x, 1.2 * size, z + (d / 2 - 0.7) * size], {
      size,
      tint: 'alarm',
      lit: true,
    });
    for (let n = 0; n < PUFFS; n++) {
      const aside = Math.sin(n * 2.4) * 0.8 * size;
      put('smoke', building, [x + aside, 0.75 * h * size, z], {
        size,
        move: { kind: 'rise', pace: 0.07, reach: SMOKE * size * METER, start: n / PUFFS },
      });
    }
  });

  // --- a house for each person ---
  const people = open('People', PEOPLE.x, PEOPLE.z);
  spread(people.buildings, PEOPLE.x, PEOPLE.z, 15, (building, x, z, size) => {
    const [w, h, d] = MODELS.userHouse;
    const large = 1.6 * size;
    people.place(building, around(x, z, w * large, [0, h * large], d * large));
    put('userHouse', building, [x, 0, z], { size: large });
    const face = z + (d / 2 - 0.45) * large;
    if ((building.people ?? []).length > 0) {
      const y = USER_WINDOWS_Y * large;
      put('userLight', building, [x, y, face], { size: large, tint: 'light', lit: true });
    }
    // Root without a password: the door stands open.
    if (building.shade === 'weak') {
      put('userDoor', building, [x, 0.3 * large, face], { size: large, tint: 'alarm', lit: true });
    }
  });
  return plan;
}
