import * as THREE from 'three';

import {
  eavesOf,
  FRONT,
  isYard,
  NEIGHBORS,
  sectionHeight,
  STOREY,
  YARD,
} from '../../layout/houses';
import type { Built } from './index';
import {
  Builder,
  frame,
  outline,
  paint,
  random,
  Surface,
  type Frame,
  type Opening,
  type Paint,
  type Random,
} from './builder';
import { balcony, chimney, cornice, crown, dormer, P, row, type Grid } from './parts';

// One file's section of a merged house. Buildings line the edge of their block, 7.5 m deep on each side, and what
// is left in the middle is the yard. A section only has to know which of its eight neighbors belong to the same
// house: then its walls meet theirs.

/** A plot has 20 m sides. */
const PLOT = 20;
/** Free ground in front of the house, and where the yard begins. */
const LINES = [0, FRONT, 10, PLOT - FRONT, PLOT] as const;

export const Style = { Tenement: 0, Office: 1 } as const;
export type Style = (typeof Style)[keyof typeof Style];

export interface Section {
  readonly style: Style;
  readonly floors: number;
  /** A bit for each neighbor of the same house. */
  readonly joined: number;
  /** The same for sides where a neighbor is missing: they show a bare wall. */
  readonly bare: number;
  /** One of three slightly different fronts. */
  readonly variant: number;
}

const { ground: GROUND, upper: FLOOR, roof: ROOF } = STOREY;
/** How far the steep part of the roof reaches in. */
const SLOPE = 1.7;

type Part = 'house' | 'front' | 'yard';

/** What lies on one of the 4 x 4 parts of a plot. */
function partOf(joined: number, i: number, k: number): Part {
  const open = NEIGHBORS.map((_, bit) => (joined & (1 << bit)) === 0);
  const [a, b] = [Math.min(3, Math.max(0, i)), Math.min(3, Math.max(0, k))];
  const near = (wide: number): boolean => {
    const [w, e, n, s] = [a < wide, a > 3 - wide, b < wide, b > 3 - wide];
    return [n, e, s, w, n && e, s && e, s && w, n && w].some((is, bit) => is && open[bit] === true);
  };
  return near(1) ? 'front' : near(2) ? 'house' : 'yard';
}

const OCHRES = ['#d3b27c', '#dcc59a', '#c79f6d'];
const STONES = ['#c9bd9f', '#d3cab4', '#bcae90'];
const DULL = new THREE.Color('#a89c88');
const lightRoof = paint(Surface.Gravel, '#85817a');
const bronze = paint(Surface.Metal, '#3b332b');
const leaf = new THREE.Color('#55802f');
const OFFICE: Grid = {
  bay: 1.8,
  share: 0.62,
  sill: 0.35,
  head: 0.4,
  fill: 'plain',
  frame: bronze,
  depth: 0.4,
};

/** A straight piece of wall. `turns`: 1 for an outer corner at that end, -1 for an inner one, 0 if it goes on. */
interface Run {
  readonly f: Frame;
  readonly width: number;
  readonly turns: readonly [number, number];
  readonly isStreet: boolean;
  readonly isBare: boolean;
}

function runsOf({ joined, bare }: Section): Run[] {
  const runs: Run[] = [];
  const isHouse = (i: number, k: number): boolean => partOf(joined, i, k) === 'house';
  // For each side: the step outward, and the step along the wall from its left end, seen from outside.
  const sides = [
    { out: [0, -1], along: [-1, 0], angle: Math.PI },
    { out: [1, 0], along: [0, -1], angle: Math.PI / 2 },
    { out: [0, 1], along: [1, 0], angle: 0 },
    { out: [-1, 0], along: [0, 1], angle: -Math.PI / 2 },
  ] as const;
  sides.forEach(({ out: [ox, oz], along: [ax, az], angle }, side) => {
    for (let line = 0; line < 4; line++) {
      const at = (step: number): readonly [number, number] => {
        const s = ax + az > 0 ? step : 3 - step;
        return ax !== 0 ? [s, line] : [line, s];
      };
      const isWall = (step: number): boolean => {
        const [i, k] = at(step);
        return isHouse(i, k) && !isHouse(i + ox, k + oz);
      };
      // What follows beyond an end: more of the same wall, an outer corner or an inner one.
      const turn = (step: number): number => {
        if (step < 0 || step > 3) {
          return 0;
        }
        const [i, k] = at(step);
        return isHouse(i, k) ? -1 : 1;
      };
      for (let from = 0; from < 4; from++) {
        if (!isWall(from)) {
          continue;
        }
        let to = from;
        while (to < 3 && isWall(to + 1)) {
          to += 1;
        }
        const [i, k] = at(from);
        const edge = (list: number, step: number): number => LINES[list + (step > 0 ? 1 : 0)] ?? 0;
        // The left end of the wall, on its outer side.
        const x = ax !== 0 ? edge(i, -ax) : edge(i, ox);
        const z = az !== 0 ? edge(k, -az) : edge(k, oz);
        const [, last] = [from, at(to)];
        const endX = ax !== 0 ? edge(last[0], ax) : x;
        const endZ = az !== 0 ? edge(last[1], az) : z;
        const isStreet = partOf(joined, i + ox, k + oz) === 'front';
        runs.push({
          f: frame(x - PLOT / 2, 0, z - PLOT, angle),
          width: Math.abs(endX - x) + Math.abs(endZ - z),
          turns: [turn(from - 1), turn(to + 1)],
          isStreet,
          isBare: isStreet && (bare & (1 << side)) !== 0,
        });
        from = to;
      }
    }
  });
  return runs;
}

function tenementWall(
  b: Builder,
  { width, f }: Run,
  floors: number,
  wall: Paint,
  variant: number,
  hasGate: boolean,
  r: Random,
): void {
  const bays = Math.max(1, Math.round(width / 2.9));
  const bay = width / bays;
  const center = (i: number): number => (i + 0.5) * bay;
  const middle = Math.floor(bays / 2);
  const ground = Array.from({ length: bays }, (_, i): Opening => {
    if (hasGate && i === middle) {
      return {
        u0: center(i) - 1.2,
        u1: center(i) + 1.2,
        v0: 0,
        v1: 3.5,
        arch: 'round',
        fill: 'door',
        frame: P.green,
        depth: 0.45,
      };
    }
    return (i + variant) % 3 !== 0 && bays > 2
      ? {
          u0: center(i) - 1.1,
          u1: center(i) + 1.1,
          v0: 0.45,
          v1: 3.3,
          arch: 'segment',
          fill: 'shop',
          frame: P.shopFrame,
          depth: 0.3,
        }
      : {
          u0: center(i) - 0.6,
          u1: center(i) + 0.6,
          v0: 1.1,
          v1: 3.2,
          arch: 'round',
          fill: 'box',
          depth: 0.26,
        };
  });
  b.wall(
    f,
    [0, width],
    [0, GROUND - 0.3],
    ground,
    paint(Surface.Rustic, wall.color.clone().multiplyScalar(0.84)),
  );
  b.block(f, [0, width], [GROUND - 0.3, GROUND], [0, 0.2], P.trim);
  for (const o of ground) {
    if (o.fill !== 'shop') {
      b.trim(f, outline(o), 0.18, [0, 0.08], P.trim);
    }
  }
  for (let k = 0; k < floors - 1; k++) {
    const v = GROUND + k * FLOOR;
    const windows = Array.from({ length: bays }, (_, i): Opening => ({
      u0: center(i) - 0.6,
      u1: center(i) + 0.6,
      v0: v + 0.8,
      v1: v + FLOOR - 0.7,
      fill: 'box',
      depth: 0.24,
      ...((k + variant) % 3 === 2 ? { arch: 'segment' as const } : {}),
    }));
    b.wall(f, [0, width], [v, v + FLOOR], windows, wall);
    for (const o of windows) {
      crown(b, f, o, Math.min(4, k + 1 + variant), P.trim);
    }
    b.block(f, [0, width], [v + FLOOR - 0.12, v + FLOOR], [0, 0.12], P.trim);
    if (k < 3 && bays > 3) {
      for (const i of variant === 1 ? [1, bays - 2] : [middle]) {
        balcony(b, f, center(i), v + 0.1, 2.4, r, P.trim);
      }
    }
  }
}

function build(b: Builder, section: Section, r: Random): void {
  const { style, floors, joined, variant } = section;
  const eaves = eavesOf(floors);
  const isOffice = style === Style.Office;
  const wall = isOffice
    ? paint(Surface.Stone, STONES[variant] ?? '#c9bd9f')
    : paint(Surface.Plaster, OCHRES[variant] ?? '#d3b27c');
  const yardWall = paint(Surface.Plaster, wall.color.clone().lerp(DULL, 0.55));
  const runs = runsOf(section);
  const gate = runs
    .filter(({ isStreet, isBare }) => isStreet && !isBare)
    .sort((one, two) => two.width - one.width)[0];

  for (const run of runs) {
    const { f, width, isStreet, isBare, turns } = run;
    if (isBare) {
      b.face(f, 0, width, 0, eaves + ROOF * 0.6, 0, P.firewall);
      continue;
    }
    if (!isStreet) {
      for (let k = 0; k < floors; k++) {
        const [v, h] = k === 0 ? [0, GROUND] : [GROUND + (k - 1) * FLOOR, FLOOR];
        const grid: Grid = isOffice
          ? { ...OFFICE, bay: 2.5 }
          : { bay: 3, share: 0.37, sill: 1, head: h - 2.7, fill: 'box', depth: 0.18 };
        b.wall(f, [0, width], [v, v + h], row(width, v, h, grid), yardWall);
      }
    } else if (isOffice) {
      const shops = row(width, 0, GROUND, {
        ...OFFICE,
        bay: 3.3,
        share: 0.8,
        sill: 0.1,
        head: 0.8,
        fill: 'shop',
        depth: 0.7,
      });
      const middle = Math.floor(shops.length / 2);
      b.wall(
        f,
        [0, width],
        [0, GROUND],
        shops.map((o, i) =>
          run === gate && i === middle ? { ...o, v0: 0, fill: 'door' as const, frame: bronze } : o,
        ),
        wall,
      );
      b.block(f, [0, width], [GROUND - 0.3, GROUND], [0, 0.14], wall);
      for (let k = 0; k < floors - 1; k++) {
        const v = GROUND + k * FLOOR;
        b.wall(f, [0, width], [v, v + FLOOR], row(width, v, FLOOR, OFFICE), wall);
      }
      // A joint of bronze between two sections.
      for (const [end, u] of [
        [0, 0],
        [1, width - 0.25],
      ] as const) {
        if (turns[end] === 0) {
          b.block(f, [u, u + 0.25], [0, eaves], [0, 0.5], bronze);
        }
      }
    } else {
      tenementWall(b, run, floors, wall, variant, run === gate, r);
    }
    if (isOffice) {
      b.block(f, [0, width], [eaves, eaves + 0.8], [-0.4, isStreet ? 0.3 : 0.05], wall);
      b.face(
        { ...f, x: f.x - f.nx * 0.4, z: f.z - f.nz * 0.4 },
        0,
        width,
        eaves,
        eaves + 0.8,
        0,
        wall,
      );
    } else {
      if (isStreet) {
        cornice(b, f, width, eaves - 0.2, P.trim);
        const count = Math.floor(width / 5);
        for (let i = 0; i < count; i++) {
          const u = ((i + 0.5) * width) / count;
          if (f.nx === 0 && f.nz === 1) {
            dormer(b, [f.x + u, eaves + 0.5, f.z - 0.4], wall);
          }
        }
      }
      // The steep part of the roof. Its upper edge gets shorter at outer corners and longer at inner ones.
      const up = (u: number, d: number, v: number): readonly [number, number, number] => [
        f.x + f.nz * u + f.nx * d,
        v,
        f.z - f.nx * u + f.nz * d,
      ];
      const y = eaves + (isStreet ? 0.3 : 0);
      b.quad(
        [
          up(0, 0.1, y),
          up(width, 0.1, y),
          up(width - turns[1] * SLOPE, -SLOPE, eaves + ROOF),
          up(turns[0] * SLOPE, -SLOPE, eaves + ROOF),
        ],
        P.tile,
      );
    }
  }

  const inset = isOffice ? 0 : SLOPE;
  const top = isOffice ? eaves + 0.05 : eaves + ROOF;
  const isHouse = (i: number, k: number): boolean => partOf(joined, i, k) === 'house';
  const flat = (
    [x0, x1]: readonly number[],
    [z0, z1]: readonly number[],
    y: number,
    m: Paint,
  ): void => {
    if (
      x0 === undefined ||
      x1 === undefined ||
      z0 === undefined ||
      z1 === undefined ||
      x1 - x0 < 0.01 ||
      z1 - z0 < 0.01
    ) {
      return;
    }
    const at = (x: number, z: number): readonly [number, number, number] => [
      x - PLOT / 2,
      y,
      z - PLOT,
    ];
    b.quad([at(x0, z1), at(x1, z1), at(x1, z0), at(x0, z0)], m);
  };
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 4; k++) {
      const [x0, x1, z0, z1] = [LINES[i] ?? 0, LINES[i + 1] ?? 0, LINES[k] ?? 0, LINES[k + 1] ?? 0];
      const part = partOf(joined, i, k);
      if (part !== 'house') {
        if (part === 'yard') {
          flat([x0, x1], [z0, z1], 0.14, P.lawn);
        }
        continue;
      }
      // Nine pieces, so that the slopes and their corners stay free.
      for (const p of [-1, 0, 1]) {
        for (const q of [-1, 0, 1]) {
          if (
            (p === 0 || isHouse(i + p, k)) &&
            (q === 0 || isHouse(i, k + q)) &&
            (p === 0 || q === 0 || isHouse(i + p, k + q))
          ) {
            const strip = (side: number, low: number, high: number): number[] =>
              side < 0
                ? [low, low + inset]
                : side > 0
                  ? [high - inset, high]
                  : [low + inset, high - inset];
            flat(strip(p, x0, x1), strip(q, z0, z1), top, isOffice ? lightRoof : P.roofing);
          }
        }
      }
    }
  }
  // Fire walls between the sections stand out of the roof, so each file can be told from above.
  for (const [bit, isEast] of [
    [1, true],
    [2, false],
  ] as const) {
    if ((joined & (1 << bit)) === 0) {
      continue;
    }
    for (let from = 0; from < 4; from++) {
      const isPart = (n: number): boolean => n < 4 && (isEast ? isHouse(3, n) : isHouse(n, 3));
      if (!isPart(from)) {
        continue;
      }
      let to = from;
      while (isPart(to + 1)) {
        to += 1;
      }
      const shrink = isOffice ? 0 : 0.9;
      const [low, high] = [
        (LINES[from] ?? 0) + (from > 0 ? shrink : 0),
        (LINES[to + 1] ?? 0) - (to < 3 ? shrink : 0),
      ];
      const y: [number, number] = [eaves, top + (isOffice ? 0.6 : 0.45)];
      const m = isOffice ? wall : P.brick;
      if (isEast) {
        b.box([PLOT / 2 - 0.5, PLOT / 2], y, [low - PLOT, high - PLOT], m);
      } else {
        b.box([low - PLOT / 2, high - PLOT / 2], y, [-0.5, 0], m);
      }
      from = to;
    }
  }
  const parts = [1, 2]
    .flatMap((i) => [1, 2].map((k) => [i, k] as const))
    .filter(([i, k]) => isHouse(i, k));
  const middleOf = (n: number): number => ((LINES[n] ?? 0) + (LINES[n + 1] ?? 0)) / 2;
  parts.slice(0, 2).forEach(([i, k], n) => {
    const [x, z] = [middleOf(i) - PLOT / 2, middleOf(k) - PLOT];
    if (isOffice) {
      if (n === 0) {
        b.box([x - 1.6, x + 1.6], [top, top + 1.7], [z - 1.3, z + 1.3], P.zinc);
      }
    } else {
      chimney(b, x + (n - 0.5) * 2, z, [top, top + 1.2], 2 + variant);
    }
  });

  // The yard: a tree, or a small house where nothing else stands on the plot.
  const yards = [1, 2]
    .flatMap((i) => [1, 2].map((k) => [i, k] as const))
    .filter(([i, k]) => partOf(joined, i, k) === 'yard');
  if (isYard(joined)) {
    const { edge, width, height: h } = YARD;
    const half = width / 2;
    b.box([-half, half], [0, h], [edge - PLOT, -edge], yardWall, P.roofing);
    for (const f of [frame(-half, 0, -edge), frame(half, 0, edge - PLOT, Math.PI)]) {
      b.wall(
        { ...f, z: f.z + f.nz * 0.02 },
        [0, width],
        [0, GROUND],
        row(width, 0, GROUND, { bay: 3, share: 0.4, sill: 0.9, head: 1, fill: 'box' }),
        yardWall,
      );
      b.wall(
        { ...f, z: f.z + f.nz * 0.02 },
        [0, width],
        [GROUND, h],
        row(width, GROUND, FLOOR, { bay: 3, share: 0.4, sill: 0.9, head: 0.8, fill: 'box' }),
        yardWall,
      );
    }
  } else if (yards.length > 0) {
    const [i, k] = yards[variant % yards.length] ?? [1, 1];
    const [x, z] = [middleOf(i) - PLOT / 2, middleOf(k) - PLOT];
    b.lathe(
      [x, z],
      [
        [0.2, 0],
        [0.13, 4],
      ],
      6,
      paint(Surface.Wood, '#5a4634'),
    );
    const [count, size] = b.detailed ? [260, 0.34] : [40, 0.9];
    b.leaves([x, 6.2, z], [2.5, 2.6], count, size, leaf, r);
  }
}

/** As a unit cube with its corner at the origin, like all models. */
export function buildSection(section: Section, detailed: boolean): Built {
  const b = new Builder(detailed);
  build(b, section, random(section.joined * 7 + section.variant));
  const geometry = b.geometry({
    width: PLOT,
    depth: PLOT,
    height: sectionHeight(section.floors, section.joined),
  });
  return { geometry, triangles: b.triangles };
}
