import type { Street } from './treemap';

// Where the lamps along the streets stand. Pure TypeScript, no DOM and no Three.js.

/** From lamp to lamp, about 32 m. Neighbors stand on opposite sides. */
export const LAMP_STEP = 16;
/** How far from the asphalt, on the sidewalk. */
const ASIDE = 0.5;

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * The lamps within `reach` of a point, at most `most` of them. Those of the nearest streets come first, so what is
 * drawn costs the same in a city of any size.
 */
export function lampsOn(
  streets: readonly Street[],
  from: Point,
  reach: number,
  most: number,
): Point[] {
  const near: { readonly street: Street; readonly away: number }[] = [];
  for (const street of streets) {
    const { x, z, width, depth, base } = street;
    const away = Math.hypot(
      Math.max(x - from.x, 0, from.x - x - width),
      from.y - base,
      Math.max(z - from.z, 0, from.z - z - depth),
    );
    if (away < reach) {
      near.push({ street, away });
    }
  }
  near.sort((a, b) => a.away - b.away);
  const lamps: Point[] = [];
  for (const { street } of near) {
    const { x, z, width, depth, base } = street;
    const isAlongX = width > depth;
    const [length, across] = isAlongX ? [width, depth] : [depth, width];
    for (let n = 0; (n + 0.5) * LAMP_STEP < length; n++) {
      const along = (n + 0.5) * LAMP_STEP;
      const aside = n % 2 === 0 ? across + ASIDE : -ASIDE;
      const lamp = isAlongX
        ? { x: x + along, y: base, z: z + aside }
        : { x: x + aside, y: base, z: z + along };
      if (Math.hypot(lamp.x - from.x, lamp.y - from.y, lamp.z - from.z) < reach) {
        if (lamps.length === most) {
          return lamps;
        }
        lamps.push(lamp);
      }
    }
  }
  return lamps;
}
