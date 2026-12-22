import * as THREE from 'three';

import { paint, Surface, type Builder, type Random } from './builder';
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

export const PARKS: readonly Model[] = PLAN.map((trees) => ({
  width: 20,
  depth: 20,
  height: 14,
  build: (b, r) => {
    for (const [x, z, height] of trees) {
      tree(b, r, x, z, height);
    }
    if (b.detailed && trees.length === 1) {
      bench(b, -4, -5);
    }
  },
}));
