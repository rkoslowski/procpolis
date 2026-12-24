// The winding path along which the plots of a half of the city lie: a Hilbert curve (ADR 0036). Whatever is close on
// the path is close on the ground, so each piece of it makes a compact district. The alternative, going line by line,
// would make every folder a thin strip. Free of DOM and Three.js.

/** A square of the path, `side` plots wide. It starts in the corner at (0, 0) and ends at (side - 1, 0). */
interface Square {
  readonly columns: Uint16Array;
  readonly lines: Uint16Array;
  /** The step at each plot, line by line. */
  readonly steps: Int32Array;
}

const squares = new Map<number, Square>();

/** `bits`: the side is 2 ** bits. Both halves of the city and all of their squares share one. */
function squareOf(bits: number): Square {
  const known = squares.get(bits);
  if (known !== undefined) {
    return known;
  }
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
  const steps = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    steps[((lines[i] ?? 0) << bits) | (columns[i] ?? 0)] = i;
  }
  const square = { columns, lines, steps };
  squares.set(bits, square);
  return square;
}

/** No plot: beyond the edge of the path. */
export const NOWHERE = -1;

/** Squares next to each other, as many as are needed. The path goes on from one to the next. */
export class Path {
  readonly side: number;
  private readonly square: Square;
  private readonly mask: number;

  constructor(readonly bits: number) {
    this.side = 2 ** bits;
    this.mask = 4 ** bits - 1;
    this.square = squareOf(bits);
  }

  columnOf(step: number): number {
    return ((step >> (2 * this.bits)) << this.bits) + (this.square.columns[step & this.mask] ?? 0);
  }

  lineOf(step: number): number {
    return this.square.lines[step & this.mask] ?? 0;
  }

  /** The step at a plot, or NOWHERE. */
  stepAt(column: number, line: number): number {
    const { bits, side } = this;
    if (column < 0 || line < 0 || line >= side) {
      return NOWHERE;
    }
    const inside = this.square.steps[(line << bits) | (column & (side - 1))] ?? 0;
    return ((column >> bits) << (2 * bits)) + inside;
  }
}
