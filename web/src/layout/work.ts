// Long computations in pieces, so that the picture doesn't stop while a large city is laid out.
// A generator pauses at each `yield`, and goes on where it was when it is asked again. The alternative, a Web Worker,
// would need a copy of every name first, and copying a million of them stops the picture too.

/** A computation that can pause, and ends with a T. */
export type Work<T> = Generator<undefined, T, undefined>;

/** Does all of it at once. */
export function finish<T>(work: Work<T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done === true) {
      return value;
    }
  }
}

/** Goes on for about so many milliseconds. Returns the result once there is one, or else null. */
export function proceed<T>(work: Work<T>, milliseconds: number): { readonly value: T } | null {
  const end = performance.now() + milliseconds;
  do {
    const { done, value } = work.next();
    if (done === true) {
      return { value };
    }
  } while (performance.now() < end);
  return null;
}

/** Counts small steps, and says after how many it is time for a pause. */
export class Pace {
  private count = 0;

  isDue(): boolean {
    this.count += 1;
    return this.count % 4096 === 0;
  }
}
