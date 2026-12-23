import { PLINTH } from '../../layout/landmark';
import { MODELS } from '../../layout/railway-works';
import { frame, paint, Surface, type Builder, type P2, type P3, type Random } from './builder';
import { tree } from './park';
import { ledge, P, row, wallsOf, type Grid, type LandmarkBuild } from './parts';

// The railway works: a brick hall with a roof like the teeth of a saw. Its size is in layout/railway-works.ts. In meters:
// x from the middle, the front at z = 0.

const brick = paint(Surface.Brick, '#96543a');
const pale = paint(Surface.Brick, '#b98a5e');
const cobble = paint(Surface.Slabs, '#7d776c');
const steel = paint(Surface.Metal, '#99a2a6');
const wood = paint(Surface.Wood, '#4c6f5c');
const pane = paint(Surface.Paint, '#8fa7ad');

const WINDOWS: Grid = {
  bay: 6.4,
  share: 0.66,
  sill: 2.2,
  head: 1.8,
  arch: 'segment',
  fill: 'grid',
  columns: 5,
  rows: 7,
  depth: 0.4,
  pier: { width: 1, out: 0.35, paint: brick },
};
const EAVES = 12;
/** The part in the middle with the gates. */
const MIDDLE = 15;
/** Where the tracks lead in. */
const GATES = [-7.5, 7.5] as const;

/** Teeth from `x0` to `x1`: a steep side of glass, a flat one of tiles, and gables of brick. */
function teeth(b: Builder, [x0, x1]: P2, [z0, z1]: P2, count: number): void {
  const wide = (x1 - x0) / count;
  const [low, high] = [EAVES + 0.5, EAVES + 6.5];
  for (let i = 0; i < count; i++) {
    const [left, right] = [x0 + i * wide, x0 + (i + 1) * wide];
    const top = left + wide * 0.18;
    const at = (x: number, y: number, z: number): P3 => [x, y, z];
    b.quad([at(left, low, z0), at(left, low, z1), at(top, high, z1), at(top, high, z0)], pane);
    b.quad(
      [at(right, low, z1), at(right, low, z0), at(top, high, z0), at(top, high, z1)],
      P.tileDark,
    );
    const [front, back] = [at(top, high, z1), at(top, high, z0)];
    b.quad([at(left, low, z1), at(right, low, z1), front, front], brick);
    b.quad([at(right, low, z0), at(left, low, z0), back, back], brick);
    if (b.detailed) {
      // Bars in the glass, and a stone edge on the gable.
      for (let k = 0; k <= 12; k++) {
        const z = z0 + (k * (z1 - z0)) / 12;
        b.strut(at(left, low, z), at(top, high, z), 0.2, P.iron);
      }
      b.strut(at(left, low, z1), front, 0.5, P.trim);
      b.strut(front, at(right, low, z1), 0.5, P.trim);
    }
  }
}

function worksHall(b: Builder): void {
  const [width, height, depth] = MODELS.worksHall;
  const half = width / 2 - 1;
  const block = { x: [-half, half] as P2, z: [-depth + 1, -2.4] as P2 };
  wallsOf(block, 0).forEach(([f, wide]) => {
    b.wall(f, [0, wide], [0, EAVES], row(wide, 0, EAVES, WINDOWS), brick);
    const count = Math.round(wide / WINDOWS.bay);
    for (let i = 0; i <= count; i++) {
      const u = Math.min(wide - 0.5, Math.max(0.5, (i * wide) / count));
      b.block(f, [u - 0.5, u + 0.5], [0, EAVES], [0, 0.35], brick);
    }
    b.block(f, [0, wide], [0, 1], [0, 0.4], P.socle);
    b.block(f, [0, wide], [EAVES - 1.2, EAVES - 0.8], [0, 0.42], pale);
  });
  ledge(b, block, EAVES, 0.5, 0.45, P.trim, P.roofing);
  teeth(b, [-half, -MIDDLE], block.z, 3);
  teeth(b, [MIDDLE, half], block.z, 3);

  // The transept: two gates for the engines below one large window, and a gable.
  const top = 15;
  const front = frame(-MIDDLE, 0, -0.8);
  b.wall(
    front,
    [0, 2 * MIDDLE],
    [0, top],
    GATES.map((x) => ({
      ...{ u0: x + MIDDLE - 3.2, u1: x + MIDDLE + 3.2, v0: 0, v1: 7.6 },
      ...({ arch: 'segment', fill: 'door', frame: wood, depth: 0.7 } as const),
    })),
    brick,
  );
  b.box([-MIDDLE, MIDDLE], [0, top], [-depth + 0.6, -1.6], brick);
  for (const s of [-1, 1]) {
    b.box(
      s < 0 ? [-MIDDLE - 0.6, -MIDDLE + 1] : [MIDDLE - 1, MIDDLE + 0.6],
      ...([[0, top + 1.4], [-2.6, -0.4], brick, P.trim] as const),
    );
  }
  for (const x of [-9, -4.5, 0, 4.5, 9]) {
    b.block(frame(x, 0, -0.8), [-1.3, 1.3], [9.2, 13.4], [0, 0.1], pane);
    b.block(frame(x, 0, -0.8), [-1.6, 1.6], [13.4, 13.9], [0, 0.25], pale);
  }
  b.block(front, [0, 2 * MIDDLE], [top - 0.5, top], [0, 0.4], P.trim);
  const ridge = height - 0.8;
  const [z0, z1] = [-depth + 0.6, -0.8];
  for (const s of [-1, 1]) {
    const eave = s * (MIDDLE + 0.4);
    b.quad(
      s < 0
        ? [
            [eave, top, z0],
            [eave, top, z1],
            [0, ridge, z1],
            [0, ridge, z0],
          ]
        : [
            [eave, top, z1],
            [eave, top, z0],
            [0, ridge, z0],
            [0, ridge, z1],
          ],
      P.tileDark,
    );
    b.strut([eave, top, z1], [0, ridge, z1], 0.7, P.trim);
  }
  for (const [z, s] of [
    [z1, 1],
    [z0, -1],
  ] as const) {
    b.quad(
      [
        [-s * MIDDLE, top, z],
        [s * MIDDLE, top, z],
        [0, ridge, z],
        [0, ridge, z],
      ],
      brick,
    );
  }
}

function worksSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.worksSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], cobble);
  for (const x of GATES) {
    for (const rail of [-0.9, 0.9]) {
      b.box([x + rail - 0.13, x + rail + 0.13], [PLINTH, PLINTH + 0.15], [-23, -0.2], steel);
    }
  }
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-half + 2, -16] : [16, half - 2], [PLINTH, PLINTH + 0.2], [-19, -3], P.lawn);
    for (const x of [24, 38, 50]) {
      tree(b, r, s * x, -8 - r() * 5, 8 + r() * 2, PLINTH);
    }
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  worksSite: { build: worksSite },
  worksHall: { build: worksHall },
};
