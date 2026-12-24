// An ordered treemap: a rectangle, divided among weighted things that keep their order. The quarters inside of landmarks
// are laid out with it. Files have districts instead (ADR 0036). Pure TypeScript, no DOM and no Three.js.

/** Height grows with log(size), so a 1 GiB file is taller than a 1 KiB one without dwarfing it. */
export function buildingHeight(size: number): number {
  return 1 + 2 * Math.log2(1 + Math.max(0, size) / 1024);
}

/**
 * How many things there is room for: in steps of an eighth to a quarter, so that one more rarely moves the others,
 * and at most a fifth stays free. Steps of two would move them less, but leave up to half of the ground empty.
 */
export function roomFor(count: number): number {
  const step = Math.max(count > 4 ? 2 : 1, 2 ** (Math.floor(Math.log2(Math.max(1, count))) - 2));
  return Math.ceil(Math.max(1, count) / step) * step;
}

export interface Rect {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
}

/** A box, given by its corner with the smallest coordinates and its size. */
export interface Box extends Rect {
  readonly base: number;
  readonly height: number;
}

/**
 * Splits `rect` among weighted items and keeps their order: cut the list where both halves weigh
 * about the same, cut the rectangle across its longer side, repeat.
 *
 * Why not the better-known squarified treemap: it sorts by size, so one growing file could move
 * every neighbor.
 */
export function split(
  weights: readonly number[],
  from: number,
  to: number,
  rect: Rect,
  place: (item: number, rect: Rect) => void,
): void {
  if (to - from === 1) {
    place(from, rect);
    return;
  }
  let total = 0;
  for (let i = from; i < to; i++) {
    total += weights[i] ?? 0;
  }
  let cut = from + 1;
  let left = weights[from] ?? 0;
  while (cut < to - 1) {
    const withNext = left + (weights[cut] ?? 0);
    if (Math.abs(total - 2 * withNext) >= Math.abs(total - 2 * left)) {
      break;
    }
    left = withNext;
    cut += 1;
  }
  const share = left / total;
  const { x, z, width, depth } = rect;
  if (width >= depth) {
    const first = width * share;
    split(weights, from, cut, { x, z, width: first, depth }, place);
    split(weights, cut, to, { x: x + first, z, width: width - first, depth }, place);
  } else {
    const first = depth * share;
    split(weights, from, cut, { x, z, width, depth: first }, place);
    split(weights, cut, to, { x, z: z + first, width, depth: depth - first }, place);
  }
}

export interface Ray {
  readonly origin: { readonly x: number; readonly y: number; readonly z: number };
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
}

/** Distance along the ray to a box, or Infinity if it misses. */
export function hitBox(
  { x, z, width, depth, base, height }: Box,
  { origin, direction }: Ray,
): number {
  const x1 = (x - origin.x) / direction.x;
  const x2 = (x + width - origin.x) / direction.x;
  const y1 = (base - origin.y) / direction.y;
  const y2 = (base + height - origin.y) / direction.y;
  const z1 = (z - origin.z) / direction.z;
  const z2 = (z + depth - origin.z) / direction.z;
  const near = Math.max(Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2));
  const far = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2));
  return near <= far && far >= 0 ? Math.max(near, 0) : Infinity;
}
