import { clamp } from './quarter';

// How many trains run on the Ringbahn (ADR 0037): the load of the system. Pure TypeScript, no DOM and no Three.js.

/** So many trains at most, half of them in each direction. */
export const MOST_TRAINS = 20;
/** The load at which all of them run, as a multiple of the processors. With half of them, every processor has work. */
export const MOST_LOAD = 2;
/** The load has to fall this much further, in trains, before one leaves: or it would come and go all the time. */
const SLACK = 0.3;

/** How busy the line is, from 0 to 1. */
export const trafficOf = (load: number, processors: number): number =>
  clamp(load / (MOST_LOAD * Math.max(1, processors)));

/** How many trains run with that traffic, if there are `now` some already. One is enough for any load at all. */
export function trainsFor(traffic: number, now: number): number {
  const exact = clamp(traffic) * MOST_TRAINS;
  // A tiny bit less, or 0.1 * 20 would need three.
  const wanted = Math.max(0, Math.ceil(exact - 1e-9));
  return wanted < now && exact > now - 1 - SLACK && exact > 0 ? now : wanted;
}

/** Where on the line each train of a direction starts. Whoever comes later is in the middle between others. */
const STARTS = [0, 5, 2, 7, 1, 6, 3, 8, 4, 9];

/** The direction of a train, and where on the line it starts, from 0 to 1. Others that come and go don't change it. */
export const startOf = (train: number): readonly [way: 1 | -1, at: number] => [
  train % 2 === 0 ? 1 : -1,
  (STARTS[Math.floor(train / 2) % STARTS.length] ?? 0) / STARTS.length,
];
