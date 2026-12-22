import * as THREE from 'three';

import {
  frame,
  on,
  paint,
  shift,
  Surface,
  type Builder,
  type Opening,
  type P2,
  type Random,
} from './builder';
import { hedge, ledge, P, storeys, wallsOf, type Block, type Grid, type Model } from './parts';

// The Berlin of after the war and of today. Scripts and source code are an office block with a strict grid of
// stone, pictures and sounds a white co-housing block, and files nobody can name a prefabricated slab.

const bronze = paint(Surface.Metal, '#3b332b');
const leaf = new THREE.Color('#55802f');
const slabs = paint(Surface.Slabs, '#a7a297');

/** What stands on a flat roof: lifts and air conditioning. */
function plant(b: Builder, [x0, x1]: P2, y: number, h: number, z: number, m = P.zinc): void {
  const third = (x1 - x0) / 3;
  b.box([x0 + third * 0.3, x0 + third * 1.2], [y, y + h], [z - 1.8, z + 1.8], m);
  b.box([x0 + third * 1.7, x0 + third * 2.5], [y, y + h * 0.7], [z - 1.4, z + 1.4], m);
}

// ---------- scripts and source code ----------

const limestone = paint(Surface.Stone, '#c9bd9f');
const GRID: Grid = {
  bay: 1.8,
  share: 0.62,
  sill: 0.35,
  head: 0.4,
  fill: 'plain',
  frame: bronze,
  depth: 0.45,
};
const GLAZED: Grid = { ...GRID, share: 0.92, sill: 0.1, head: 0.3, depth: 0.08 };

/** The stone office block of the 1990s: glass between piers below, the grid above, glass floors set back on top. */
function office(b: Builder, width: number, depth: number, floors: number, setBack: number): void {
  const half = width / 2;
  b.box([-half, half], [0, 0.08], [-depth, 0], slabs);
  const block: Block = {
    x: [-half + 0.5, half - 0.5],
    z: [-depth + 0.5, -0.7],
    y: 0.08,
    floors: 1,
    floor: 4.4,
  };
  storeys(
    b,
    block,
    { ...GLAZED, bay: 3.6, share: 0.8, head: 0.6, fill: 'shop', depth: 0.9 },
    limestone,
  );
  let y = 4.48;
  ledge(b, block, y, 0.3, 0.12, limestone);
  y += 0.3;
  if (floors > 0) {
    storeys(b, { ...block, y, floors, floor: 3.6 }, GRID, limestone);
    y += floors * 3.6;
  }
  ledge(b, block, y, 0.5, 0.35, limestone, P.roofing);
  y += 0.5;
  let { x, z } = block;
  for (let i = 0; i < setBack; i++) {
    x = [x[0] + 1.5, x[1] - 1.5];
    z = [z[0] + 1.3, z[1] - 1.7];
    storeys(b, { x, z, y, floors: 1, floor: 3.3 }, GLAZED, bronze);
    ledge(b, { x, z }, y + 3.3, 0.3, 0.45, limestone, P.roofing);
    y += 3.6;
  }
  plant(b, x, y, 1.4, (z[0] + z[1]) / 2);
}
const officeHeight = (floors: number, setBack: number): number =>
  4.78 + floors * 3.6 + 0.5 + setBack * 3.6 + 1.4;

function officeModel(width: number, depth: number, floors: number, setBack: number): Model {
  return {
    width,
    depth,
    height: officeHeight(floors, setBack),
    build: (b) => {
      office(b, width, depth, floors, setBack);
    },
  };
}

export const OFFICES: readonly Model[] = [
  officeModel(14, 13, 0, 0),
  officeModel(16, 14, 1, 1),
  officeModel(23, 19, 4, 2),
  officeModel(25, 23, 10, 2),
  officeModel(27, 25, 25, 2),
];

// ---------- pictures, sounds and fonts ----------

const white = paint(Surface.Plaster, '#e6e2d7');
const larch = paint(Surface.Wood, '#b57f4b');
const anthracite = paint(Surface.Metal, '#2f3437');
const greenRoof = paint(Surface.Grass, '#6f8a45');

/** Co-housing of today (Baugruppe): white and larch, windows that shift from floor to floor, a garden on the roof. */
function cohousing(b: Builder, width: number, depth: number, floors: number, r: Random): void {
  const half = width / 2;
  const ground = 3.6;
  const floor = 3.1;
  b.box([-half, half], [0, 0.08], [-depth, 0], P.lawn);
  b.box([-1.2, 1.2], [0.08, 0.12], [-2.4, 0], P.path);
  const block = { x: [-half + 0.7, half - 0.7], z: [-depth + 0.7, -2.4] } as const;
  storeys(
    b,
    { ...block, y: 0, floors: 1, floor: ground },
    { ...GLAZED, bay: 4, share: 0.82, head: 0.55, fill: 'shop', frame: larch, depth: 0.35 },
    paint(Surface.Plaster, '#5a5e5e'),
  );
  wallsOf(block, ground).forEach(([f, w], side) => {
    const bays = Math.max(2, Math.round(w / 3));
    const bay = w / bays;
    for (let k = 0; k < floors; k++) {
      const v = k * floor;
      const openings = Array.from({ length: bays }, (_, i): Opening => {
        const wide = side === 0 && (i + k) % 3 === 0;
        const u0 = i * bay + 0.35 + ((k * 7 + i * 5) % 4) * 0.15;
        return {
          u0,
          u1: u0 + (wide ? bay - 1 : 1.25),
          v0: v + 0.1,
          v1: v + 2.5,
          fill: wide ? 'modern' : 'plain',
          frame: wide ? larch : anthracite,
          depth: 0.24,
        };
      });
      b.wall(f, [0, w], [v, v + floor], openings, white);
      openings.forEach((o, i) => {
        if ((k + i + side) % 3 === 1) {
          b.block(f, [o.u1 + 0.05, Math.min(w, o.u1 + 0.9)], [o.v0, o.v1], [0, 0.1], larch);
        }
        if (side !== 0) {
          return;
        }
        if (o.fill !== 'modern') {
          b.railing(f, [o.u0, o.u1], v + 0.1, 0.95, 0.05, anthracite);
          return;
        }
        // The living rooms have a deep balcony.
        const out = shift(f, 0, 0, 1.6);
        const [a, e] = [Math.max(0, o.u0 - 0.5), Math.min(w, o.u1 + 0.9)];
        b.block(f, [a, e], [v - 0.2, v + 0.05], [0, 1.6], white);
        b.railing(out, [a, e], v + 0.05, 1, 0, anthracite);
        if (r() < 0.7) {
          b.leaves(on(out, a + 0.5 + r(), v + 0.6, -0.4), [0.34, 0.5], 40, 0.16, leaf, r);
        }
      });
    }
  });
  const top = ground + floors * floor;
  ledge(b, block, top, 0.35, 0.05, white, floors > 0 ? paint(Surface.Wood, '#a98a62') : greenRoof);
  if (floors === 0) {
    b.box([-half + 2, half - 5], [top + 0.35, top + 1.6], [-depth + 2.5, -5], larch, greenRoof);
    return;
  }
  // A small wooden house on the roof, and beds with bushes next to it.
  const [x0, x1] = block.x;
  const house = { x: [x0 + 1, 0], z: [block.z[0] + 1, block.z[1] - 1.8] } as const;
  const y = top + 0.35;
  storeys(b, { ...house, y, floors: 1, floor: 2.8 }, { ...GLAZED, bay: 2.2, share: 0.7 }, larch);
  ledge(b, house, y + 2.8, 0.25, 0.35, white, greenRoof);
  for (let x = 1; x + 1.8 < x1; x += 2.4) {
    b.box([x, x + 1.8], [y, y + 0.6], [block.z[1] - 1.6, block.z[1] - 0.5], larch, P.lawn);
    b.leaves([x + 0.9, y + 1.1, block.z[1] - 1.05], [0.85, 0.6], 110, 0.17, leaf, r);
    b.leaves([x + 0.9, y + 1.1, block.z[0] + 2.2], [0.85, 0.7], 110, 0.17, leaf, r);
  }
  b.railing(frame(x0, y, block.z[1]), [0, x1 - x0], 0, 1, -0.1, anthracite);
}

function cohousingModel(width: number, depth: number, floors: number): Model {
  return {
    width,
    depth,
    height: 3.6 + floors * 3.1 + (floors > 0 ? 3.4 : 1.6),
    build: (b, r) => {
      cohousing(b, width, depth, floors, r);
      hedge(b, [-width / 2, -1.6], -0.5, 0.9, r);
      hedge(b, [1.6, width / 2], -0.5, 0.9, r);
    },
  };
}

export const COHOUSING: readonly Model[] = [
  cohousingModel(14, 13, 0),
  cohousingModel(16, 14, 2),
  cohousingModel(20, 17, 6),
  cohousingModel(23, 21, 13),
  cohousingModel(25, 24, 30),
];

// ---------- what nobody can name ----------

const concrete = paint(Surface.Plaster, '#b9b3a6');
const warm = paint(Surface.Plaster, '#bd8a68');
const pale = paint(Surface.Plaster, '#d3bd8d');
const joint = paint(Surface.Paint, '#6b665d');

/** Prefabricated slab housing (Plattenbau, WBS 70), painted again after 1990: panels, joints, colored balconies. */
function prefab(b: Builder, segments: number, depth: number, floors: number): void {
  const wide = 6;
  const floor = 2.8;
  const socle = 0.9;
  const width = segments * wide;
  b.box([-width / 2 - 1, width / 2 + 1], [0, 0.08], [-depth, 0], P.lawn);
  const block = { x: [-width / 2, width / 2], z: [-depth + 0.8, -1.6] } as const;
  const deep = block.z[1] - block.z[0];
  ledge(b, block, 0, socle, 0.04, P.socle);
  const window = (u0: number, v: number): Opening => ({
    u0,
    u1: u0 + 1.5,
    v0: v + 0.9,
    v1: v + 2.3,
    fill: 'modern',
    depth: 0.14,
  });
  wallsOf(block, socle).forEach(([f, w], side) => {
    for (let k = 0; k < floors; k++) {
      const v = k * floor;
      if (side % 2 === 1) {
        // The ends have no windows, but large fields of color.
        const field = [warm, concrete, pale][Math.floor(k / 3) % 3] ?? concrete;
        b.face(f, 0, w / 2, v, v + floor, 0, side === 1 ? field : concrete);
        b.face(f, w / 2, w, v, v + floor, 0, side === 1 ? concrete : field);
      } else {
        for (let s = 0; s < segments; s++) {
          const u = s * wide;
          const balcony = side === 0 && s % 3 !== 1;
          const right: Opening = balcony
            ? { ...window(u + 2.9, v), u1: u + 5.6, v0: v + 0.1 }
            : window(u + 3.9, v);
          b.wall(f, [u, u + wide], [v, v + floor], [window(u + 0.6, v), right], concrete);
          if (balcony) {
            const color = (k + s) % 4 === 0 ? pale : warm;
            b.block(f, [u + 2.6, u + 5.8], [v - 0.08, v + 1.02], [0, 1.15], color);
          }
        }
      }
      if (b.detailed && k > 0) {
        b.block(f, [0, w], [v - 0.02, v + 0.02], [0, 0.01], joint);
      }
    }
    for (let u = wide; b.detailed && u < w - 1; u += wide) {
      b.block(f, [u - 0.02, u + 0.02], [0, floors * floor], [0, 0.01], joint);
    }
  });
  // The stairs: a door under a small roof, at every segment without balconies.
  for (let s = segments > 1 ? 1 : 0; s < segments; s += 3) {
    const f = frame(block.x[0] + s * wide + 2.2, 0, block.z[1] + 0.05);
    b.block(f, [0, 1.6], [0.08, 2.6], [0, 0.1], P.shopFrame);
    b.block(f, [-0.4, 2], [2.7, 2.9], [0, 1.4], P.white);
  }
  const top = socle + floors * floor;
  ledge(b, block, top, 0.6, 0.12, concrete, P.roofing);
  const middle = block.z[0] + deep / 2;
  for (let s = 0; s < segments; s += 2) {
    const x = block.x[0] + (s + 0.5) * wide;
    b.box([x - 1.6, x + 1.6], [top + 0.6, top + 2.4], [middle - 1.8, middle + 1.8], concrete);
  }
}

function prefabModel(segments: number, depth: number, floors: number): Model {
  return {
    width: segments * 6 + 2,
    depth,
    height: 0.9 + floors * 2.8 + 2.4,
    build: (b) => {
      prefab(b, segments, depth, floors);
    },
  };
}

export const SLABS: readonly Model[] = [
  prefabModel(2, 13, 1),
  prefabModel(3, 15, 3),
  prefabModel(4, 18, 8),
  prefabModel(4, 21, 17),
  prefabModel(4, 24, 36),
];
