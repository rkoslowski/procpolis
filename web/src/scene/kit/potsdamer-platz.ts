import { PLINTH } from '../../layout/landmark';
import { MODELS, SHAPES, type Shape } from '../../layout/potsdamer-platz';
import {
  frame,
  paint,
  Surface,
  type Builder,
  type Frame,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';
import { tree } from './park';
import { LAMP, P, row, type Grid, type LandmarkBuild } from './parts';

// Potsdamer Platz: glass towers in four shapes. Which model means what is decided in layout/potsdamer-platz.ts, which also
// has their sizes. In meters: x from the middle, the front at z = 0.

const steel = paint(Surface.Metal, '#9aa4a8');
const bronze = paint(Surface.Metal, '#8c7a62');
const white = paint(Surface.Paint, '#dfe3e2');
const stone = paint(Surface.Stone, '#b9ae9a');
const glassWall = paint(Surface.Paint, '#8fa7ad');
const pavement = paint(Surface.Slabs, '#a59f94');

const HALF = 6.7;
const [, , DEPTH] = MODELS.bowFloor;
const MIDDLE = -DEPTH / 2;

interface Look {
  /** Corners from the back on the left, along the front, to the back on the right. */
  readonly outline: readonly P2[];
  readonly bay: number;
  readonly wall: Paint;
  readonly frame: Paint;
}

const LOOKS: Readonly<Record<Shape, Look>> = {
  /** Round in front, straight behind. */
  bow: {
    outline: [
      [-HALF, -13.7],
      ...Array.from({ length: 11 }, (_, i): P2 => {
        const a = -Math.PI / 2 + (Math.PI * i) / 10;
        return [Math.sin(a) * HALF, -6 + Math.cos(a) * 5.6];
      }),
      [HALF, -13.7],
    ],
    ...{ bay: 2.1, wall: white, frame: steel },
  },
  round: {
    outline: Array.from({ length: 20 }, (_, i): P2 => {
      const a = -Math.PI + (2 * Math.PI * (i + 0.5)) / 20;
      return [Math.sin(a) * HALF, MIDDLE + Math.cos(a) * HALF];
    }),
    ...{ bay: 2.1, wall: steel, frame: steel },
  },
  /** Like a ship: one sharp edge in front. */
  wedge: {
    outline: [
      [-HALF, -13.7],
      [-HALF, -5.5],
      [2.6, -0.3],
      [HALF, -4.2],
      [HALF, -13.7],
    ],
    ...{ bay: 2.4, wall: bronze, frame: bronze },
  },
  /** A square without its corners. */
  cut: {
    outline: [
      [-HALF + 2.6, -13.7],
      [-HALF, -11.1],
      [-HALF, -2.9],
      [-HALF + 2.6, -0.3],
      [HALF - 2.6, -0.3],
      [HALF, -2.9],
      [HALF, -11.1],
      [HALF - 2.6, -13.7],
    ],
    ...{ bay: 1.6, wall: stone, frame: white },
  },
};

/** The outline, smaller by a share, around the middle. */
const inset = (outline: readonly P2[], share: number): P2[] =>
  outline.map(([x, z]) => [x * share, MIDDLE + (z - MIDDLE) * share]);

/** The walls along an outline. */
function walls(outline: readonly P2[], y: number): (readonly [Frame, number])[] {
  return outline.map(([x, z], i) => {
    const [x1, z1] = outline[(i + 1) % outline.length] ?? [x, z];
    return [frame(x, y, z, Math.atan2(z - z1, x1 - x)), Math.hypot(x1 - x, z1 - z)];
  });
}

/** A flat top in the shape of an outline. */
function top(b: Builder, outline: readonly P2[], y: number, m: Paint): void {
  const middle: P3 = [0, y, MIDDLE];
  outline.forEach(([x, z], i) => {
    const [x1, z1] = outline[(i + 1) % outline.length] ?? [x, z];
    b.quad([middle, [x, y, z], [x1, y, z1], middle], m);
  });
}

const curtain = ({ bay, frame: around }: Look): Grid => ({
  ...{ bay, share: 0.92, sill: 0.75, head: 0.12, fill: 'modern', depth: 0.08, frame: around },
});

const lobby =
  (look: Look): LandmarkBuild['build'] =>
  (b) => {
    const [, high] = MODELS.bowLobby;
    const tall: Grid = { ...curtain(look), sill: 0.25, head: 0.7, fill: 'grid', depth: 0.3 };
    for (const [f, width] of walls(look.outline, 0)) {
      b.wall(f, [0, width], [0, high], row(width, 0, high, tall), look.frame);
    }
  };

const floor =
  (look: Look): LandmarkBuild['build'] =>
  (b) => {
    const [, high] = MODELS.bowFloor;
    for (const [f, width] of walls(look.outline, 0)) {
      b.wall(f, [0, width], [0, high], row(width, 0, high, curtain(look)), look.wall);
      b.block(f, [0, width], [0, 0.22], [0, 0.18], look.frame);
    }
  };

/** Lights behind a band of windows, a hand in front of them. */
const light =
  (look: Look): LandmarkBuild['build'] =>
  (b) => {
    const [, high] = MODELS.bowLight;
    for (const [f, width] of walls(look.outline, 0)) {
      const panes = Math.max(1, Math.round(width / look.bay));
      for (let i = 0; i < panes; i++) {
        const pane = width / panes;
        b.face(f, (i + 0.08) * pane, (i + 0.92) * pane, 0.95, high - 0.3, 0.07, LAMP);
      }
    }
  };

/** A roof with a rim, and what is special about the shape. */
const crown =
  (shape: Shape, look: Look): LandmarkBuild['build'] =>
  (b) => {
    const [, high] = MODELS.bowCrown;
    const { outline } = look;
    const block = (share: number, y0: number, y1: number, m: Paint): void => {
      const smaller = inset(outline, share);
      for (const [f, width] of walls(smaller, 0)) {
        b.face(f, 0, width, y0, y1, 0, m);
      }
      top(b, smaller, y1, P.roofing);
    };
    top(b, outline, 0.3, P.roofing);
    for (const [f, width] of walls(outline, 0)) {
      b.block(f, [0, width], [0, 0.9], [-0.25, 0.12], look.frame);
    }
    if (shape === 'bow') {
      // The round front goes on above the roof as a screen of glass.
      for (const [f, width] of walls(outline, 0).slice(1, 11)) {
        b.block(f, [0, width], [0.9, 3.8], [-0.12, 0], glassWall);
        b.face({ ...f, nx: -f.nx, nz: -f.nz }, -width, 0, 0.9, 3.8, 0.12, glassWall);
        b.block(f, [0, width], [3.8, 4], [-0.2, 0.1], steel);
      }
      b.box([-4.4, 4.4], [0.3, 2.8], [-12.6, -8], white, P.roofing);
    } else if (shape === 'round') {
      block(0.72, 0.3, 2.8, glassWall);
      block(0.44, 2.8, 4.2, look.wall);
    } else if (shape === 'cut') {
      block(0.76, 0.3, 2.4, look.wall);
      block(0.52, 2.4, 4.4, look.wall);
    } else {
      // The edge in front rises above the roof.
      const [left, tip, right] = [outline[1], outline[2], outline[3]];
      if (left !== undefined && tip !== undefined && right !== undefined) {
        const up = ([x, z]: P2, y: number): P3 => [x, y, z];
        b.quad([up(left, 0.9), up(tip, 0.9), up(tip, 5.4), up(left, 0.9)], glassWall);
        b.quad([up(tip, 0.9), up(right, 0.9), up(right, 0.9), up(tip, 5.4)], glassWall);
        b.quad([up(tip, 0.9), up(left, 0.9), up(left, 0.9), up(tip, 5.4)], glassWall);
        b.quad([up(right, 0.9), up(tip, 0.9), up(tip, 5.4), up(right, 0.9)], glassWall);
      }
      b.box([-4.4, 4.4], [0.3, 2.6], [-12.4, -8], look.wall, P.roofing);
    }
    b.box([-0.14, 0.14], [2.6, high], [MIDDLE - 3.2, MIDDLE - 2.9], steel);
  };

function platzSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.platzSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], pavement);
  // A rim of lawn with trees, around the towers.
  const [edge, inner] = [half - 1, half - 7];
  for (const s of [-1, 1]) {
    b.box(
      s < 0 ? [-edge, -inner] : [inner, edge],
      [PLINTH, PLINTH + 0.15],
      [-depth + 1, -1],
      P.lawn,
    );
    for (let i = 0; i < 9; i++) {
      tree(b, r, s * (half - 4), -8 - i * 14.5, 7 + r() * 2, PLINTH);
    }
  }
}

export const LANDMARKS = {
  platzSite: { build: platzSite },
  ...(Object.fromEntries(
    SHAPES.flatMap((shape): [string, LandmarkBuild][] => {
      const look = LOOKS[shape];
      return [
        [`${shape}Lobby`, { build: lobby(look) }],
        [`${shape}Floor`, { build: floor(look) }],
        [`${shape}Light`, { build: light(look) }],
        [`${shape}Crown`, { build: crown(shape, look) }],
      ];
    }),
  ) as Record<Exclude<keyof typeof MODELS, 'platzSite'>, LandmarkBuild>),
};
