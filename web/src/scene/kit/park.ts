import * as THREE from 'three';

import { paint, Surface, type Builder, type P3, type Random } from './builder';
import type { Trees } from '../../layout/ground';
import { P, type Model } from './parts';

// Free ground in a folder: lawns with the trees of Berlin's streets. There is one model per stage, but here
// the stage means nothing; it only makes the parks differ.

const bark = paint(Surface.Wood, '#5a4634');
const GREENS = ['#55802f', '#4a7a35', '#6a8a34', '#5f8440'].map((color) => new THREE.Color(color));

/** A tree on ground at height y. */
export function tree(b: Builder, r: Random, x: number, z: number, height: number, y = 0): void {
  const crown = height * 0.36;
  b.lathe(
    [x, z],
    [
      [height * 0.03, y],
      [height * 0.018, y + height * 0.45],
    ],
    7,
    bark,
  );
  const green = GREENS[Math.floor(r() * GREENS.length)] ?? new THREE.Color('green');
  const middle = y + height - crown;
  // A crown of several clusters, or it would be a ball.
  b.leaves([x, middle, z], [crown * 0.82, crown], 200, height * 0.04, green, r);
  for (let i = 0; i < 4; i++) {
    const a = r() * 6.28;
    const out = crown * 0.5;
    b.leaves(
      [x + Math.cos(a) * out, middle - crown * (0.35 - r() * 0.6), z + Math.sin(a) * out],
      [crown * 0.55, crown * 0.5],
      90,
      height * 0.04,
      green,
      r,
    );
  }
}

function bench(b: Builder, x: number, z: number): void {
  const wood = paint(Surface.Wood, '#8d6f4c');
  b.box([x - 0.9, x + 0.9], [0.42, 0.5], [z - 0.25, z + 0.25], wood);
  b.box([x - 0.9, x + 0.9], [0.6, 0.95], [z - 0.3, z - 0.24], wood);
  for (const s of [-0.7, 0.7]) {
    b.box([x + s - 0.04, x + s + 0.04], [0, 0.42], [z - 0.2, z + 0.2], P.iron);
  }
}

/** Where the trees of each group stand, in meters, and how tall they are. */
const PLAN: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0.5, -10, 13.6]],
  [
    [-5.5, -6, 11],
    [5, -14, 13.6],
  ],
  [
    [-4, -14, 13.6],
    [5.5, -9, 9.5],
    [-5.5, -4.5, 8],
  ],
  [[3, -8, 13.6]],
  [
    [-6, -13, 10],
    [0.5, -7, 13.6],
  ],
];

/** The same along streets: in two corners, where no road is. */
const AVENUE: typeof PLAN = [
  [
    [-6.4, -16.4, 11],
    [6.4, -3.6, 9.5],
  ],
  [
    [6.4, -16.4, 10],
    [-6.4, -3.6, 11.5],
  ],
];

/** Of a cell with trees, in meters. */
const SIZE = { width: 20, depth: 20, height: 14 } as const;
/** How high the box of a cell with trees is, compared with its ground. */
export const PARK_HEIGHT = 0.6;

/** Crowns of twelve triangles each, for trees far away: middle and radii of each. */
function crowns(all: readonly (readonly [middle: P3, radii: P3])[]): THREE.BufferGeometry {
  const at: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  all.forEach(([middle, radii], i) => {
    const point = new THREE.SphereGeometry(1, 6, 2)
      .rotateY(i * 1.7)
      .toNonIndexed()
      .getAttribute('position');
    const green = GREENS[i % GREENS.length] ?? new THREE.Color('green');
    for (let k = 0; k < point.count; k++) {
      const p = [point.getX(k), point.getY(k), point.getZ(k)] as const;
      at.push(...p.map((v, axis) => (middle[axis] ?? 0) + v * (radii[axis] ?? 0)));
      normals.push(...p); // as if it were round
      green.toArray(colors, colors.length);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** The same trees from far away. Fills a unit cube with its corner at the origin. */
export function farTrees({ isAvenue, group }: Trees): THREE.BufferGeometry {
  const { width, depth, height: high } = SIZE;
  return crowns(
    ((isAvenue ? AVENUE : PLAN)[group] ?? []).map(([x, z, height]) => {
      const crown = height * 0.36;
      return [
        [x / width + 0.5, (height - crown) / high, z / depth + 1],
        [crown / width, crown / high, crown / depth],
      ];
    }),
  );
}

/** A piece of a wood: a unit wide around the origin, and up to a unit high. */
export function grove(): THREE.BufferGeometry {
  const count = 36;
  return crowns(
    Array.from({ length: count }, (_, i) => {
      // Like the seeds of a sunflower: evenly spread, but in no rows.
      const out = 0.52 * Math.sqrt((i + 0.5) / count);
      const a = i * 2.4;
      const high = 0.36 + 0.14 * Math.sin(i * 7.1);
      return [
        [Math.cos(a) * out, 1 - high - 0.12 * Math.abs(Math.sin(i * 3.3)), Math.sin(a) * out],
        [0.088, high, 0.088],
      ];
    }),
  );
}

const planted = (trees: (typeof PLAN)[number]): Model => ({
  ...SIZE,
  build: (b, r) => {
    for (const [x, z, height] of trees) {
      tree(b, r, x, z, height);
    }
    if (b.detailed && trees.length === 1) {
      bench(b, -4, -5);
    }
  },
});

export const PARKS = PLAN.map(planted);
export const AVENUES = AVENUE.map(planted);
