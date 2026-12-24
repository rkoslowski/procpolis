import type * as THREE from 'three';

// Sends as little as possible to the graphics card. Firefox in particular pays for each transfer.

/**
 * Puts `wanted` in an order in which as many as possible stay where they are in `shown`. New ones take the places of
 * those that are gone.
 */
export function keepSlots<T extends { readonly key: number }>(
  shown: readonly T[],
  wanted: readonly T[],
): T[] {
  const left = new Map(wanted.map((item) => [item.key, item]));
  const slots: (T | undefined)[] = wanted.map((_, i) => {
    const key = shown[i]?.key;
    const same = key === undefined ? undefined : left.get(key);
    if (same !== undefined) {
      left.delete(same.key);
    }
    return same;
  });
  const rest = [...left.values()].reverse();
  return slots.flatMap((item) => item ?? rest.pop() ?? []);
}

/** Writes numbers into an attribute, and has only the part sent that really changed. */
export class Writer {
  private from = Infinity;
  private to = 0;

  constructor(private readonly attribute: THREE.BufferAttribute) {}

  write(at: number, values: ArrayLike<number>): void {
    const { array } = this.attribute;
    for (let i = 0; i < values.length; i++) {
      const value = Math.fround(values[i] ?? 0);
      if (array[at + i] !== value) {
        array[at + i] = value;
        this.from = Math.min(this.from, at + i);
        this.to = Math.max(this.to, at + i + 1);
      }
    }
  }

  /** Has the changes sent with the next picture. Returns whether there are any. */
  finish(): boolean {
    if (this.from >= this.to) {
      return false;
    }
    this.attribute.addUpdateRange(this.from, this.to - this.from);
    this.attribute.needsUpdate = true;
    return true;
  }
}
