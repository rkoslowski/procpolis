// The winding path along which the plots of a half of the city lie (ADR 0036). Whatever is close on the path is close on
// the ground, so each piece of it makes a compact district. It consists of blocks of 8 x 8 plots, in each of which it is a
// Hilbert curve. The blocks follow a larger Hilbert curve, but only inside of the city: where that would lead out of it and
// come back somewhere else, the path goes along the edge instead (ADR 0037). Free of DOM and Three.js.

/** The side of a block, in plots. */
export const BLOCK_SIDE = 8;
const BLOCK_STEPS = BLOCK_SIDE * BLOCK_SIDE;

/** No plot: beyond the edge of the path. */
export const NOWHERE = -1;

/** The columns and lines of a Hilbert curve in a square with sides of 2 ** bits. From (0, 0) to (side - 1, 0). */
function hilbert(bits: number): { readonly columns: Uint16Array; readonly lines: Uint16Array } {
  const count = 4 ** bits;
  const columns = new Uint16Array(count);
  const lines = new Uint16Array(count);
  // Four copies of the smaller square, turned so that each begins next to where the one before ended.
  for (let side = 1; side < 2 ** bits; side *= 2) {
    const quarter = side * side;
    for (let i = quarter - 1; i >= 0; i--) {
      const [x, y] = [columns[i] ?? 0, lines[i] ?? 0];
      columns[i + quarter] = x;
      lines[i + quarter] = y + side;
      columns[i + 2 * quarter] = x + side;
      lines[i + 2 * quarter] = y + side;
      columns[i + 3 * quarter] = 2 * side - 1 - y;
      lines[i + 3 * quarter] = side - 1 - x;
      columns[i] = y;
      lines[i] = x;
    }
  }
  return { columns, lines };
}

/**
 * The ways through a block. A way begins in one corner and ends in one of the two next to it. Its number: 1 if it begins
 * on the right, 2 if it begins at the far side, 4 if it ends in another line instead of another column.
 */
const WAYS = (() => {
  const { columns, lines } = hilbert(3);
  const all = 8 * BLOCK_STEPS;
  const ways = {
    columns: new Uint8Array(all),
    lines: new Uint8Array(all),
    /** The step at each plot, line by line. */
    steps: new Uint8Array(all),
  };
  for (let way = 0; way < 8; way++) {
    for (let i = 0; i < BLOCK_STEPS; i++) {
      let [x, y] = [columns[i] ?? 0, lines[i] ?? 0];
      if ((way & 4) !== 0) [x, y] = [y, x];
      if ((way & 1) !== 0) x = BLOCK_SIDE - 1 - x;
      if ((way & 2) !== 0) y = BLOCK_SIDE - 1 - y;
      ways.columns[way * BLOCK_STEPS + i] = x;
      ways.lines[way * BLOCK_STEPS + i] = y;
      ways.steps[way * BLOCK_STEPS + y * BLOCK_SIDE + x] = i;
    }
  }
  return ways;
})();

/** A path through blocks, in the order of the list. If each is beside the one before, the path never jumps. */
export class Path {
  /** How many plots the ground is wide and deep. */
  readonly columns: number;
  readonly lines: number;
  readonly steps: number;
  /** For each block its number on the ground, line by line, and the way through it. */
  private readonly places: Int32Array;
  private readonly ways: Uint8Array;
  /** For each place on the ground the block that is there, or NOWHERE. */
  private readonly blocks: Int32Array;

  /** `wide` and `deep`: the ground in blocks. `route`: the places of the blocks, line by line. */
  constructor(
    readonly wide: number,
    deep: number,
    route: readonly number[],
  ) {
    this.columns = wide * BLOCK_SIDE;
    this.lines = deep * BLOCK_SIDE;
    this.steps = route.length * BLOCK_STEPS;
    this.places = Int32Array.from(route);
    this.ways = new Uint8Array(route.length);
    this.blocks = new Int32Array(wide * deep).fill(NOWHERE);
    let [right, far] = [0, 0];
    route.forEach((place, i) => {
      this.blocks[place] = i;
      const next = route[i + 1] ?? place + 1;
      const isInLine = Math.floor(next / wide) === Math.floor(place / wide);
      const towards = next > place ? 1 : 0;
      // It has to end on the side of the next block, in a corner next to the one where it began.
      const [from, across] = isInLine ? [right, far] : [far, right];
      const isStraight = from !== towards;
      this.ways[i] = right | (far << 1) | (isStraight === isInLine ? 0 : 4);
      const end = isStraight ? across : 1 - across;
      [right, far] = isInLine ? [1 - towards, end] : [end, 1 - towards];
    });
  }

  columnOf(step: number): number {
    const block = step >> 6;
    const place = this.places[block] ?? 0;
    const inside = WAYS.columns[((this.ways[block] ?? 0) << 6) | (step & 63)] ?? 0;
    return (place % this.wide) * BLOCK_SIDE + inside;
  }

  lineOf(step: number): number {
    const block = step >> 6;
    const place = this.places[block] ?? 0;
    const inside = WAYS.lines[((this.ways[block] ?? 0) << 6) | (step & 63)] ?? 0;
    return Math.floor(place / this.wide) * BLOCK_SIDE + inside;
  }

  /** The step at a plot, or NOWHERE. */
  stepAt(column: number, line: number): number {
    if (column < 0 || line < 0 || column >= this.columns || line >= this.lines) {
      return NOWHERE;
    }
    const block = this.blocks[(line >> 3) * this.wide + (column >> 3)] ?? NOWHERE;
    if (block === NOWHERE) {
      return NOWHERE;
    }
    const inside = ((line & 7) << 3) | (column & 7);
    return (block << 6) | (WAYS.steps[((this.ways[block] ?? 0) << 6) | inside] ?? 0);
  }
}

/** What a block of the ground is to the city. */
export const Area = {
  /** Water, or the other side of the river. */
  Closed: 0,
  /** Outside of the city, but the path may lead through it if it has to. */
  Open: 1,
  /** The path should lead through it, but doesn't have to: the bank of the river. */
  Edge: 2,
  City: 3,
} as const;
export type Area = (typeof Area)[keyof typeof Area];

/**
 * The order of the blocks: the places of all that belong to the city, line by line, and of those that are needed to get
 * from one to the next. So the path only jumps where there is no way at all.
 */
export function routeThrough(wide: number, deep: number, areas: Uint8Array): number[] {
  let bits = 0;
  while (2 ** bits < deep) {
    bits += 1;
  }
  const side = 2 ** bits;
  const curve = hilbert(bits);
  const next = new Int32Array(areas.length).fill(NOWHERE);
  const before = new Int32Array(areas.length).fill(NOWHERE);
  const isTaken = new Uint8Array(areas.length);
  const joins: { readonly from: number; readonly to: number; readonly skipped: number }[] = [];
  let [first, last] = [NOWHERE, NOWHERE];
  let skipped = 0;
  for (let square = 0; square * side < wide; square++) {
    for (let i = 0; i < side * side; i++) {
      const column = square * side + (curve.columns[i] ?? 0);
      const line = curve.lines[i] ?? 0;
      const place = line * wide + column;
      if (column >= wide || line >= deep || areas[place] !== Area.City) {
        skipped += 1;
        continue;
      }
      if (last === NOWHERE) {
        first = place;
      } else {
        next[last] = place;
        before[place] = last;
        if (!isBeside(wide, last, place)) {
          joins.push({ from: last, to: place, skipped });
        }
      }
      isTaken[place] = 1;
      last = place;
      skipped = 0;
    }
  }
  const besides = (place: number): number[] => {
    const column = place % wide;
    return [
      ...(column > 0 ? [place - 1] : []),
      ...(column < wide - 1 ? [place + 1] : []),
      ...(place >= wide ? [place - wide] : []),
      ...(place + wide < areas.length ? [place + wide] : []),
    ];
  };
  // Short detours first: the long ones lead around them.
  const came = new Int32Array(areas.length).fill(NOWHERE);
  for (const { from, to } of joins.sort((a, b) => a.skipped - b.skipped)) {
    const seen = [from];
    came[from] = from;
    for (const place of seen) {
      for (const other of besides(place)) {
        const isFree = isTaken[other] === 0 && areas[other] !== Area.Closed;
        if (came[other] === NOWHERE && (isFree || other === to)) {
          came[other] = place;
          seen.push(other); // for-of visits what is appended
        }
      }
      if (came[to] !== NOWHERE) {
        break;
      }
    }
    for (let at = to; came[to] !== NOWHERE && at !== from; at = came[at] ?? from) {
      const previous = came[at] ?? from;
      next[previous] = at;
      before[at] = previous;
      isTaken[at] = 1;
    }
    for (const place of seen) {
      came[place] = NOWHERE;
    }
  }
  // Two free blocks beside two that follow each other can be visited in between.
  const free: number[] = [];
  areas.forEach((area, place) => {
    if (area >= Area.Edge && isTaken[place] === 0) {
      free.push(place);
    }
  });
  for (let isDone = false; !isDone;) {
    isDone = true;
    for (const place of free) {
      if (isTaken[place] === 1) {
        continue;
      }
      for (const a of besides(place)) {
        if (isTaken[a] === 0) {
          continue;
        }
        const b = [next[a] ?? NOWHERE, before[a] ?? NOWHERE].find((other) => {
          const twin = place + other - a;
          return (
            other !== NOWHERE &&
            isBeside(wide, a, other) &&
            isBeside(wide, place, twin) &&
            isBeside(wide, other, twin) &&
            isTaken[twin] === 0 &&
            (areas[twin] ?? 0) >= Area.Edge
          );
        });
        if (b === undefined) {
          continue;
        }
        const twin = place + b - a;
        const order = next[a] === b ? [a, place, twin, b] : [b, twin, place, a];
        for (let i = 0; i < 3; i++) {
          next[order[i] ?? 0] = order[i + 1] ?? 0;
          before[order[i + 1] ?? 0] = order[i] ?? 0;
        }
        isTaken[place] = 1;
        isTaken[twin] = 1;
        isDone = false;
        break;
      }
    }
  }
  const route: number[] = [];
  for (let at = first; at !== NOWHERE; at = next[at] ?? NOWHERE) {
    route.push(at);
  }
  return route;
}

const isBeside = (wide: number, a: number, b: number): boolean =>
  Math.abs((a % wide) - (b % wide)) + Math.abs(Math.floor(a / wide) - Math.floor(b / wide)) === 1;
