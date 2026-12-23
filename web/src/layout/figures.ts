import { isLeftBehind } from '../store/life';
import type { Activity, Process, ProcessStore } from '../store/processes';
import type { FsStore } from '../store/fs-store';
import type { SocketStore } from '../store/sockets';
import { homeOf, memoryShare, type Home } from './people';
import type { Rect } from './treemap';

// Every process as a small figure on the sidewalk around its home (docs/visual-design.md, "Inhabitants").
// Pure TypeScript, no DOM and no Three.js.

/** Walks: it works. Sits: it waits for something to do. Stands: it can't go on. */
export type Pose = 'walks' | 'sits' | 'stands';

export interface Figure {
  readonly id: number;
  readonly home: Home;
  readonly pose: Pose;
  /** Meters per second, 0 unless it walks. */
  readonly speed: number;
  /** How tall it is, compared with an ordinary person: by its memory. */
  readonly size: number;
  /** Uninterruptible sleep: it waits for a device, and nobody can wake it. */
  readonly isStuck: boolean;
  /** A zombie, or left behind by its session: gray and see-through. */
  readonly isGhost: boolean;
  /** It reads from or writes to a disk. */
  readonly carries: boolean;
  /** It sends or receives over TCP. */
  readonly talks: boolean;
}

/** From this load on, a process works: a hundredth of a processor. */
const WORKS = 0.01;
/** Walking pace, and what a process adds that keeps a whole processor busy. */
const STROLL = 0.6;
const RUN = 2.8;
const SHORTEST = 0.8;
const TALLEST = 1.5;

function poseOf(state: string, load: number): Pose {
  if (state === 'D' || state === 'T' || state === 't' || state === 'Z' || state === 'X') {
    return 'stands';
  }
  return state === 'R' || load >= WORKS ? 'walks' : 'sits';
}

const talks = (activity: Activity | undefined, busy: ReadonlyMap<bigint, unknown>): boolean =>
  activity?.sockets.some((inode) => busy.has(inode)) ?? false;

/** `now` is in seconds, on the clock of the socket store. */
export function figuresOf(
  processes: ProcessStore,
  files: FsStore,
  sockets: SocketStore,
  now: number,
): Figure[] {
  const busy = sockets.traffic(now);
  return [...processes.byId.values()].map((process: Process): Figure => {
    const { id } = process;
    const { state = 'S', memory = 0 } = processes.usage(id) ?? {};
    const load = processes.load(id) ?? 0;
    const pose = poseOf(state, load);
    const { read = 0, written = 0 } = processes.pace(id) ?? {};
    return {
      id,
      home: homeOf(process, files),
      pose,
      speed: pose === 'walks' ? STROLL + RUN * Math.min(1, load) : 0,
      size: SHORTEST + (TALLEST - SHORTEST) * memoryShare(memory),
      isStuck: state === 'D',
      isGhost: state === 'Z' || state === 'X' || isLeftBehind(process, processes),
      carries: read + written > 0,
      talks: talks(processes.activity(id), busy),
    };
  });
}

/** A place on the sidewalk, and where one looks who walks there: 0 is to the front, along z. */
export interface Step {
  readonly x: number;
  readonly z: number;
  readonly ahead: number;
}

export const lapLength = ({ width, depth }: Rect, away: number): number =>
  2 * (width + depth) + 8 * away;

/**
 * Where someone is who has walked `way` along the walls of a house, `away` from them. Starts at the front left
 * and goes to the right first, so that 0 to `width` is in front of the house.
 */
export function stepAt({ x, z, width, depth }: Rect, away: number, way: number): Step {
  const wide = width + 2 * away;
  const deep = depth + 2 * away;
  const lap = lapLength({ x, z, width, depth }, away);
  const left = x - away;
  const back = z - away;
  let rest = ((way % lap) + lap) % lap;
  if (rest < wide) {
    return { x: left + rest, z: back + deep, ahead: Math.PI / 2 };
  }
  rest -= wide;
  if (rest < deep) {
    return { x: left + wide, z: back + deep - rest, ahead: Math.PI };
  }
  rest -= deep;
  if (rest < wide) {
    return { x: left + wide - rest, z: back, ahead: -Math.PI / 2 };
  }
  return { x: left, z: back + rest - wide, ahead: 0 };
}

/**
 * Where someone starts: spread over the front first, as seen by who comes from there, then all the way around.
 * The golden ratio spreads any number of them, and nobody has to move for a new one.
 */
export function startOf(id: number, width: number, lap: number, isCrowd: boolean): number {
  return ((id * 0.618034) % 1) * (isCrowd ? lap : width);
}
