// How much work goes into each picture. Free of DOM and Three.js.

export interface Quality {
  /** The canvas gets no more pixels than that, if it isn't smaller than `leastRatio` allows. */
  readonly pixels: number;
  /** Pixels of the canvas for each one of the page, at least. */
  readonly leastRatio: number;
  readonly hasShadows: boolean;
  /** A building gets a model once it is about this large on screen, in pixels, … */
  readonly simpleFrom: number;
  /** … and the detailed one from here. */
  readonly detailedFrom: number;
  /** Triangles per level and frame. The nearest come first, and what doesn't fit stays simpler. */
  readonly simpleBudget: number;
  readonly detailedBudget: number;
}

export const FULL: Quality = {
  pixels: Infinity,
  leastRatio: 1,
  hasShadows: true,
  simpleFrom: 16,
  detailedFrom: 120,
  simpleBudget: 1_100_000,
  detailedBudget: 1_500_000,
};

/** For phones and weak graphics cards: about a third of the work. The city and what it says stay the same. */
export const SIMPLE: Quality = {
  pixels: 1_000_000,
  leastRatio: 0.75,
  hasShadows: false,
  simpleFrom: 28,
  detailedFrom: 260,
  simpleBudget: 300_000,
  detailedBudget: 300_000,
};

/** On sharper screens than that, nobody sees the difference. */
const MOST_RATIO = 2;

/** How many pixels the canvas gets for each one of the page. */
export function ratioFor(quality: Quality, width: number, height: number, screen: number): number {
  const fitting = Math.sqrt(quality.pixels / Math.max(1, width * height));
  const most = Math.min(screen, MOST_RATIO);
  return Math.min(most, Math.max(fitting, Math.min(most, quality.leastRatio)));
}

/** Below 25 pictures per second, moving around is no fun. */
const SLOW_MS = 40;
/** So many pictures are compared. A new city or another program makes only a few of them late. */
const PICTURES = 90;
/** Or fewer, if they take so long together. */
const LONG_MS = 6000;
const LEAST_PICTURES = 5;
/** After such a pause, the page was hidden or the computer slept. */
const PAUSE_MS = 4000;

/** Finds out whether this computer is too slow for full quality. */
export class Pictures {
  private times: number[] = [];
  private sum = 0;
  private last: number | null = null;

  /** Notes that a picture was drawn, right after the one before. Returns whether most of the last ones were slow. */
  add(now: number): boolean {
    const time = this.last === null ? PAUSE_MS : now - this.last;
    this.last = now;
    if (time >= PAUSE_MS) {
      return false;
    }
    this.times.push(time);
    this.sum += time;
    const { length } = this.times;
    if (length < PICTURES && (length < LEAST_PICTURES || this.sum < LONG_MS)) {
      return false;
    }
    const middle = this.times.sort((a, b) => a - b)[Math.floor(length / 2)] ?? 0;
    this.times = [];
    this.sum = 0;
    return middle > SLOW_MS;
  }

  /** The next picture doesn't follow the one before right away. */
  pause(): void {
    this.last = null;
  }
}
