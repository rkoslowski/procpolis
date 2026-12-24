import type { CivicPlan } from './civic-layout';
import { bundled, litOf, METER, numberFor, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The Brandenburg Gate and the Oberbaumbrücke (ADR 0033, ADR 0035, docs/visual-design.md): the ways out of the city, and
// the vans of the programs that use them. The firewall is a painted wall like the East Side Gallery in front of them,
// and the programs of this computer meet in a market hall behind them. This says where each thing stands and which model it
// has; scene/kit/brandenburg-gate.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no
// Three.js.

/** Paintings on the wall. */
export const MURALS = [
  'muralSun',
  'muralStripes',
  'muralDots',
  'muralSkyline',
  'muralWaves',
] as const;
const PANEL: Size = [6.5, 5.4, 1.6];

/** The models, with their width, height and depth. */
export const MODELS = {
  gateSite: [134, 14, 112],
  brandenburg: [62, 25, 13],
  quadriga: [11, 9, 8],
  passageLight: [7, 13, 13],
  bridge: [27, 33, 13],
  viaduct: [57, 10, 6],
  bridgeLight: [2.6, 4.2, 13],
  bridgeFlag: [3.4, 6, 0.5],
  van: [4, 4.4, 8.4],
  marketHall: [40, 20, 34],
  ...(Object.fromEntries(MURALS.map((mural) => [mural, PANEL])) as Record<
    (typeof MURALS)[number],
    Size
  >),
  wallGap: PANEL,
  gapLight: PANEL,
} as const satisfies Record<string, Size>;

const GATE = { x: -29, z: -44 } as const;
/** The middle of each of the five passages, the widest one first, and its width. */
export const PASSAGES: readonly (readonly [x: number, wide: number])[] = [
  [0, 7],
  [-10.6, 5.6],
  [10.6, 5.6],
  [-20.4, 5.6],
  [20.4, 5.6],
];
/** Arches in the upper storey of a bridge, from the middle outward. */
export const ARCHES: readonly number[] = [0, -3.4, 3.4, -6.8, 6.8];
export const ARCHES_Y = 12;
export const RIVER: { readonly x: Span; readonly z: Span } = { x: [8, 65], z: [-60, -26] };
/** Bridges that stand next to each other. */
const IN_A_ROW = 3;

/** The wall in front, in segments. */
const WALL = { z: -7, segments: 20 } as const;
/** So many that there is always a painting between two of them. */
const MOST_GAPS = 9;

const HALL = { x: 44, z: -88 } as const;

type Point = readonly [x: number, z: number];
/** The way of the vans: out through the middle of the gate, and back through the passage to its left. */
export const ROAD = {
  out: GATE.x,
  back: GATE.x - 10.6,
  front: -21,
  /** Streets behind the gate, the first one for those that leave, the second for those that return. */
  behind: [-56, -61],
  west: -64,
  east: 18,
} as const;
/** Two rows of parking spaces. The vans leave them to the front and come back from behind. */
export const PARKING = {
  x: [-60, 14] as Span,
  rows: [-72, -94],
  exits: [-56, -80],
  entries: [-84, -106],
};
const SPACES = 14;
/** Points of a way are so far apart. */
const PACE = 2.5;

/** The round trip of a van from its parking space, and back into it from behind. */
function tripFrom(x: number, row: number): Point[] {
  const { out, back, front, behind, west, east } = ROAD;
  const [z, exit, entry] = [PARKING.rows, PARKING.exits, PARKING.entries].map((of) => of[row] ?? 0);
  const start: Point = [x, z ?? 0];
  const leave: Point[] =
    row === 0
      ? [[x, behind[0]]]
      : [
          [x, exit ?? 0],
          [east, exit ?? 0],
          [east, behind[0]],
        ];
  return evenly(
    rounded([
      start,
      ...leave,
      [out, behind[0]],
      [out, front],
      [back, front],
      [back, behind[1]],
      [west, behind[1]],
      [west, entry ?? 0],
      [x, entry ?? 0],
      start,
    ]),
  ).map(([atX, atZ]) => [(atX - start[0]) * METER, (atZ - start[1]) * METER]);
}

const between = ([ax, az]: Point, [bx, bz]: Point, share: number): Point => [
  ax + (bx - ax) * share,
  az + (bz - az) * share,
];
const apart = ([ax, az]: Point, [bx, bz]: Point): number => Math.hypot(bx - ax, bz - az);

/** The same way with round corners. */
function rounded(way: readonly Point[]): Point[] {
  const RADIUS = 5;
  return way.flatMap((corner, i): Point[] => {
    const [before, after] = [way[i - 1], way[i + 1]];
    if (before === undefined || after === undefined) {
      return [corner];
    }
    const near = (other: Point): Point => {
      const far = apart(corner, other);
      return far === 0 ? corner : between(corner, other, Math.min(RADIUS, far / 2) / far);
    };
    const [from, to] = [near(before), near(after)];
    return [0, 0.25, 0.5, 0.75, 1].map((share) =>
      between(between(from, corner, share), between(corner, to, share), share),
    );
  });
}

/** Points at equal distances along a way that ends where it begins, so that nothing speeds up on it. */
function evenly(way: readonly Point[]): Point[] {
  const length = way.reduce((sum, point, i) => sum + apart(way[i - 1] ?? point, point), 0);
  const count = Math.max(1, Math.round(length / PACE));
  const points: Point[] = [];
  let walked = 0;
  way.forEach((point, i) => {
    const before = way[i - 1] ?? point;
    const far = apart(before, point);
    while (points.length < count && (points.length * length) / count <= walked + far) {
      const share = far === 0 ? 0 : ((points.length * length) / count - walked) / far;
      points.push(between(before, point, share));
    }
    walked += far;
  });
  return points;
}

/**
 * A parking space for each: the same one whenever it can be, whoever else comes or goes. Taken ones are skipped, so only
 * few ever have to move.
 */
function parked(vans: readonly Building[], spaces: number): Map<Building, number> {
  const taken = new Set<number>();
  const result = new Map<Building, number>();
  for (const van of [...vans].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    let space = numberFor(van.id) % spaces;
    while (taken.has(space)) {
      space = (space + 1) % spaces;
    }
    taken.add(space);
    result.set(van, space);
  }
  return result;
}

const isMain = ({ summary }: Building): boolean => summary.startsWith('main gate');

export function placeBrandenburgGate(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, boxAt, put, open } = planOn(quarter, ground, MODELS);
  put('gateSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the gates ---
  const gates = open('Interfaces', [-62, 65], RIVER.z);
  const main = gates.buildings.find(isMain) ?? null;
  // The more traffic, the more passages are lit, and the hotter their color.
  const trafficOf = ({ height }: Building): number => Math.max(0, (height - 0.08) / 0.92);
  const [wide, high, deep] = MODELS.brandenburg;
  put('brandenburg', main, [GATE.x, 0, GATE.z]);
  put('quadriga', main, [GATE.x, high, GATE.z], main?.shade === 'weak' ? { tint: 'weak' } : {});
  if (main !== null) {
    gates.place(main, around(GATE.x, GATE.z, wide, [0, high], deep), {
      also: [around(GATE.x, GATE.z, 11, [high, high + MODELS.quadriga[1]], 8)],
    });
    const traffic = trafficOf(main);
    for (const [x, passage] of PASSAGES.slice(0, litOf(traffic, PASSAGES.length))) {
      put('passageLight', main, [GATE.x + x, 0, GATE.z], {
        wide: passage,
        tint: traffic,
        lit: true,
      });
    }
  }
  const [span, tall, thick] = MODELS.bridge;
  // Side by side they are one long bridge.
  const others = gates.buildings.filter((gate) => gate !== main);
  const rows = Math.ceil(others.length / IN_A_ROW);
  const step = (RIVER.z[1] - RIVER.z[0]) / Math.max(1, rows);
  for (let row = 0; row < rows; row++) {
    const inRow = others.slice(row * IN_A_ROW, (row + 1) * IN_A_ROW);
    const size = Math.min(
      1,
      (RIVER.x[1] - RIVER.x[0]) / (inRow.length * span),
      (step * 0.9) / thick,
    );
    const z = RIVER.z[1] - (row + 0.5) * step;
    const low = -1.4 * size;
    const middle = (RIVER.x[0] + RIVER.x[1]) / 2;
    put('viaduct', null, [middle, low, z], { size, wide: RIVER.x[1] - RIVER.x[0] });
    inRow.forEach((gate, i) => {
      const x = middle + (i - (inRow.length - 1) / 2) * span * size;
      gates.place(gate, around(x, z, span * size, [low, low + tall * size], thick * size));
      put('bridge', gate, [x, low, z], { size });
      put('bridgeFlag', gate, [x, low + 18 * size, z], { size, tint: gate.shade });
      const traffic = trafficOf(gate);
      for (const arch of ARCHES.slice(0, litOf(traffic, ARCHES.length))) {
        put('bridgeLight', gate, [x + arch * size, low + ARCHES_Y * size, z], {
          size,
          tint: traffic,
          lit: true,
        });
      }
    });
  }

  // --- the wall: closed where nobody comes in, with a gap for each program that others can reach ---
  const [panel, top, thickness] = PANEL;
  const { z, segments } = WALL;
  const xOf = (segment: number): number => (segment + 0.5 - segments / 2) * panel;
  const firewall = quarter.sections.find(({ name }) => name === 'Firewall')?.buildings ?? [];
  const openings = bundled(
    firewall.filter(({ id }) => id.startsWith('openings/')),
    MOST_GAPS,
  );
  const gaps = new Map(
    openings.map((opening, i) => [
      Math.round(((i + 0.5) * segments) / openings.length - 0.5),
      opening,
    ]),
  );
  const half = (segments * panel) / 2;
  const closed = Array.from({ length: segments }, (_, i) => i).filter((i) => !gaps.has(i));
  const wall = open(
    'Firewall',
    [-half, half],
    [z - 2, z + 3],
    0,
    closed.map((i) => around(xOf(i), z, panel, [0, top], thickness)),
  );
  closed.forEach((i) => {
    put(MURALS[(i * 3) % MURALS.length] ?? 'muralSun', null, [xOf(i), 0, z]);
  });
  gaps.forEach((opening, i) => {
    wall.place(opening, around(xOf(i), z, panel, [0, top], 4));
    put('wallGap', opening, [xOf(i), 0, z]);
    put('gapLight', opening, [xOf(i), 0, z], { tint: 'alarm', lit: true });
  });

  // --- inside: who is on the way, and where local programs meet ---
  const [left, right] = PARKING.x;
  const vans = open('Connections', [left - 2, right + 2], [-100, -66]);
  const [w, h, d] = MODELS.van;
  const spaces = PARKING.rows.length * SPACES;
  parked(bundled(vans.buildings, spaces), spaces).forEach((space, van) => {
    const row = Math.floor(space / SPACES);
    const x = left + (((space % SPACES) + 0.5) * (right - left)) / SPACES;
    const atZ = PARKING.rows[row] ?? 0;
    vans.place(van, around(x, atZ, w, [0, h], d));
    const pace = van.pace ?? 0;
    // shortcut: a fast van drives through a slow one; let them queue if that ever shows.
    put('van', van, [x, 0, atZ], {
      move: {
        kind: 'round',
        pace: pace === 0 ? 0 : 0.025 + Math.round(pace * 10) * 0.008,
        path: tripFrom(x, row),
      },
    });
  });
  const [hallWide, hallHigh, hallDeep] = MODELS.marketHall;
  const [x0, x1] = [HALL.x - hallWide / 2, HALL.x + hallWide / 2];
  const hall = boxAt([x0, x1], [0, hallHigh], [HALL.z - hallDeep / 2, HALL.z + hallDeep / 2]);
  open('Local sockets', [x0, x1], [HALL.z - hallDeep / 2, HALL.z + hallDeep / 2 + 4], 0, [hall]);
  put('marketHall', null, [HALL.x, 0, HALL.z]);
  return plan;
}
