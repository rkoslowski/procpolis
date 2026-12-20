import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { compoundIdOf } from '../store/compounds';
import type { FsStore } from '../store/fs-store';
import type { Process, ProcessStore } from '../store/processes';

// Where processes belong (ADR 0017, ADR 0023): to the building of their program, or to a block in
// one of the quarters if there is no such building. Pure TypeScript, no DOM and no Three.js.

/** The blocks for those without a building. */
export const BLOCKS = {
  /** Threads of the kernel. */
  staff: 'staff/',
  /** The kernel doesn't tell us which program they run. */
  hidden: 'guests/hidden',
  /** Their program was deleted or replaced while they ran it. */
  homeless: 'guests/deleted',
  /** Their program is in a folder that isn't part of the city, or in a container it doesn't know. */
  foreign: 'guests/elsewhere',
} as const;

/** The row of a file, the ID of a block, or the building of a compound ("containers/<id>"). */
export type Home = number | string;

export function homeOf({ program, flags, cgroup }: Process, files: FsStore): Home {
  const row = files.indexOf(program);
  if (row !== undefined) {
    return row;
  }
  if (flags & ProcessFlags.KernelThread) {
    return BLOCKS.staff;
  }
  const compound = compoundIdOf(cgroup);
  if (compound !== null) {
    return compound;
  }
  if (flags & ProcessFlags.Hidden) {
    return BLOCKS.hidden;
  }
  return flags & ProcessFlags.ProgramDeleted ? BLOCKS.homeless : BLOCKS.foreign;
}

/** Who belongs where, as IDs of processes. */
export type Crowd = ReadonlyMap<Home, readonly number[]>;

export function sortPeople(processes: ProcessStore, files: FsStore): Crowd {
  const crowd = new Map<Home, number[]>();
  for (const process of processes.byId.values()) {
    const home = homeOf(process, files);
    const people = crowd.get(home) ?? [];
    people.push(process.id);
    crowd.set(home, people);
  }
  return crowd;
}

/** What to call a process among the things that one can select, see Spot in scene/city.ts. */
const SPOT = 'process/';
export const personSpot = (id: number): string => `${SPOT}${String(id)}`;
/** The ID of the process that a spot means, or null if it is something else. */
export const processOf = (spot: number | string | null): number | null =>
  typeof spot === 'string' && spot.startsWith(SPOT) ? Number(spot.slice(SPOT.length)) : null;

/** 0 for a process with up to 1 MiB of memory, 1 for one with 16 GiB. Each doubling is one step. */
export const memoryShare = (bytes: number): number =>
  Math.min(1, Math.log2(Math.max(1, bytes / 2 ** 20)) / 14);
