import type { CivicPlan } from './civic-layout';
import { inSteps, litOf, METER, numberOf, PLINTH, planOn, textOf } from './landmark';
import type { Size, Span } from './landmark';
import { PLATE, placeBuildings } from './plates';
import type { Building, Quarter, Shade } from './quarter';
import type { Rect } from './treemap';

// The Rotes Rathaus and the squares in front of it (ADR 0033, docs/visual-design.md): who belongs together, and to
// whom. This says where each thing stands and which model it has; scene/kit/rotes-rathaus.ts builds the models. In
// meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  townSite: [194, 14, 211],
  rathaus: [88, 27, 44],
  rathausTower: [15, 84, 15],
  towerClock: [7.4, 7.4, 0.4],
  squareLight: [40, 1, 40],
  squareDark: [40, 1, 40],
  flatsLow: [10, 5, 10],
  flatsHouse: [10, 10, 10],
  flatsTall: [10, 20, 10],
  flatsTower: [10, 40, 10],
  flatsLight: [10, 2.5, 10],
  iceCap: [10, 1.6, 10],
  beacon: [1.6, 2.6, 1.6],
  complaintFlag: [3.4, 6, 0.5],
  worldClock: [26, 17, 26],
  timerPanel: [2.6, 4, 0.5],
  posterColumn: [3.2, 6, 3.2],
  posterBand: [2.9, 3.4, 2.9],
  startsBoard: [62, 21, 4],
  boardBar: [10, 1, 0.3],
  boardLamp: [2.4, 1.6, 1.2],
  burntHouse: [11, 12, 10],
  ember: [7.6, 7, 0.4],
  smoke: [5, 5, 5],
  closedHouse: [8, 7, 8],
  porter: [4.6, 5.4, 4.6],
  userHouse: [8, 9, 8],
  userLight: [6.4, 1.6, 0.4],
  userDoor: [1.5, 2.3, 0.4],
  clubhouse: [12, 9, 9],
  clubFlag: [4, 7, 0.5],
  townHut: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Blocks of flats, from flat to high, with their number of floors. */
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
/** The part of the board that has lines on it. */
export const BOARD = { wide: 58, y: [6, 19.4] as Span } as const;
/** The windows upstairs in the house of a user, from the left, and their lower edge. */
export const USER_WINDOWS: readonly number[] = [-2.4, 0, 2.4];
export const USER_WINDOWS_Y = 3.4;

interface Field {
  readonly x: Span;
  readonly z: Span;
}
const SQUARES: Field = { x: [-60, 62], z: [-157, -58] };
const USERS: Field = { x: [-95, -64], z: [-157, -58] };
const CLUBS: Field = { x: [-95, -49], z: [-208, -161] };
const CRASHES: Field = { x: [66, 95], z: [-100, -58] };
const STOPPED: Field = { x: [66, 95], z: [-157, -104] };
const REST: Field = { x: [49, 95], z: [-208, -161] };
const COLUMNS: Field = { x: [-95, -20], z: [-52, -4] };
const CLOCK: Field = { x: [-15, 15], z: [-43, -13] };
const STARTS: Field = { x: [22, 94], z: [-46, -34] };
const RATHAUS_Z = -185;
/** The front of the tower, a little before that of the house. */
const TOWER_Z = -167.5;

/** The lowest block of flats, and how much higher the highest one is. */
const LOW = 3;
const HIGHER = 33;

/** An error or a warning in the journal: a flag on the roof. */
const flagOf = (building: Building): 'weak' | 'light' | null =>
  (numberOf(building, 'journal', 'errors') ?? 0) > 0
    ? 'weak'
    : (numberOf(building, 'journal', 'warnings') ?? 0) > 0
      ? 'light'
      : null;

/** How high smoke rises, and in how many puffs. */
const SMOKE = 13;
const PUFFS = 7;

export function placeRotesRathaus(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, boxAt, around, put, fill, spread, open, placeRest } = planOn(
    quarter,
    ground,
    MODELS,
  );
  put('townSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  put('rathaus', null, [0, 0, RATHAUS_Z]);

  /** What a roof says: a red light for a failure, a blue one for a change, a flag for what it wrote. */
  const marksOn = (building: Building, x: number, y: number, z: number, size: number): void => {
    const failed = textOf(building, 'state') === 'failed';
    const changes = building.shade === 'info' && textOf(building, 'frozen') !== 'yes';
    if (failed || changes) {
      const tint = failed ? 'alarm' : 'info';
      put('beacon', building, [x - 2.4 * size, y, z], {
        size,
        tint,
        lit: true,
        ...(!failed && { move: { kind: 'blink', pace: 0.8 } }),
      });
    }
    const flag = flagOf(building);
    if (flag !== null) {
      put('complaintFlag', building, [x + 1.8 * size, y, z], { size, tint: flag });
    }
  };

  // --- control groups: squares in squares, with a block of flats for each group that has none inside ---
  const groups = open('Control groups', SQUARES.x, SQUARES.z);
  const field = boxAt(SQUARES.x, [0.2, 1], SQUARES.z);
  placeBuildings(groups.buildings, field, field.base, 1, (group, box) => {
    if (group.inside !== undefined) {
      groups.place(group, box);
      const step = Math.round((box.base - field.base) / PLATE);
      const isMarked = group.shade === 'weak' || group.shade === 'info';
      fill(
        step % 2 === 0 ? 'squareLight' : 'squareDark',
        group,
        box,
        isMarked ? { tint: group.shade } : {},
      );
      return;
    }
    const high = (LOW + HIGHER * inSteps(group.height)) * METER;
    const house = { ...box, height: high };
    groups.place(group, house);
    const slimness = high / box.width;
    const [model, floors] = FLATS.find((_, i) => slimness < 0.71 * 2 ** i) ?? FLATS[3];
    const isFrozen = textOf(group, 'frozen') === 'yes';
    fill(model, group, house, isFrozen ? { tint: 'info' } : {});
    // As many floors are lit as it keeps a processor busy. Marked groups have no load to show.
    if (typeof group.shade === 'number') {
      const floor = high / floors;
      for (let k = 0; k < litOf(group.shade, floors); k++) {
        const box = { ...house, base: house.base + k * floor, height: floor };
        fill('flatsLight', group, box, { tint: group.shade, lit: true });
      }
    }
    const size = box.width / METER / MODELS.flatsLow[0];
    const x = (box.x + box.width / 2 - ground.x - ground.width / 2) / METER;
    const z = (box.z + box.depth / 2 - ground.z - ground.depth) / METER;
    const roof = (house.base + high) / METER - PLINTH;
    if (isFrozen) {
      put('iceCap', group, [x, roof, z], { size });
    }
    marksOn(group, x, roof, z, Math.max(0.6, size));
  });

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

  // --- advertising columns for the journal ---
  const journal = open('Journal', COLUMNS.x, COLUMNS.z);
  spread(journal.buildings, COLUMNS.x, COLUMNS.z, 10, (building, x, z, room) => {
    // The more somebody wrote, the larger the column.
    const size = room * (0.8 + 1.2 * inSteps(building.height));
    const [w, h] = MODELS.posterColumn;
    journal.place(building, around(x, z, w * size, [0, h * size]));
    put('posterColumn', building, [x, 0, z], { size });
    const tint = building.shade === 'weak' ? 'weak' : 'light';
    put('posterBand', building, [x, 1.1 * size, z], { size, tint });
  });

  // --- the board with everything that was started in the last minute ---
  const starts = open('Registry', STARTS.x, STARTS.z);
  const boardX = (STARTS.x[0] + STARTS.x[1]) / 2;
  const boardZ = (STARTS.z[0] + STARTS.z[1]) / 2;
  const office = starts.buildings.find(({ id }) => id === 'lives/') ?? null;
  const [, boardHigh, boardDeep] = MODELS.startsBoard;
  put('startsBoard', null, [boardX, 0, boardZ]);
  const face = boardZ + boardDeep / 2;
  if (office !== null) {
    const [w, h] = MODELS.boardLamp;
    starts.place(office, around(boardX, face, w, [boardHigh - h, boardHigh], 1.2));
    put('boardLamp', office, [boardX, boardHigh - h, face], {
      tint: office.shade,
      ...(office.shade === 'info' && { lit: true }),
    });
  }
  const lines = starts.buildings.filter((line) => line !== office);
  const columns = lines.length > 60 ? 6 : 4;
  const rows = Math.max(12, Math.ceil(lines.length / columns));
  const cell = BOARD.wide / columns;
  const line = (BOARD.y[1] - BOARD.y[0]) / rows;
  lines.forEach((program, i) => {
    const left = boardX - BOARD.wide / 2 + Math.floor(i / rows) * cell + 0.5;
    const top = BOARD.y[1] - (i % rows) * line;
    const most = cell - 1;
    starts.place(
      program,
      boxAt([left, left + most], [top - line * 0.9, top], [face - 0.3, face + 0.3]),
    );
    const long = Math.max(0.3, most * inSteps(program.height));
    put('boardBar', program, [left + long / 2, top - line * 0.8, face + 0.15], {
      wide: long,
      high: line * 0.62,
      tint: program.shade,
      lit: true,
    });
  });

  // --- burnt-out houses, and houses of units that nobody works in ---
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
  const stopped = open('Units without processes', STOPPED.x, STOPPED.z);
  spread(stopped.buildings, STOPPED.x, STOPPED.z, 11, (building, x, z, size) => {
    // A socket waits for the first one to connect; the others have done their work, or failed.
    const model = building.id.endsWith('.socket') ? 'porter' : 'closedHouse';
    const [w, h, d] = MODELS[model];
    stopped.place(building, around(x, z, w * size, [0, h * size], d * size));
    put(model, building, [x, 0, z], { size });
    marksOn(building, x, (model === 'porter' ? 4.4 : 5.6) * size, z, size);
  });

  // --- users, and what they are members of ---
  const users = open('Users', USERS.x, USERS.z);
  spread(users.buildings, USERS.x, USERS.z, 11, (building, x, z, room) => {
    const size = room * (0.6 + 0.6 * building.height);
    const [w, h, d] = MODELS.userHouse;
    users.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('userHouse', building, [x, 0, z], { size });
    const front = z + (d / 2 - 0.45) * size;
    if ((building.people ?? []).length > 0) {
      const y = USER_WINDOWS_Y * size;
      put('userLight', building, [x, y, front], { size, tint: 'light', lit: true });
    }
    // Root without a password: the door stands open.
    if (building.shade === 'weak') {
      put('userDoor', building, [x, 0.3 * size, front], { size, tint: 'alarm', lit: true });
    }
  });
  const clubs = open('Groups of users', CLUBS.x, CLUBS.z);
  spread(clubs.buildings, CLUBS.x, CLUBS.z, 15, (building, x, z, room) => {
    const size = room * (0.6 + 0.5 * building.height);
    const [w, h, d] = MODELS.clubhouse;
    clubs.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('clubhouse', building, [x, 0, z], { size });
    put('clubFlag', building, [x, 5.5 * size, z], { size, tint: building.shade });
  });
  placeRest('townHut', [], REST.x, REST.z);
  return plan;
}
