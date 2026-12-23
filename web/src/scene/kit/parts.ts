import * as THREE from 'three';

import {
  frame,
  on,
  outline,
  paint,
  Surface,
  turned,
  type Builder,
  type Frame,
  type Opening,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';

// Parts that several buildings share. Meters; the street front looks to +z and stands at z = 0.

export interface Model {
  /** The ground it takes and its height. This box is fitted into the box of the file. */
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly build: (b: Builder, r: Random) => void;
}

/** A model of a quarter with a landmark. Its size is in the plan of the quarter. */
export interface LandmarkBuild {
  readonly build: (b: Builder, r: Random) => void;
  /** By default, the surfaces of the house material. */
  readonly made?: 'glass' | 'milk' | 'steam' | 'smoke';
}

export const P = {
  white: paint(Surface.Paint, '#e9e6dd'),
  trim: paint(Surface.Plaster, '#ece4d0'),
  socle: paint(Surface.Stone, '#7d776d'),
  green: paint(Surface.Paint, '#23483a'),
  shutter: paint(Surface.Wood, '#2c5a47'),
  iron: paint(Surface.Metal, '#1d2021'),
  steel: paint(Surface.Metal, '#26302f'),
  bronze: paint(Surface.Metal, '#4a3a2b'),
  tile: paint(Surface.Tile, '#865241'),
  tileDark: paint(Surface.Tile, '#594842'),
  zinc: paint(Surface.Seam, '#8b9196'),
  copper: paint(Surface.Seam, '#74a892'),
  roofing: paint(Surface.Gravel, '#55534f'),
  brick: paint(Surface.Brick, '#8d4a35'),
  firewall: paint(Surface.Firewall, '#86513e'),
  lawn: paint(Surface.Grass, '#5c7a35'),
  path: paint(Surface.Slabs, '#a39c8e'),
  shopFrame: paint(Surface.Paint, '#22282a'),
} as const;

/** One grid of openings for all walls of a storey block, with piers between them if asked for. */
export interface Grid {
  /** Meters per window, and the share of that which is opening. */
  readonly bay: number;
  readonly share: number;
  /** Wall below and above the opening on each floor. */
  readonly sill: number;
  readonly head: number;
  readonly fill: Opening['fill'];
  readonly arch?: 'segment' | 'round';
  readonly frame?: Paint;
  readonly depth?: number;
  readonly columns?: number;
  readonly rows?: number;
  readonly pier?: { readonly width: number; readonly out: number; readonly paint: Paint };
}

export interface Block {
  readonly x: P2;
  readonly z: P2;
  readonly y: number;
  readonly floors: number;
  readonly floor: number;
}

/** The walls of a block, in the order front, right, back, left. */
export function wallsOf(
  { x: [x0, x1], z: [z0, z1] }: Pick<Block, 'x' | 'z'>,
  y: number,
): (readonly [Frame, number])[] {
  return [
    [frame(x0, y, z1), x1 - x0],
    [frame(x1, y, z1, Math.PI / 2), z1 - z0],
    [frame(x1, y, z0, Math.PI), x1 - x0],
    [frame(x0, y, z0, -Math.PI / 2), z1 - z0],
  ];
}

/** The openings of one floor, with the floor at height v. */
export function row(width: number, v: number, floor: number, g: Grid): Opening[] {
  const count = Math.max(1, Math.round(width / g.bay));
  const bay = width / count;
  const { share, sill, head, fill, arch, frame: wood, depth, columns, rows } = g;
  return Array.from({ length: count }, (_, i) => ({
    fill,
    ...(arch && { arch }),
    ...(wood && { frame: wood }),
    ...(depth !== undefined && { depth }),
    ...(columns !== undefined && { columns }),
    ...(rows !== undefined && { rows }),
    u0: (i + 0.5 - share / 2) * bay,
    u1: (i + 0.5 + share / 2) * bay,
    v0: v + sill,
    v1: v + floor - head,
  }));
}

/** Storeys with the same windows all around. `skipFront` leaves the front to the caller. */
export function storeys(b: Builder, block: Block, g: Grid, m: Paint, skipFront = false): void {
  const { y, floors, floor } = block;
  wallsOf(block, y).forEach(([f, width], side) => {
    if (side === 0 && skipFront) {
      return;
    }
    for (let k = 0; k < floors; k++) {
      b.wall(f, [0, width], [k * floor, (k + 1) * floor], row(width, k * floor, floor, g), m);
    }
    if (g.pier) {
      const count = Math.max(1, Math.round(width / g.bay));
      const { width: w, out, paint: p } = g.pier;
      for (let i = 0; i <= count; i++) {
        const u = (i * width) / count;
        b.block(
          f,
          [Math.max(0, u - w / 2), Math.min(width, u + w / 2)],
          [0, floors * floor],
          [0, out],
          p,
        );
      }
    }
  });
}

/** A slab all around a block: ledges, cornices and flat roofs. */
export function ledge(
  b: Builder,
  { x, z }: Pick<Block, 'x' | 'z'>,
  y: number,
  h: number,
  out: number,
  m: Paint,
  top?: Paint,
): void {
  b.box([x[0] - out, x[1] + out], [y, y + h], [z[0] - out, z[1] + out], m, top);
}

export function balustrade(b: Builder, block: Pick<Block, 'x' | 'z'>, y: number, m: Paint): void {
  for (const [f, w] of wallsOf(block, y)) {
    b.block(f, [0, w], [0, 0.18], [-0.35, 0], m);
    b.block(f, [0, w], [0.95, 1.12], [-0.35, 0], m);
    const n = Math.round(w / 0.55);
    for (let i = 0; i <= n; i++) {
      const u = Math.min(w - 0.1, Math.max(0.1, (i * w) / n));
      const post = i % 6 === 0 || i === n;
      const half = post ? 0.2 : 0.09;
      b.block(f, [u - half, u + half], [0.18, post ? 1.25 : 0.95], [-0.28, post ? 0.03 : -0.07], m);
    }
  }
}

export function chimney(b: Builder, x: number, z: number, [y0, y1]: P2, pots: number): void {
  const w = 0.35 + pots * 0.36;
  b.box([x - w / 2, x + w / 2], [y0, y1], [z - 0.32, z + 0.32], P.brick);
  b.box([x - w / 2 - 0.08, x + w / 2 + 0.08], [y1, y1 + 0.14], [z - 0.4, z + 0.4], P.socle);
  if (b.detailed) {
    for (let i = 0; i < pots; i++) {
      b.lathe(
        [x - w / 2 + 0.35 + i * 0.36, z],
        [
          [0.12, y1 + 0.14],
          [0.1, y1 + 0.55],
        ],
        8,
        P.tile,
      );
    }
  }
}

/** A tall chimney of a factory, with bands. */
export function stack(
  b: Builder,
  x: number,
  z: number,
  height: number,
  radius: number,
  m: Paint,
  band: Paint,
): void {
  b.lathe(
    [x, z],
    [
      [radius, 0],
      [radius * 0.62, height - 1.6],
      [radius * 0.76, height - 1.2],
      [radius * 0.76, height - 0.3],
      [radius * 0.6, height],
    ],
    16,
    m,
  );
  if (b.detailed) {
    for (const share of [0.45, 0.65, 0.85]) {
      const r = radius * (1 - 0.38 * share) * 1.02;
      b.lathe(
        [x, z],
        [
          [r, height * share],
          [r, height * share + 0.5],
        ],
        16,
        band,
      );
    }
  }
}

/** A ball that is smooth all around, unlike a turned body. */
export function ball(b: Builder, [x, y, z]: P3, radius: number, m: Paint): void {
  const [around, rings] = b.detailed ? [18, 10] : [10, 6];
  const normal = (i: number, k: number): P3 => {
    const a = (2 * Math.PI * i) / around;
    const up = -Math.PI / 2 + (Math.PI * k) / rings;
    return [Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up)];
  };
  const at = ([nx, ny, nz]: P3): P3 => [x + nx * radius, y + ny * radius, z + nz * radius];
  for (let k = 0; k < rings; k++) {
    for (let i = 0; i < around; i++) {
      const n = [normal(i, k), normal(i + 1, k), normal(i + 1, k + 1), normal(i, k + 1)] as const;
      b.quad([at(n[0]), at(n[1]), at(n[2]), at(n[3])], m, undefined, undefined, n);
    }
  }
}

/** For what shines in the color of a share: a bright surface would wash it out. */
export const LAMP = paint(Surface.Paint, '#2a2622');

/** A point on a circle around an axis at z, with the angle 0 in front. */
export const onCircle = (z: number, r: number, a: number, y: number): P3 => [
  Math.sin(a) * r,
  y,
  z + Math.cos(a) * r,
];

/** A rectangle that looks to the front: signs, screens and light. */
export const slab =
  ([wide, high]: readonly [number, number, number], m: Paint = LAMP): LandmarkBuild['build'] =>
  (b) => {
    b.face(frame(0, 0, -0.02), -wide / 2, wide / 2, 0, high, 0, m);
  };

/** A flat ring or disk that looks to the front. */
export function ring(b: Builder, [cx, cy]: P2, [r0, r1]: P2, z: number, m: Paint): void {
  const n = b.detailed ? 40 : 16;
  const at = (r: number, k: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(r0, k), at(r1, k), at(r1, k + 1), at(r0, k + 1)], m);
  }
}

/** Slanted blades around a hub, to be seen from the front: what a fan or a turbine turns. */
export function blades(
  b: Builder,
  [cx, cy]: P2,
  { count, hub, radius, wide }: { count: number; hub: number; radius: number; wide: number },
  [z0, z1]: P2,
  [blade, cap]: readonly [Paint, Paint],
): void {
  for (let i = 0; i < count; i++) {
    const a = (i * 2 * Math.PI) / count;
    const point = (r: number, turn: number, z: number): P3 => [
      cx + Math.cos(a + turn) * r,
      cy + Math.sin(a + turn) * r,
      z,
    ];
    const [low, high] = [-0.4 * wide, 0.6 * wide];
    b.quad(
      [
        point(hub * 0.8, low, z0),
        point(radius, low / 2, z0),
        point(radius, high / 2, z1),
        point(hub * 0.8, high, z1),
      ],
      blade,
    );
  }
  ring(b, [cx, cy], [0, hub], z1 + 0.1, cap);
}

/** A flat ring or disk that looks up, around x and z. */
export function disk(
  b: Builder,
  [cx, cz]: P2,
  [r0, r1]: P2,
  y: number,
  m: Paint,
  coarse = 16,
): void {
  const n = b.detailed ? 40 : coarse;
  const at = (r: number, k: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(r0, k + 1), at(r1, k + 1), at(r1, k), at(r0, k)], m);
  }
}

/** Curved blades that lie flat, to be seen from above: turbines and computer fans. One can have a color of its own. */
export function flatBlades(
  b: Builder,
  [cx, cz]: P2,
  [y0, y1]: P2,
  shape: {
    readonly count: number;
    readonly hub: number;
    readonly radius: number;
    /** How much of a round one blade covers, and how far its tip runs ahead, both in radians. */
    readonly wide: number;
    readonly bent: number;
  },
  [blade, marked]: readonly [Paint, Paint],
): void {
  const { count, hub, radius, wide, bent } = shape;
  const steps = b.detailed ? 6 : 2;
  for (let i = 0; i < count; i++) {
    const start = (2 * Math.PI * i) / count;
    const at = (t: number, side: number): P3 => {
      const r = hub + (radius - hub) * t;
      const a = start + bent * t * t + side * wide;
      return [cx + Math.cos(a) * r, y0 + (y1 - y0) * side, cz + Math.sin(a) * r];
    };
    for (let k = 0; k < steps; k++) {
      const [t0, t1] = [k / steps, (k + 1) / steps];
      b.quad([at(t0, 1), at(t1, 1), at(t1, 0), at(t0, 0)], i === 0 ? marked : blade);
    }
  }
}

/** A window in the roof, with a curved roof of its own. */
export function dormer(b: Builder, [x, y, z]: P3, m: Paint): void {
  const f = frame(x, y, z);
  b.wall(
    f,
    [-0.78, 0.78],
    [0, 2.05],
    [{ u0: -0.52, u1: 0.52, v0: 0.35, v1: 1.75, arch: 'segment', fill: 'box', depth: 0.12 }],
    m,
  );
  b.face(frame(x + 0.78, y, z, Math.PI / 2), 0, 2.2, 0, 2.05, 0, P.zinc);
  b.face(frame(x - 0.78, y, z - 2.2, -Math.PI / 2), 0, 2.2, 0, 2.05, 0, P.zinc);
  const n = b.detailed ? 6 : 2;
  const at = (i: number): P2 => {
    const t = -1 + (2 * i) / n;
    return [x + t * 0.95, y + 2.02 + (1 - t * t) * 0.4];
  };
  for (let i = 0; i < n; i++) {
    const [xa, ya] = at(i);
    const [xb, yb] = at(i + 1);
    b.quad(
      [
        [xa, ya, z + 0.18],
        [xb, yb, z + 0.18],
        [xb, yb, z - 2.6],
        [xa, ya, z - 2.6],
      ],
      P.zinc,
    );
    b.quad(
      [
        [xa, y + 2.02, z + 0.06],
        [xb, y + 2.02, z + 0.06],
        [xb, yb, z + 0.06],
        [xa, ya, z + 0.06],
      ],
      m,
    );
  }
}

const FLOWERS = ['#c23a4a', '#d9643a', '#c65a96', '#e0b83c'];
const LEAF = new THREE.Color('#4d7a30');

/** An iron balcony on two consoles, mostly with flowers. */
export function balcony(
  b: Builder,
  f: Frame,
  u: number,
  v: number,
  w: number,
  r: Random,
  m: Paint,
): void {
  const depth = 1.15;
  const u0 = u - w / 2;
  const u1 = u + w / 2;
  b.block(f, [u0, u1], [v - 0.18, v], [0, depth], m);
  for (const c of [u0 + 0.35, u1 - 0.35]) {
    b.block(f, [c - 0.11, c + 0.11], [v - 0.5, v - 0.18], [0, depth * 0.62], m);
    b.block(f, [c - 0.11, c + 0.11], [v - 0.8, v - 0.5], [0, depth * 0.3], m);
  }
  b.railing(f, [u0 + 0.05, u1 - 0.05], v, 1.02, depth - 0.04, P.iron);
  b.railing(turned(f, u0 + 0.05, 0, -1), [0, depth - 0.04], v, 1.02, 0, P.iron);
  b.railing(turned(f, u1 - 0.05, depth - 0.04, 1), [0, depth - 0.04], v, 1.02, 0, P.iron);
  if (r() < 0.7) {
    const flower = new THREE.Color(FLOWERS[Math.floor(r() * FLOWERS.length)]);
    for (let q = u0 + 0.3; q < u1 - 0.2; q += 0.45) {
      b.leaves(on(f, q, v + 0.98, depth + 0.06), [0.24, 0.17], 10, 0.12, LEAF, r);
      b.leaves(on(f, q, v + 1.07, depth + 0.06), [0.22, 0.13], 5, 0.09, flower, r);
    }
  }
}

/** What sits around a window, and above it on the first three floors: each has its own crown. */
export function crown(b: Builder, f: Frame, o: Opening, floor: number, m: Paint): void {
  if (!b.detailed) {
    return;
  }
  const c = (o.u0 + o.u1) / 2;
  const w = (o.u1 - o.u0) / 2;
  const v = o.v1 + 0.2;
  b.trim(f, outline(o), 0.16, [0, 0.06], m);
  b.block(f, [o.u0 - 0.24, o.u1 + 0.24], [o.v0 - 0.15, o.v0], [0, 0.17], m);
  if (floor === 1) {
    // A pediment on two consoles.
    for (const s of [-1, 1]) {
      const at = c + s * (w + 0.12);
      b.block(f, [at - 0.09, at + 0.09], [v - 0.18, v + 0.22], [0, 0.2], m);
    }
    b.block(f, [c - w - 0.34, c + w + 0.34], [v + 0.22, v + 0.33], [0, 0.27], m);
    const base = v + 0.33;
    const foot = w + 0.34;
    b.quad(
      [
        on(f, c - foot, base, 0.08),
        on(f, c + foot, base, 0.08),
        on(f, c, base + 0.5, 0.08),
        on(f, c, base + 0.5, 0.08),
      ],
      m,
    );
    b.trim(
      f,
      [
        [c - foot, base],
        [c, base + 0.5],
        [c + foot, base],
      ],
      0.1,
      [0, 0.27],
      m,
    );
  } else if (floor === 2) {
    b.block(f, [c - w - 0.3, c + w + 0.3], [v + 0.1, v + 0.24], [0, 0.24], m);
  } else if (floor === 3) {
    b.block(f, [c - 0.13, c + 0.13], [o.v1 - 0.06, o.v1 + 0.36], [0, 0.14], m);
  }
}

/** The main cornice: a slab far out, on small consoles. */
export function cornice(b: Builder, f: Frame, width: number, v: number, m: Paint): void {
  b.block(f, [0, width], [v - 0.55, v + 0.05], [0, 0.08], m);
  const n = Math.round(width / 0.75);
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) * width) / n;
    b.block(f, [u - 0.11, u + 0.11], [v - 0.12, v + 0.32], [0, 0.5], m);
  }
  b.block(f, [0, width], [v + 0.05, v + 0.5], [0, 0.68], m, P.zinc);
}

export function hedge(b: Builder, [x0, x1]: P2, z: number, h: number, r: Random): void {
  b.box([x0 + 0.1, x1 - 0.1], [0, h - 0.12], [z - 0.22, z + 0.22], paint(Surface.Grass, '#33501f'));
  if (b.detailed) {
    for (let x = x0 + 0.25; x < x1; x += 0.5) {
      b.leaves([x, h * 0.55, z], [0.36, h * 0.52], 30, 0.13, new THREE.Color('#4a7029'), r);
    }
  }
}
