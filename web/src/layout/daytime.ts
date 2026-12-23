// Where the sun stands at an hour, and how much light is left. Pure TypeScript, no DOM and no Three.js.

export type Direction = readonly [x: number, y: number, z: number];

/** An afternoon in spring: the sun stands in the southwest, so fronts are lit and cast long shadows. */
export const AFTERNOON = 15;
const AFTERNOON_SUN: Direction = [-0.52, 0.62, 0.6];
/** High in the southeast, all night. */
const MOON: Direction = [0.5, 0.7, 0.5];

/** shortcut: every day is as long as one in late April; ask for a place and a date when that matters. */
const SUNRISE = 6;
const SUNSET = 20;

export interface Daytime {
  /** Where the light comes from, with a length of 1: the sun, or the moon once the sun is gone. */
  readonly from: Direction;
  /** Where the sun is. Below 0 in y, it is under the horizon. */
  readonly sun: Direction;
  readonly isNight: boolean;
  /** How bright the light in `from` is, from 0 to 1 of what sun or moon can give. */
  readonly strength: number;
  /** 1 by day, 0 at night. */
  readonly day: number;
  /** 1 while the sun is at the horizon, 0 when it is high. */
  readonly low: number;
}

const unit = ([x, y, z]: Direction): Direction => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

export const smoothstep = (from: number, to: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

const angleAt = (hour: number): number => ((hour - SUNRISE) / (SUNSET - SUNRISE)) * Math.PI;

export function daytimeAt(hour: number): Daytime {
  // From the east over the south to the west, on the circle that leads through the sun of the afternoon.
  const angle = angleAt(((hour % 24) + 24) % 24);
  const [x, y, z] = AFTERNOON_SUN;
  const at = angleAt(AFTERNOON);
  const sun = unit([
    (x * Math.cos(angle)) / Math.cos(at),
    (y * Math.sin(angle)) / Math.sin(at),
    (z * Math.sin(angle)) / Math.sin(at),
  ]);
  const height = sun[1];
  const isNight = height < -0.03;
  return {
    from: isNight ? unit(MOON) : sun,
    sun,
    isNight,
    strength: isNight ? smoothstep(-0.03, -0.25, height) : smoothstep(-0.03, 0.2, height),
    day: smoothstep(-0.2, 0.12, height),
    low: 1 - smoothstep(0.05, 0.5, height),
  };
}
