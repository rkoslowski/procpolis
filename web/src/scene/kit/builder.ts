import * as THREE from 'three';

// The geometry kit (ADR 0033). A building is a function that calls a Builder: walls with holes, and in
// the holes reveals, frames and glass; ledges, roofs, chimneys. Everything is made of quads, and each
// vertex says which surface it has, so one shader and one draw call per model are enough.
//
// The same function gives both levels of detail. A Builder that isn't `detailed` turns windows into
// flat panes and leaves out what is too small to see from afar.

/** Surfaces: the shader in material.ts computes how each of them looks. */
export const Surface = {
  Plaster: 0,
  Brick: 1,
  Tile: 2,
  Seam: 3,
  Stone: 4,
  Rustic: 5,
  Wood: 6,
  Glass: 7,
  Shop: 8,
  Pane: 9,
  Slabs: 10,
  Grass: 11,
  Leaf: 12,
  Paint: 13,
  Metal: 14,
  Gravel: 15,
  Ceramic: 16,
  Firewall: 17,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export interface Paint {
  readonly surface: Surface;
  readonly color: THREE.Color;
}
export const paint = (surface: Surface, color: string | THREE.Color): Paint => ({
  surface,
  color: new THREE.Color(color),
});

export type Random = () => number;
/** Random numbers that are the same on every start (mulberry32). */
export function random(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type P2 = readonly [number, number];
export type P3 = readonly [number, number, number];

/** A wall's own coordinates: u to the right, v up, d out of the wall. In meters, like everything here. */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The direction the wall looks to: horizontal, of length 1. */
  readonly nx: number;
  readonly nz: number;
}
export const frame = (x: number, y: number, z: number, angle = 0): Frame => ({
  x,
  y,
  z,
  nx: Math.sin(angle),
  nz: Math.cos(angle),
});
/** The same wall, moved along itself, up and outward. */
export const shift = (f: Frame, u: number, v = 0, d = 0): Frame => ({
  ...f,
  x: f.x + f.nz * u + f.nx * d,
  y: f.y + v,
  z: f.z - f.nx * u + f.nz * d,
});
/** The wall around the corner at u and d: 1 looks to the end of u, -1 to its beginning. */
export function turned(f: Frame, u: number, d: number, side: 1 | -1): Frame {
  return { ...shift(f, u, 0, d), nx: side * f.nz, nz: -side * f.nx };
}
/** A point on a wall. */
export const on = (f: Frame, u: number, v: number, d = 0): P3 => [
  f.x + f.nz * u + f.nx * d,
  f.y + v,
  f.z - f.nx * u + f.nz * d,
];

export interface Opening {
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
  readonly arch?: 'segment' | 'round';
  /** box: the old Berlin window with a transom. grid: panes in a steel frame. */
  readonly fill: 'box' | 'modern' | 'grid' | 'shop' | 'plain' | 'door';
  readonly frame?: Paint;
  /** How deep the glass sits in the wall. */
  readonly depth?: number;
  readonly columns?: number;
  readonly rows?: number;
}

const WHITE = paint(Surface.Paint, '#e9e6de');
const GLASS = paint(Surface.Glass, '#ffffff');
const SHOP = paint(Surface.Shop, '#ffffff');
const PANE = paint(Surface.Pane, '#454e57');
/** What is thinner than this in two directions is left out of the simple level, in meters. */
const SMALL = 0.42;
/** Panes of the simple level float in front of their wall, or both would flicker. */
const PANE_GAP = 0.06;
/** The seed of a window that is lit as soon as anybody is there: every so many. The shader knows it. */
const ALWAYS_LIT = 0.5;
const LIT_FIRST = 12;

/** The upper edge of an opening, from left to right. */
function upperEdge({ u0, u1, v1, arch }: Opening): P2[] {
  if (arch === undefined) {
    return [
      [u0, v1],
      [u1, v1],
    ];
  }
  const w = u1 - u0;
  const rise = arch === 'round' ? w / 2 : w * 0.16;
  const radius = (w * w) / 8 / rise + rise / 2;
  const half = Math.asin(Math.min(1, w / 2 / radius));
  const n = arch === 'round' ? 10 : 6;
  return Array.from({ length: n + 1 }, (_, i): P2 => {
    const a = -half + (2 * half * i) / n;
    return [(u0 + u1) / 2 + Math.sin(a) * radius, v1 - radius + Math.cos(a) * radius];
  });
}

/** The outline of an opening, for what surrounds it. */
export const outline = (o: Opening): P2[] => [[o.u0, o.v0], ...upperEdge(o), [o.u1, o.v0]];

/** Neighbors in a list, as pairs. */
function pairs<T>(list: readonly T[]): (readonly [T, T])[] {
  return list.slice(1).map((b, i) => [list[i] as T, b] as const);
}

export class Builder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly surfaceUvs: number[] = [];
  private readonly infos: number[] = [];
  private readonly indices: number[] = [];

  /** How many openings there are so far. */
  private windows = 0;

  constructor(readonly detailed: boolean) {}

  get triangles(): number {
    return this.indices.length / 3;
  }

  /**
   * Four corners, counterclockwise from outside; two may be the same for a triangle. `uv` are meters on
   * the surface. `window` tells the shader the size of the pane and which room is behind it.
   */
  quad(
    corners: readonly [P3, P3, P3, P3],
    { surface, color }: Paint,
    uv?: readonly [P2, P2, P2, P2],
    window: { readonly seed: number; readonly size: P2 } = { seed: 0, size: [0, 0] },
    normals?: readonly [P3, P3, P3, P3],
  ): void {
    const [a, b, c, d] = corners;
    const e: P3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const f: P3 = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const length = Math.hypot(...n);
    if (length < 1e-9) {
      return;
    }
    const normal: P3 = [(n[0] ?? 0) / length, (n[1] ?? 0) / length, (n[2] ?? 0) / length];
    const wide = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const high = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    // Walls keep their height as v, so the courses of neighboring parts line up.
    const v = Math.abs(normal[1]) < 0.5 ? a[1] : 0;
    const at: readonly P2[] = uv ?? [
      [0, v],
      [wide, v],
      [wide, v + high],
      [0, v + high],
    ];
    const first = this.positions.length / 3;
    corners.forEach((corner, i) => {
      this.positions.push(...corner);
      this.normals.push(...(normals?.[i] ?? normal));
      this.colors.push(color.r, color.g, color.b);
      this.surfaceUvs.push(...(at[i] ?? [0, 0]));
      this.infos.push(surface, window.seed, ...window.size);
    });
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A rectangle in the plane of a wall, d in front of it. */
  face(
    f: Frame,
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    d: number,
    m: Paint,
    seed = 0,
  ): void {
    if (u1 - u0 < 1e-4 || v1 - v0 < 1e-4) {
      return;
    }
    const corners = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ] as const;
    const [a, b, c, e] = corners;
    this.quad(
      [on(f, ...a, d), on(f, ...b, d), on(f, ...c, d), on(f, ...e, d)],
      m,
      [
        [u0, f.y + v0],
        [u1, f.y + v0],
        [u1, f.y + v1],
        [u0, f.y + v1],
      ],
      { seed, size: [0, 0] },
    );
  }

  /**
   * Decides about the room behind an opening: its colors, its curtains, and when it is lit. One of the first
   * is ALWAYS_LIT, so that no building with somebody in it stays dark, however few windows it has.
   */
  private seedOf(f: Frame, { u0, v0 }: Opening): number {
    if (this.windows++ % LIT_FIRST === 0) {
      return ALWAYS_LIT;
    }
    const [x, y, z] = on(f, u0, v0);
    return 1 + ((Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7)) * 43758.5) % 99);
  }

  /** A box on a wall, from depth d0 to d1, without a back side. */
  block(f: Frame, [u0, u1]: P2, [v0, v1]: P2, [d0, d1]: P2, m: Paint, top: Paint = m): void {
    if (!this.detailed && [u1 - u0, v1 - v0, d1 - d0].filter((size) => size < SMALL).length > 1) {
      return;
    }
    const p = (u: number, v: number, d: number): P3 => on(f, u, v, d);
    this.face(f, u0, u1, v0, v1, d1, m);
    this.quad([p(u0, v0, d0), p(u0, v0, d1), p(u0, v1, d1), p(u0, v1, d0)], m);
    this.quad([p(u1, v0, d1), p(u1, v0, d0), p(u1, v1, d0), p(u1, v1, d1)], m);
    this.quad([p(u0, v1, d1), p(u1, v1, d1), p(u1, v1, d0), p(u0, v1, d0)], top);
    if (this.detailed) {
      this.quad([p(u0, v0, d0), p(u1, v0, d0), p(u1, v0, d1), p(u0, v0, d1)], m);
    }
  }

  /** A box in the building's coordinates, with all its sides. */
  box([x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2, m: Paint, top?: Paint): void {
    if (!this.detailed && [x1 - x0, y1 - y0, z1 - z0].filter((size) => size < SMALL).length > 1) {
      return;
    }
    this.block(frame(0, 0, 0), [x0, x1], [y0, y1], [z0, z1], m, top);
    this.face(frame(0, 0, z0, Math.PI), -x1, -x0, y0, y1, 0, m);
  }

  /** A strip along a path on a wall: around it (w > 0), or inside it as a frame (w < 0). */
  trim(f: Frame, path: readonly P2[], w: number, [d0, d1]: P2, m: Paint): void {
    if (!this.detailed) {
      return;
    }
    const normal = (a: P2, b: P2): P2 => {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    };
    const outer = path.map((p, i): P2 => {
      const before = path[i - 1];
      const after = path[i + 1];
      const n1 = before ? normal(before, p) : after ? normal(p, after) : ([0, 0] as const);
      const n2 = after ? normal(p, after) : n1;
      const s: P2 = [n1[0] + n2[0], n1[1] + n2[1]];
      const k = (2 * w) / Math.max(0.6, s[0] * s[0] + s[1] * s[1]);
      return [p[0] + s[0] * k, p[1] + s[1] * k];
    });
    const [low, high] = w > 0 ? [path, outer] : [outer, path];
    const p = (q: P2, d: number): P3 => on(f, q[0], q[1], d);
    const highPairs = pairs(high);
    pairs(low).forEach(([i0, i1], i) => {
      const [o0, o1] = highPairs[i] ?? [i0, i1];
      this.quad([p(o0, d1), p(i0, d1), p(i1, d1), p(o1, d1)], m);
      if (w > 0) {
        this.quad([p(o0, d0), p(o0, d1), p(o1, d1), p(o1, d0)], m);
      }
      this.quad([p(i0, d0), p(i1, d0), p(i1, d1), p(i0, d1)], m);
    });
  }

  /** A strip of wall from v0 to v1 with openings in it. */
  wall(f: Frame, [u0, u1]: P2, [v0, v1]: P2, openings: readonly Opening[], m: Paint): void {
    if (!this.detailed) {
      this.face(f, u0, u1, v0, v1, 0, m);
      for (const o of openings) {
        const pane = o.fill === 'door' ? (o.frame ?? WHITE) : PANE;
        this.face(f, o.u0, o.u1, o.v0, o.v1, PANE_GAP, pane, this.seedOf(f, o));
      }
      return;
    }
    let at = u0;
    for (const o of [...openings].sort((a, b) => a.u0 - b.u0)) {
      this.face(f, at, o.u0, v0, v1, 0, m);
      this.face(f, o.u0, o.u1, v0, o.v0, 0, m);
      const edge = upperEdge(o);
      for (const [a, b] of pairs(edge)) {
        if (v1 - Math.min(a[1], b[1]) >= 1e-3) {
          this.quad([on(f, ...a), on(f, ...b), on(f, b[0], v1), on(f, a[0], v1)], m, [
            [a[0], f.y + a[1]],
            [b[0], f.y + b[1]],
            [b[0], f.y + v1],
            [a[0], f.y + v1],
          ]);
        }
      }
      this.opening(f, o, edge, m);
      at = o.u1;
    }
    this.face(f, at, u1, v0, v1, 0, m);
  }

  /** The reveal of an opening, and what is in it. */
  private opening(f: Frame, o: Opening, edge: readonly P2[], m: Paint): void {
    const { u0, u1, v0, v1, fill } = o;
    const back = -(o.depth ?? 0.22);
    const w = u1 - u0;
    const h = v1 - v0;
    const p = (q: P2, d: number): P3 => on(f, q[0], q[1], d);
    for (const [a, b] of pairs(outline(o))) {
      this.quad([p(a, back), p(b, back), p(b, 0), p(a, 0)], m);
    }
    this.quad([p([u0, v0], 0), p([u1, v0], 0), p([u1, v0], back), p([u0, v0], back)], m);

    const seed = this.seedOf(f, o);
    const pane = (glass: Paint, from: number): void => {
      for (const [a, b] of pairs(edge)) {
        this.quad(
          [p([a[0], from], back), p([b[0], from], back), p(b, back), p(a, back)],
          glass,
          [
            [a[0] - u0, from - v0],
            [b[0] - u0, from - v0],
            [b[0] - u0, b[1] - v0],
            [a[0] - u0, a[1] - v0],
          ],
          { seed, size: [w, h] },
        );
      }
    };
    const wood = o.frame ?? WHITE;
    const post = (u: number, half: number, top: number, out = 0.05): void => {
      this.block(f, [u - half, u + half], [v0, top], [back, back + out], wood);
    };
    const rail = (v: number, half: number, out = 0.05): void => {
      this.block(f, [u0, u1], [v - half, v + half], [back, back + out], wood);
    };

    if (fill === 'door') {
      // Leaves with panels, and glass above them.
      const top = v0 + h * (o.arch === 'round' ? 0.6 : 0.74);
      pane(GLASS, top);
      this.face(f, u0, u1, v0, top, back + 0.04, wood);
      this.block(f, [u0, u1], [top, top + 0.14], [back, back + 0.1], wood);
      this.trim(f, outline(o), -0.09, [back, back + 0.09], wood);
      const leaves = w > 1.6 ? 2 : 1;
      const leaf = (w - 0.24) / leaves;
      const panel = (top - v0 - 0.3) / 3;
      for (let i = 0; i < leaves; i++) {
        const a = u0 + 0.23 + i * leaf;
        for (let k = 0; k < 3; k++) {
          const low = v0 + 0.18 + k * panel;
          this.block(
            f,
            [a, a + leaf - 0.22],
            [low, low + panel - 0.1],
            [back + 0.04, back + 0.075],
            wood,
          );
        }
      }
      return;
    }

    pane(fill === 'shop' ? SHOP : GLASS, v0);
    const thick = fill === 'box' ? 0.085 : 0.06;
    this.trim(f, outline(o), -thick, [back, back + 0.07], wood);
    rail(v0 + thick / 2, thick / 2, 0.07);
    if (fill === 'box') {
      // Two leaves below a transom, two small ones above.
      if (w > 0.8) {
        post((u0 + u1) / 2, 0.055, v1 - (o.arch ? 0.05 : 0), 0.06);
      }
      rail(v0 + h * 0.68, 0.05, 0.08);
    } else if (fill === 'modern') {
      if (w > 1.1) {
        post(u0 + w * 0.36, 0.045, v1);
      }
    } else if (fill === 'grid' || fill === 'shop') {
      const columns = o.columns ?? Math.max(1, Math.round(w / (fill === 'shop' ? 1.7 : 0.75)));
      const rows = o.rows ?? (fill === 'shop' ? 1 : Math.max(2, Math.round(h / 0.6)));
      const spring = edge[0]?.[1] ?? v1;
      const thin = fill === 'shop' ? 0.035 : 0.022;
      for (let i = 1; i < columns; i++) {
        const u = u0 + (w * i) / columns;
        const [a, b] = pairs(edge).find(([l, r]) => u >= l[0] && u <= r[0]) ?? [edge[0], edge[0]];
        const share = a && b ? (u - a[0]) / Math.max(1e-6, b[0] - a[0]) : 0;
        post(u, thin, a && b ? a[1] + (b[1] - a[1]) * share : v1, 0.04);
      }
      for (let i = 1; i < rows; i++) {
        if (v0 + (h * i) / rows < spring) {
          rail(v0 + (h * i) / rows, thin, 0.04);
        }
      }
      if (fill === 'shop') {
        rail(v0 + h * 0.8, 0.04, 0.06);
      }
    }
  }

  /**
   * A line in the z-y plane, swept along x: roofs and moldings. One paint per edge, the last one for the
   * rest. `cap` closes the ends.
   */
  sweep(
    [x0, x1]: P2,
    profile: readonly P2[],
    paints: readonly [Paint, ...Paint[]],
    cap?: Paint,
  ): void {
    pairs(profile).forEach(([[za, ya], [zb, yb]], i) => {
      const l = Math.hypot(zb - za, yb - ya);
      this.quad(
        [
          [x0, ya, za],
          [x1, ya, za],
          [x1, yb, zb],
          [x0, yb, zb],
        ],
        paints[i] ?? paints[paints.length - 1] ?? paints[0],
        [
          [x0, 0],
          [x1, 0],
          [x1, l],
          [x0, l],
        ],
      );
    });
    const first = profile[0];
    if (cap === undefined || first === undefined) {
      return;
    }
    const [zf, yf] = first;
    for (const [[za, ya], [zb, yb]] of pairs(profile.slice(1))) {
      const end = (x: number, sign: number, a: P2, b: P2): void => {
        const corner = ([z, y]: P2): P3 => [x, y, z];
        const flat = ([z, y]: P2): P2 => [sign * z, y];
        const f: P2 = [zf, yf];
        this.quad([corner(f), corner(a), corner(b), corner(f)], cap, [
          flat(f),
          flat(a),
          flat(b),
          flat(f),
        ]);
      };
      end(x1, -1, [zb, yb], [za, ya]);
      end(x0, 1, [za, ya], [zb, yb]);
    }
  }

  /** A beam with four sides between any two points: braces, struts and slanted strokes. */
  strut(from: P3, to: P3, thick: number, m: Paint): void {
    if (!this.detailed && thick < SMALL) {
      return;
    }
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const along = b.clone().sub(a).normalize();
    const up = new THREE.Vector3(...(Math.abs(along.y) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const u = new THREE.Vector3().crossVectors(along, up).setLength(thick / 2);
    const v = new THREE.Vector3().crossVectors(u, along).setLength(thick / 2);
    const corner = (at: THREE.Vector3, k: number): P3 => {
      const p = at.clone();
      p.addScaledVector(u, k === 0 || k === 3 ? 1 : -1).addScaledVector(v, k < 2 ? 1 : -1);
      return [p.x, p.y, p.z];
    };
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 4;
      this.quad([corner(a, k), corner(a, next), corner(b, next), corner(b, k)], m);
    }
  }

  /**
   * A turned body: columns, domes, chimneys, spires. The profile (radius, height) goes upward, or down to
   * be seen from inside. The simple level has `coarse` sides at most.
   */
  lathe(
    [x, z]: P2,
    profile: readonly P2[],
    segments: number,
    m: Paint,
    turn = 0,
    coarse = 6,
  ): void {
    const n = this.detailed ? segments : Math.min(segments, coarse);
    const smooth = n > 8;
    for (const [[ra, ya], [rb, yb]] of pairs(profile)) {
      const slope = Math.hypot(rb - ra, yb - ya) || 1;
      const r = Math.max(ra, rb);
      const at = (a: number, q: number, y: number): P3 => [
        x + Math.sin(a) * q,
        y,
        z + Math.cos(a) * q,
      ];
      const normal = (a: number): P3 => {
        const out = (yb - ya) / slope;
        return [Math.sin(a) * out, (ra - rb) / slope, Math.cos(a) * out];
      };
      for (let k = 0; k < n; k++) {
        const a0 = turn + (2 * Math.PI * k) / n;
        const a1 = turn + (2 * Math.PI * (k + 1)) / n;
        this.quad(
          [at(a0, ra, ya), at(a1, ra, ya), at(a1, rb, yb), at(a0, rb, yb)],
          m,
          [
            [a0 * r, ya],
            [a1 * r, ya],
            [a1 * r, ya + slope],
            [a0 * r, ya + slope],
          ],
          undefined,
          smooth ? [normal(a0), normal(a1), normal(a1), normal(a0)] : undefined,
        );
      }
    }
  }

  /** An iron railing on a wall, d in front of it. */
  railing(f: Frame, [u0, u1]: P2, v: number, h: number, d: number, m: Paint): void {
    if (!this.detailed) {
      return;
    }
    this.block(f, [u0, u1], [v + h - 0.05, v + h], [d - 0.05, d], m);
    this.block(f, [u0, u1], [v + 0.06, v + 0.1], [d - 0.035, d - 0.005], m);
    const n = Math.max(1, Math.round((u1 - u0) / 0.16));
    for (let i = 0; i <= n; i++) {
      const u = u0 + ((u1 - u0) * i) / n;
      this.block(f, [u - 0.013, u + 0.013], [v + 0.05, v + h - 0.03], [d - 0.03, d - 0.01], m);
    }
  }

  /** Leaves: small quads that look away from the middle of the crown, so it shades softly. */
  leaves(
    [cx, cy, cz]: P3,
    [rx, ry]: P2,
    count: number,
    size: number,
    color: THREE.Color,
    r: Random,
  ): void {
    if (!this.detailed) {
      if (Math.min(rx, ry) >= SMALL) {
        // A lump, from three crossing sides of a crystal.
        this.lathe(
          [cx, cz],
          [
            [0, cy - ry],
            [rx * 0.9, cy - ry * 0.2],
            [rx * 0.7, cy + ry * 0.5],
            [0, cy + ry],
          ],
          6,
          {
            surface: Surface.Leaf,
            color: color.clone().multiplyScalar(0.75),
          },
        );
      }
      return;
    }
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2;
      const y = r() * 2 - 1;
      const q = Math.sqrt(1 - y * y);
      const out = new THREE.Vector3(Math.cos(a) * q, y, Math.sin(a) * q);
      const k = 0.72 + 0.28 * Math.sqrt(r());
      const p = new THREE.Vector3(cx + out.x * rx * k, cy + out.y * ry * k, cz + out.z * rx * k);
      const t = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(out).normalize();
      const s = new THREE.Vector3()
        .crossVectors(out, t)
        .addScaledVector(out, (r() - 0.5) * 1.4)
        .normalize();
      const l = size * (0.7 + r() * 0.6);
      const at = (u: number, v: number): P3 => {
        const c = p
          .clone()
          .addScaledVector(t, u * l * 0.55)
          .addScaledVector(s, v * l);
        return [c.x, c.y, c.z];
      };
      // Leaves further in and further down are darker, as if in shadow.
      const shade =
        (0.55 + 0.45 * ((k - 0.72) / 0.28)) * (0.72 + 0.14 * (y + 1)) * (0.85 + r() * 0.3);
      const n: P3 = [out.x, out.y * 0.8 + 0.25, out.z];
      this.quad(
        [at(-1, 0), at(0, -1), at(1, 0), at(0, 1)],
        { surface: Surface.Leaf, color: color.clone().multiplyScalar(shade) },
        undefined,
        undefined,
        [n, n, n, n],
      );
    }
  }

  /** The finished model, moved and scaled so that `plot` becomes the unit cube at the origin. */
  geometry(plot: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  }): THREE.BufferGeometry {
    const { width, depth, height } = plot;
    const g = new THREE.BufferGeometry();
    const attribute = (list: number[], size: number) =>
      new THREE.Float32BufferAttribute(list, size);
    g.setAttribute('position', attribute(this.positions, 3));
    g.setAttribute('normal', attribute(this.normals, 3));
    g.setAttribute('color', attribute(this.colors, 3));
    g.setAttribute('surfaceUv', attribute(this.surfaceUvs, 2));
    g.setAttribute('surfaceInfo', attribute(this.infos, 4));
    g.setIndex(this.indices);
    g.translate(width / 2, 0, depth);
    g.scale(1 / width, 1 / height, 1 / depth);
    return g;
  }
}
