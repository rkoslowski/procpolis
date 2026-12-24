import { frame, paint, Surface, type Builder } from './builder';
import { ledge, P, storeys, type Block, type Grid, type Model } from './parts';

// Archives and packages: a grain silo. Closed round tubes of light concrete, filled to the top, and nobody looks in
// without unpacking. Shape and color tell it apart from the brick of programs and libraries.

const concrete = paint(Surface.Stone, '#bfbcb2');
const band = paint(Surface.Stone, '#9b978d');

const HATCH: Grid = {
  bay: 3,
  share: 0.5,
  sill: 0.2,
  head: 0.7,
  arch: 'round',
  fill: 'door',
  frame: P.green,
  depth: 0.4,
};
const SLIT: Grid = {
  bay: 2.6,
  share: 0.3,
  sill: 1.1,
  head: 1,
  fill: 'grid',
  frame: P.steel,
  depth: 0.3,
  columns: 2,
  rows: 3,
};

/** Tubes in `columns` and `rows`, a gallery over them, and at their side the tower that lifts the grain. */
function silo(b: Builder, columns: number, rows: number, radius: number, height: number): void {
  const lift = radius * 1.7;
  const width = columns * 2 * radius + lift;
  const depth = rows * 2 * radius;
  const x0 = -width / 2;
  const z1 = -1.4;
  b.box([x0 - 0.8, -x0 + 0.8], [0, 0.08], [z1 - depth - 0.6, 0], P.path);
  const tubes = { x: [x0, x0 + width - lift], z: [z1 - depth, z1] } as const;
  const foot = Math.min(3.6, height * 0.4);
  storeys(b, { ...tubes, y: 0, floors: 1, floor: foot }, HATCH, concrete);
  ledge(b, tubes, foot, 0.25, 0.15, band);

  const gallery = Math.min(3, height * 0.16);
  const top = height * 0.84 - gallery;
  for (let i = 0; i < columns; i++) {
    for (let k = 0; k < rows; k++) {
      const r = radius * 0.985;
      const center = [x0 + (2 * i + 1) * radius, z1 - (2 * k + 1) * radius] as const;
      b.lathe(
        center,
        [
          [r, foot + 0.25],
          [r, top - 0.7],
          [r * 1.05, top - 0.5],
          [r * 1.05, top],
          [0, top + 0.05],
        ],
        20,
        concrete,
      );
      for (let y = foot + 5; b.detailed && y < top - 2; y += 5) {
        b.lathe(
          center,
          [
            [r * 1.012, y],
            [r * 1.012, y + 0.3],
          ],
          20,
          band,
        );
      }
    }
  }
  const above: Block = {
    x: [tubes.x[0] + radius * 0.35, tubes.x[1]],
    z: [tubes.z[0] + radius * 0.45, tubes.z[1] - radius * 0.45],
    y: top,
    floors: 1,
    floor: gallery,
  };
  storeys(b, above, { ...SLIT, share: 0.55, sill: 0.3 * gallery, head: 0.25 * gallery }, concrete);
  ledge(b, above, top + gallery, 0.25, 0.3, band, P.copper);

  // The tower: slits for the stairs, a copper roof.
  const eaves = height * 0.88;
  const floors = Math.max(1, Math.round(eaves / 4));
  const middle = z1 - depth / 2;
  const side = Math.min(depth, Math.max(lift, depth * 0.6)) / 2;
  const tower: Block = {
    x: [-x0 - lift, -x0],
    z: [middle - side, middle + side],
    y: 0,
    floors,
    floor: eaves / floors,
  };
  storeys(b, tower, SLIT, concrete);
  ledge(b, tower, eaves, 0.3, 0.25, band);
  b.sweep(
    [tower.x[0] - 0.3, tower.x[1] + 0.3],
    [
      [middle + side + 0.35, eaves + 0.3],
      [middle, height],
      [middle - side - 0.35, eaves + 0.3],
    ],
    [P.copper],
    concrete,
  );
  // The pipe that fills the wagons.
  b.block(frame(x0 + radius - 0.25, foot, z1), [0, 0.5], [0, 0.5], [0, 1.2], P.steel);
}

function siloModel(columns: number, rows: number, radius: number, height: number): Model {
  return {
    width: columns * 2 * radius + radius * 1.7 + 1.6,
    depth: rows * 2 * radius + 2,
    height,
    build: (b) => {
      silo(b, columns, rows, radius, height);
    },
  };
}

export const SILOS: readonly Model[] = [
  siloModel(2, 2, 2.4, 6),
  siloModel(2, 2, 2.9, 12.5),
  siloModel(3, 3, 2.8, 26),
  siloModel(3, 3, 3.3, 50),
  siloModel(3, 3, 3.6, 104),
];
