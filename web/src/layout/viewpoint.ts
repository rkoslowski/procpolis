import type { Ray } from './treemap';

/** Up from the ground, in degrees: rather low than high, because figures are seen best from the side. */
const HEIGHTS = [28, 42, 56, 70];
/** Turned away from where the camera is now, in degrees: rather a little than a lot. */
const TURNS = [0, 20, -20, 45, -45, 70, -70, 90, -90, 120, -120, 150, -150, 180];

type Point = Ray['origin'];

/**
 * From which direction something can be seen from `distance` away without a house in between. `isBlocked` says
 * whether one stands in the way of a ray before that distance, and `from` is the direction of the camera now.
 */
export function clearView(
  at: Point,
  from: Point,
  distance: number,
  isBlocked: (ray: Ray, distance: number) => boolean,
): Point {
  const now = Math.atan2(from.x, from.z);
  const radians = Math.PI / 180;
  for (const height of HEIGHTS) {
    for (const turn of TURNS) {
      const flat = Math.cos(height * radians);
      const direction = {
        x: flat * Math.sin(now + turn * radians),
        y: Math.sin(height * radians),
        z: flat * Math.cos(now + turn * radians),
      };
      if (!isBlocked({ origin: at, direction }, distance)) {
        return direction;
      }
    }
  }
  return { x: 0, y: 1, z: 1e-3 }; // from above there is always a view
}
