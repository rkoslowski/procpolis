import * as THREE from 'three';

import {
  frame,
  outline,
  paint,
  shift,
  Surface,
  turned,
  type Builder,
  type Opening,
  type Paint,
  type Random,
} from './builder';
import {
  balcony,
  balustrade,
  chimney,
  cornice,
  crown,
  dormer,
  hedge,
  ledge,
  P,
  row,
  storeys,
  type Grid,
  type Model,
} from './parts';

// The house for text, documents and settings. One house that grows: all five sizes have ochre walls, a
// green door and pale trim, so they are one family.

const OCHRE = '#d3b27c';
const ochre = paint(Surface.Plaster, OCHRE);
const leaf = new THREE.Color('#55802f');

/** The garden hut of an allotment (Laube). */
function hut(b: Builder, r: Random): void {
  b.box([-7, 7], [0, 0.1], [-13.5, 0], P.lawn);
  b.face(frame(0, 0, 0), -7, 7, 0, 0.1, 0, P.lawn);
  b.box([-0.6, 0.6], [0.1, 0.6], [-6, -5.9], P.path);
  const boards = paint(Surface.Wood, OCHRE);
  const x0 = -3.6;
  const x1 = 3.4;
  const z0 = -11.6;
  const z1 = -6;
  const f = frame(x0, 0.1, z1);
  const door: Opening = {
    u0: 3,
    u1: 4,
    v0: 0.12,
    v1: 2.15,
    fill: 'door',
    frame: P.green,
    depth: 0.1,
  };
  const windows: Opening[] = [0.9, 5].map((u) => ({
    u0: u,
    u1: u + 1.1,
    v0: 0.95,
    v1: 1.95,
    fill: 'box',
    depth: 0.1,
  }));
  b.wall(f, [0, x1 - x0], [0, 2.5], [door, ...windows], boards);
  for (const o of [door, ...windows]) {
    b.trim(f, outline(o), 0.1, [0, 0.04], P.white);
  }
  for (const { u0, u1, v0, v1 } of windows) {
    for (const u of [u0 - 0.6, u1 + 0.12]) {
      b.block(f, [u, u + 0.48], [v0 - 0.04, v1 + 0.04], [0, 0.05], P.shutter);
    }
  }
  b.face(frame(x1, 0.1, z1, Math.PI / 2), 0, z1 - z0, 0, 2.5, 0, boards);
  b.face(frame(x0, 0.1, z0, -Math.PI / 2), 0, z1 - z0, 0, 2.5, 0, boards);
  b.face(frame(x1, 0.1, z0, Math.PI), 0, x1 - x0, 0, 2.5, 0, boards);
  // The roof reaches over a small porch.
  b.sweep(
    [x0 - 0.35, x1 + 0.35],
    [
      [z1 + 1.7, 2.35],
      [-8.6, 4.5],
      [z0 - 0.4, 2.45],
    ],
    [P.tile],
  );
  b.sweep(
    [x0, x1],
    [
      [z1, 2.6],
      [-8.6, 4.4],
      [z0, 2.6],
    ],
    [P.tile],
    boards,
  );
  for (const x of [x0 + 0.1, x1 - 0.1]) {
    b.box([x - 0.06, x + 0.06], [0.1, 2.4], [z1 + 1.4, z1 + 1.52], P.white);
  }
  b.box([x0 - 0.1, x1 + 0.1], [0.1, 0.22], [z1, z1 + 1.7], paint(Surface.Wood, '#8d6f4c'));
  chimney(b, 2, -9.2, [3, 4.8], 1);
  if (b.detailed) {
    for (let x = -6.9; x <= 6.9; x += 0.24) {
      if (Math.abs(x) > 0.65) {
        b.box([x - 0.05, x + 0.05], [0.08, 1], [-0.3, -0.26], P.white);
      }
    }
    for (const s of [-1, 1]) {
      for (const y of [0.35, 0.78]) {
        b.box(
          [Math.min(s * 0.65, s * 6.95), Math.max(s * 0.65, s * 6.95)],
          [y, y + 0.07],
          [-0.36, -0.3],
          P.white,
        );
      }
    }
    for (let i = 0; i < 6; i++) {
      const x = 3.2 + i * 0.55;
      b.leaves([x, 1, -1.2], [0.2, 0.9], 20, 0.13, leaf, r);
      b.leaves([x, 2, -1.15], [0.2, 0.2], 20, 0.1, new THREE.Color('#efb21f'), r);
    }
  }
  for (let i = 0; i < 3; i++) {
    const z = -2 - i * 1.4;
    b.box([-6.2, -3.6], [0.1, 0.24], [z - 0.45, z + 0.45], paint(Surface.Gravel, '#4a3626'));
    for (let x = -6; b.detailed && x < -3.7; x += 0.42) {
      b.leaves([x, 0.42, z], [0.22, 0.2], 14, 0.12, leaf, r);
    }
  }
  hedge(b, [-7, 7], -13, 1.5, r);
  // An apple tree.
  b.lathe(
    [5, -4.6],
    [
      [0.14, 0.1],
      [0.1, 1.8],
    ],
    6,
    paint(Surface.Wood, '#5a4634'),
  );
  b.leaves([5, 2.7, -4.6], [1.5, 1.2], 260, 0.2, leaf, r);
}

/** The small town house from before the big city came. */
function townHouse(b: Builder, r: Random): void {
  const w = 13;
  const d = 10;
  const z1 = -3;
  const f = frame(-w / 2, 0, z1);
  b.box([-8, 8], [0, 0.1], [-14, 0], P.lawn);
  b.box([-1, 1], [0.1, 0.13], [z1, 0], P.path);
  const at = (i: number): number => ((i + 0.5) * w) / 5;
  const windows = (centers: number[], v0: number, v1: number): Opening[] =>
    centers.map((c) => ({ u0: c - 0.55, u1: c + 0.55, v0, v1, fill: 'box' }));
  const ground = windows([0, 1, 3, 4].map(at), 1.25, 3);
  const upper = windows([0, 1, 2, 3, 4].map(at), 4.35, 6);
  const door: Opening = {
    u0: at(2) - 0.75,
    u1: at(2) + 0.75,
    v0: 0.55,
    v1: 3.2,
    arch: 'round',
    fill: 'door',
    frame: P.green,
    depth: 0.3,
  };
  b.wall(f, [0, w], [0, 3.6], [...ground, door], ochre);
  b.wall(f, [0, w], [3.6, 6.7], upper, ochre);
  for (const u of [0, at(2) + 0.9]) {
    b.block(f, [u, u + at(2) - 0.9], [0, 0.55], [0, 0.08], P.socle);
  }
  for (let i = 0; i < 3; i++) {
    b.block(f, [at(2) - 1.1, at(2) + 1.1], [0, 0.55 - i * 0.18], [0, 0.4 + i * 0.32], P.socle);
  }
  for (const o of [...ground, ...upper, door]) {
    b.trim(f, outline(o), 0.13, [0, 0.05], P.trim);
  }
  for (const { u0, u1, v0, v1 } of ground) {
    for (const u of [u0 - 0.69, u1 + 0.15]) {
      b.block(f, [u, u + 0.54], [v0, v1], [0, 0.06], P.shutter);
    }
  }
  b.block(f, [0, w], [3.5, 3.72], [0, 0.1], P.trim);
  b.block(f, [0, w], [6.45, 6.7], [0, 0.22], P.trim);
  for (const [e, width, centers] of [
    [turned(f, w, 0, 1), d, [3, 6.8]],
    [frame(w / 2, 0, z1 - d, Math.PI), w, [2.2, 6.5, 10.8]],
    [frame(-w / 2, 0, z1 - d, -Math.PI / 2), d, [3, 6.8]],
  ] as const) {
    b.wall(e, [0, width], [0, 3.6], windows([...centers], 1.25, 3), ochre);
    b.wall(e, [0, width], [3.6, 6.7], windows([...centers], 4.35, 6), ochre);
  }
  const ridge = z1 - d / 2;
  b.sweep(
    [-w / 2 - 0.35, w / 2 + 0.35],
    [
      [z1 + 0.5, 6.62],
      [ridge, 11.2],
      [z1 - d - 0.5, 6.62],
    ],
    [P.tile],
  );
  b.sweep(
    [-w / 2, w / 2],
    [
      [z1, 6.7],
      [ridge, 11],
      [z1 - d, 6.7],
    ],
    [P.tile],
    ochre,
  );
  for (const x of [-3.6, 0, 3.6]) {
    dormer(b, [x, 7.35, z1 - 0.85], ochre);
  }
  for (const x of [-4.4, 4.4]) {
    chimney(b, x, ridge - 0.6, [9.5, 12.1], 2);
  }
  // A low wall with an iron fence, and roses.
  const g = frame(-7.9, 0.1, -0.25);
  for (const u of [0, 9.2] as const) {
    b.block(g, [u, u + 6.6], [0, 0.3], [-0.2, 0], P.socle);
    b.railing(g, [u, u + 6.6], 0.3, 0.95, -0.08, P.iron);
  }
  for (let x = -7; b.detailed && x <= 7; x += 2) {
    if (Math.abs(x) > 1.4) {
      b.leaves([x, 0.6, -1.4], [0.5, 0.45], 50, 0.14, leaf, r);
      b.leaves([x, 0.7, -1.4], [0.52, 0.45], 14, 0.11, new THREE.Color('#b83248'), r);
    }
  }
}

/** Ground floor, then the first floor (Beletage), which is the tallest, and the others above it. */
const GROUND = 4.5;
const FLOORS = [4.1, 3.95, 3.8, 3.5];
const EAVES = GROUND + FLOORS.reduce((sum, h) => sum + h, 0);

/** The tenement of about 1890 (Mietshaus): shops, a gate to the yard, bay windows, a heavy cornice. */
function tenement(b: Builder, r: Random): void {
  const w = 21;
  const depth = 12;
  const bay = w / 7;
  const f = frame(-w / 2, 0, -1.2);
  const center = (i: number): number => (i + 0.5) * bay;
  const shop = (i: number): Opening => ({
    u0: center(i) - 1.28,
    u1: center(i) + 1.28,
    v0: 0.45,
    v1: 3.45,
    arch: 'segment',
    fill: 'shop',
    frame: P.shopFrame,
    depth: 0.3,
  });
  const small = (i: number): Opening => ({
    u0: center(i) - 0.62,
    u1: center(i) + 0.62,
    v0: 1.1,
    v1: 3.35,
    arch: 'round',
    fill: 'box',
    depth: 0.28,
  });
  const gate: Opening = {
    u0: center(3) - 1.35,
    u1: center(3) + 1.35,
    v0: 0,
    v1: 3.7,
    arch: 'round',
    fill: 'door',
    frame: P.green,
    depth: 0.5,
  };
  const ground = [shop(0), shop(1), small(2), gate, small(4), shop(5), shop(6)];
  b.wall(
    f,
    [0, w],
    [0, GROUND - 0.3],
    ground,
    paint(Surface.Rustic, new THREE.Color(OCHRE).multiplyScalar(0.84)),
  );
  for (const o of [small(2), gate, small(4)]) {
    b.trim(f, outline(o), 0.2, [0, 0.09], P.trim);
  }
  for (const i of [0, 5]) {
    b.block(
      f,
      [i * bay + 0.2, (i + 2) * bay - 0.2],
      [3.5, 4.1],
      [0, 0.3],
      i === 0 ? P.green : P.bronze,
    );
  }
  b.block(f, [0, w], [GROUND - 0.3, GROUND], [0, 0.2], P.trim);

  const bows = [0, 5];
  const out = 1.05;
  const front = shift(f, 0, 0, out);
  let v = GROUND;
  FLOORS.forEach((h, i) => {
    const k = i + 1;
    const inBow = (n: number) => k <= 3 && n !== 2 && n !== 3 && n !== 4;
    const openings = [0, 1, 2, 3, 4, 5, 6]
      .filter((n) => !inBow(n))
      .map((n): Opening => {
        const door = n === 3 && k <= 3;
        return {
          u0: center(n) - 0.6,
          u1: center(n) + 0.6,
          v0: v + (door ? 0.12 : 0.85),
          v1: v + h - (k === 1 ? 0.95 : 0.7),
          fill: 'box',
          depth: 0.26,
          ...(k === 3 ? { arch: 'segment' as const } : {}),
        };
      });
    b.wall(f, [0, w], [v, v + h], openings, ochre);
    for (const o of openings) {
      crown(b, f, o, k, P.trim);
    }
    b.block(f, [0, w], [v + h - 0.12, v + h], [0, 0.12], P.trim);
    if (k <= 3) {
      balcony(b, f, center(3), v + 0.1, 2.6, r, P.trim);
      for (const n of bows) {
        const u0 = n * bay + 0.2;
        const u1 = (n + 2) * bay - 0.2;
        const windows = [0.25, 0.75].map((share): Opening => {
          const c = u0 + share * (u1 - u0);
          return {
            u0: c - 0.55,
            u1: c + 0.55,
            v0: v + 0.85,
            v1: v + h - 0.75,
            fill: 'box',
            depth: 0.2,
          };
        });
        b.wall(front, [u0, u1], [v, v + h], windows, ochre);
        for (const o of windows) {
          crown(b, front, o, k === 1 ? 2 : 3, P.trim);
          b.block(front, [o.u0, o.u1], [v + 0.2, v + 0.66], [0, 0.05], P.trim);
        }
        const side: Opening = {
          u0: 0.25,
          u1: 0.8,
          v0: v + 0.85,
          v1: v + h - 0.75,
          fill: 'plain',
          depth: 0.12,
        };
        b.wall(turned(f, u0, 0, -1), [0, out], [v, v + h], [side], ochre);
        b.wall(turned(f, u1, out, 1), [0, out], [v, v + h], [side], ochre);
        if (k === 1) {
          b.block(f, [u0, u1], [v - 0.16, v], [0, out], P.trim);
        }
        if (k === 3) {
          b.block(f, [u0 - 0.15, u1 + 0.15], [v + h, v + h + 0.16], [0, out + 0.18], P.trim);
          b.railing(front, [u0, u1], v + h + 0.16, 0.95, 0, P.iron);
        }
      }
    }
    v += h;
  });
  cornice(b, f, w, v, P.trim);

  // Bare walls to the neighbors, plain ones to the yard.
  const z0 = f.z - depth;
  const dull = paint(
    Surface.Plaster,
    new THREE.Color(OCHRE).lerp(new THREE.Color('#a89c88'), 0.55),
  );
  b.face(frame(w / 2, 0, f.z, Math.PI / 2), 0, depth, 0, EAVES + 0.5, 0, P.firewall);
  b.face(frame(-w / 2, 0, z0, -Math.PI / 2), 0, depth, 0, EAVES + 0.5, 0, P.firewall);
  yardWall(b, frame(w / 2, 0, z0, Math.PI), w, EAVES + 0.5, dull);
  // The Berlin roof: steep and tiled to street and yard, nearly flat on top.
  const y = EAVES + 0.5;
  const top = y + 3.6;
  const roof = [
    [f.z + 0.55, y + 0.1],
    [f.z - 2.3, top],
    [f.z - depth / 2, top + 0.6],
    [z0 + 2.3, top],
    [z0 - 0.3, y + 0.1],
  ] as const;
  b.sweep([-w / 2, w / 2], roof, [P.tile, P.roofing, P.roofing, P.tile], P.firewall);
  for (const n of [0.5, 2, 4, 5.5]) {
    dormer(b, [-w / 2 + center(n), y + 0.75, f.z - 0.35], ochre);
  }
  for (const x of [-7, 0.5, 7.5]) {
    chimney(b, x, f.z - depth / 2 - 1 + r(), [top, top + 1.8], 3);
  }
  // The side wing (Seitenflügel) along the yard.
  const wing = 7.6;
  const h = EAVES - 1.5;
  const x1 = -w / 2 + 6;
  yardWall(b, frame(x1, 0, z0, Math.PI / 2), wing, h, dull);
  yardWall(b, frame(x1, 0, z0 - wing, Math.PI), 6, h, dull);
  b.face(frame(-w / 2, 0, z0 - wing, -Math.PI / 2), 0, wing, 0, h + 1.9, 0, P.firewall);
  b.quad(
    [
      [x1 + 0.3, h, z0],
      [x1 + 0.3, h, z0 - wing],
      [-w / 2, h + 1.9, z0 - wing],
      [-w / 2, h + 1.9, z0],
    ],
    P.tileDark,
  );
  b.box([x1 + 0.3, w / 2], [0, 0.06], [z0 - wing, z0], P.path);
  b.lathe(
    [4, z0 - 4],
    [
      [0.2, 0],
      [0.14, 4],
    ],
    6,
    paint(Surface.Wood, '#5a4634'),
  );
  b.leaves([4, 6.4, z0 - 4], [2.8, 2.8], 420, 0.3, leaf, r);
}

function yardWall(b: Builder, f: ReturnType<typeof frame>, w: number, h: number, m: Paint): void {
  const floors = Math.max(1, Math.round(h / 3.9));
  const floor = h / floors;
  const grid: Grid = { bay: 3, share: 0.37, sill: 1, head: floor - 2.9, fill: 'box', depth: 0.18 };
  for (let k = 0; k < floors; k++) {
    b.wall(f, [0, w], [k * floor, (k + 1) * floor], row(w, k * floor, floor, grid), m);
  }
}

/** The tiled workers' palace of Karl-Marx-Allee, stepping up to a tower. */
function palace(b: Builder, r: Random): void {
  const tile = paint(Surface.Ceramic, '#dcc495');
  const trim = paint(Surface.Stone, '#ece0c4');
  const base = { x: [-14, 14], z: [-25, -0.8], y: 0, floors: 2, floor: 3.8 } as const;
  const f = frame(-14, 0, -0.8);
  const arcade = Array.from({ length: 7 }, (_, i): Opening => {
    const c = (i + 0.5) * 4;
    return i === 3
      ? {
          u0: c - 1.5,
          u1: c + 1.5,
          v0: 0,
          v1: 6.2,
          arch: 'round',
          fill: 'door',
          frame: P.green,
          depth: 0.7,
        }
      : {
          u0: c - 1.45,
          u1: c + 1.45,
          v0: 0.4,
          v1: 6.2,
          arch: 'round',
          fill: 'shop',
          frame: P.shopFrame,
          depth: 0.7,
          rows: 2,
        };
  });
  b.wall(f, [0, 28], [0, 7.6], arcade, paint(Surface.Rustic, '#cbb591'));
  for (const o of arcade) {
    b.trim(f, outline(o), 0.26, [0, 0.12], trim);
  }
  storeys(
    b,
    base,
    { bay: 3.4, share: 0.36, sill: 1, head: 0.7, fill: 'box' },
    paint(Surface.Stone, '#c7ab78'),
    true,
  );
  ledge(b, base, 7.6, 0.45, 0.35, trim);
  const windows: Grid = {
    bay: 3.1,
    share: 0.42,
    sill: 0.8,
    head: 0.55,
    fill: 'box',
    depth: 0.24,
    pier: { width: 0.5, out: 0.2, paint: trim },
  };
  storeys(b, { ...base, y: 8.05, floors: 5, floor: 3.4 }, windows, tile);
  for (let k = 0; k < 5; k++) {
    for (const u of [4.67, 23.33]) {
      balcony(b, shift(f, 0, 8.05), u, k * 3.4 + 0.15, 2.7, r, trim);
    }
  }
  ledge(b, base, 25.05, 0.85, 0.6, trim, P.roofing);
  balustrade(b, { x: [-14.4, 14.4], z: [-25.4, -0.4] }, 25.9, trim);
  const step = { x: [-9.3, 9.3], z: [-21.5, -4], y: 25.9, floors: 4, floor: 3.4 } as const;
  storeys(b, step, windows, tile);
  ledge(b, step, 39.5, 0.75, 0.55, trim, P.roofing);
  balustrade(b, { x: [-9.7, 9.7], z: [-21.9, -3.6] }, 40.25, trim);
  // The temple on top: tall openings between columns, a green copper roof.
  const temple = { x: [-5.6, 5.6], z: [-18.4, -7.2], y: 40.25, floors: 1, floor: 8 } as const;
  storeys(
    b,
    temple,
    {
      bay: 2.8,
      share: 0.5,
      sill: 0.6,
      head: 1.4,
      arch: 'round',
      fill: 'grid',
      depth: 0.5,
      columns: 2,
      rows: 6,
    },
    tile,
  );
  for (let i = 0; i < 16; i++) {
    // Around the square, four on each side.
    const t = -5.9 + (i % 4) * 2.95;
    const [x, z] = [
      [t, 5.9],
      [5.9, -t],
      [-t, -5.9],
      [-5.9, t],
    ][Math.floor(i / 4)] ?? [0, 0];
    b.lathe(
      [x ?? 0, (z ?? 0) - 12.8],
      [
        [0.42, 40.25],
        [0.42, 40.6],
        [0.32, 40.7],
        [0.27, 47.2],
        [0.42, 47.8],
      ],
      10,
      trim,
    );
  }
  ledge(b, temple, 47.8, 1, 0.9, trim, P.copper);
  const middle = [0, -12.8] as const;
  b.lathe(
    middle,
    [
      [7.2, 48.8],
      [4.6, 50.6],
      [4.3, 51.4],
    ],
    4,
    P.copper,
    Math.PI / 4,
  );
  b.lathe(
    middle,
    [
      [2.7, 51.2],
      [2.7, 54],
    ],
    8,
    tile,
    Math.PI / 8,
  );
  b.lathe(
    middle,
    [
      [3.1, 54],
      [3, 54.4],
      [2.7, 55.8],
      [1.7, 57.3],
      [0.5, 58.1],
      [0.25, 59.5],
      [0.12, 63],
    ],
    16,
    P.copper,
  );
}

/** The high-rise: stone piers, a stepped top, a copper hat. */
function highRise(b: Builder): void {
  const stone = paint(Surface.Stone, '#c4a679');
  const light = paint(Surface.Stone, '#e3cfa2');
  const lobby = { x: [-14, 14], z: [-27, 0], y: 0, floors: 1, floor: 7 } as const;
  storeys(
    b,
    lobby,
    {
      bay: 3.5,
      share: 0.74,
      sill: 0.1,
      head: 0.8,
      fill: 'shop',
      frame: P.bronze,
      depth: 0.9,
      columns: 2,
      rows: 2,
    },
    light,
  );
  ledge(b, lobby, 7, 0.4, 0.3, light);
  const office: Grid = {
    bay: 2.35,
    share: 0.6,
    sill: 0.55,
    head: 0.45,
    fill: 'modern',
    frame: P.bronze,
    depth: 0.34,
  };
  storeys(b, { ...lobby, y: 7.4, floors: 3, floor: 3.6 }, office, light);
  ledge(b, lobby, 18.2, 0.8, 0.3, light, P.roofing);
  b.block(frame(-3.2, 0, 0), [0, 6.4], [5.2, 5.6], [0, 0.9], P.bronze);
  b.box([-1.7, 1.7], [0, 3.4], [-0.5, 0.02], P.green);
  // The piers run through to a crown.
  const grid: Grid = { ...office, pier: { width: 0.62, out: 0.38, paint: light } };
  let y = 19;
  for (const [half, floors] of [
    [11, 14],
    [9, 4],
    [6.6, 3],
  ] as const) {
    const block = {
      x: [-half, half],
      z: [-13.5 - half, -13.5 + half],
      y,
      floors,
      floor: 3.55,
    } as const;
    storeys(b, block, grid, stone);
    y += floors * 3.55;
    ledge(b, block, y, 0.9, 0.42, light, P.roofing);
    for (let i = 0; i <= 8; i++) {
      const x = -half + (i * half) / 4;
      for (const z of [-13.5 - half, -13.5 + half]) {
        b.box([x - 0.36, x + 0.36], [y, y + 2], [z - 0.36, z + 0.36], light);
        b.box([-0.36 + z + 13.5, 0.36 + z + 13.5], [y, y + 2], [x - 13.86, x - 13.14], light);
      }
    }
    y += 0.9;
  }
  const crownBlock = { x: [-4.6, 4.6], z: [-18.1, -8.9], y, floors: 1, floor: 6.4 } as const;
  storeys(
    b,
    crownBlock,
    {
      bay: 1.8,
      share: 0.62,
      sill: 0.4,
      head: 0.8,
      fill: 'shop',
      frame: P.bronze,
      depth: 0.4,
      columns: 1,
      rows: 3,
    },
    light,
  );
  ledge(b, crownBlock, y + 6.4, 0.5, 0.5, light, P.copper);
  b.lathe(
    [0, -13.5],
    [
      [6.6, y + 6.9],
      [0.5, y + 12],
    ],
    4,
    P.copper,
    Math.PI / 4,
  );
}

export const HOUSES: readonly Model[] = [
  { width: 14, depth: 13.5, height: 5.3, build: hut },
  { width: 16, depth: 14, height: 12.3, build: townHouse },
  { width: 21, depth: 21, height: 26.5, build: tenement },
  { width: 29, depth: 26, height: 63, build: palace },
  { width: 28.6, depth: 27.6, height: 108.6, build: highRise },
];
