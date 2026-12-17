import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import type { FsStore } from '../store/fs-store';
import type { ProcessStore } from '../store/processes';
import { roomFor } from './civic-layout';
import type { Box } from './treemap';

// Where the inhabitants stand (ADR 0017): on the roof of the building with their program, or on a
// square in one of the quarters if there is no such building. Pure TypeScript, no DOM and no
// Three.js.

/** Who belongs where. All numbers are IDs of processes. */
export interface Crowd {
  /** By the row of the file they run. */
  readonly atHome: ReadonlyMap<number, readonly number[]>;
  /** Threads of the kernel. */
  readonly staff: readonly number[];
  /** The kernel doesn't tell us which program they run. */
  readonly hidden: readonly number[];
  /** Their program was deleted or replaced while they ran it. */
  readonly homeless: readonly number[];
  /** Their program is in a container, or in a folder that isn't part of the city. */
  readonly foreign: readonly number[];
}

export function sortPeople(processes: ProcessStore, files: FsStore): Crowd {
  const atHome = new Map<number, number[]>();
  const staff: number[] = [];
  const hidden: number[] = [];
  const homeless: number[] = [];
  const foreign: number[] = [];
  for (const { id, program, flags } of processes.byId.values()) {
    const home = files.indexOf(program);
    if (home !== undefined) {
      const people = atHome.get(home) ?? [];
      people.push(id);
      atHome.set(home, people);
    } else if (flags & ProcessFlags.KernelThread) {
      staff.push(id);
    } else if (flags & ProcessFlags.Hidden) {
      hidden.push(id);
    } else if (flags & ProcessFlags.ProgramDeleted) {
      homeless.push(id);
    } else {
      foreign.push(id);
    }
  }
  return { atHome, staff, hidden, homeless, foreign };
}

/** A place where people stand: on top of its box. */
export interface Square {
  /** The same for the same place every time. */
  readonly key: number | string;
  readonly box: Box;
  readonly people: readonly number[];
}

export interface Person {
  /** The ID of the process. */
  readonly id: number;
  readonly box: Box;
}

/** What to call a process among the things that one can point at, see Spot in scene/city.ts. */
const SPOT = 'process/';
export const personSpot = (id: number): string => `${SPOT}${String(id)}`;
/** The ID of the process that a spot means, or null if it is something else. */
export const processOf = (spot: number | string | null): number | null =>
  typeof spot === 'string' && spot.startsWith(SPOT) ? Number(spot.slice(SPOT.length)) : null;

/** Width of a person whose height is 1. */
export const PERSON_WIDTH = 0.45;
/** Compared with the ground one person has: the smallest and the tallest. */
const SHORTEST = 0.5;
const TALLEST = 1.5;

/** 0 for a process with up to 1 MiB of memory, 1 for one with 16 GiB. Each doubling is one step. */
export const memoryShare = (bytes: number): number =>
  Math.min(1, Math.log2(Math.max(1, bytes / 2 ** 20)) / 14);

/** Who stands where on a square, and how many it has room for. */
interface Seating {
  readonly seats: ReadonlyMap<number, number>;
  readonly capacity: number;
}

/**
 * Gives everyone a place to stand. It is kept for as long as the process runs: if people closed up
 * whenever somebody leaves, a whole square would move each time.
 */
export class PeopleLayout {
  private before = new Map<Square['key'], Seating>();

  place(squares: readonly Square[], processes: ProcessStore): Person[] {
    const now = new Map<Square['key'], Seating>();
    const result: Person[] = [];
    for (const { key, box, people } of squares) {
      const before = this.before.get(key);
      const seats = assignSeats(people, before?.seats);
      let last = 0;
      for (const seat of seats.values()) {
        last = Math.max(last, seat);
      }
      const needed = roomFor(last + 1);
      // A square that is too large for a moment moves nobody. One that stays empty shrinks.
      const kept = before?.capacity ?? 0;
      const capacity = needed > kept || needed * 2 < kept ? needed : kept;
      now.set(key, { seats, capacity });
      const columns = Math.max(1, Math.round(Math.sqrt((capacity * box.width) / box.depth)));
      const cellWidth = box.width / columns;
      const cellDepth = box.depth / Math.ceil(capacity / columns);
      const cell = Math.min(cellWidth, cellDepth);
      for (const [id, seat] of seats) {
        const memory = processes.usage(id)?.memory ?? 0;
        const height = cell * (SHORTEST + (TALLEST - SHORTEST) * memoryShare(memory));
        const width = height * PERSON_WIDTH;
        result.push({
          id,
          box: {
            x: box.x + ((seat % columns) + 0.5) * cellWidth - width / 2,
            z: box.z + (Math.floor(seat / columns) + 0.5) * cellDepth - width / 2,
            width,
            depth: width,
            base: box.base + box.height,
            height,
          },
        });
      }
    }
    this.before = now;
    return result;
  }
}

/** Everyone keeps their seat, and who is new gets the first free one. */
function assignSeats(
  people: readonly number[],
  before: ReadonlyMap<number, number> | undefined,
): Map<number, number> {
  const seats = new Map<number, number>();
  const taken = new Set<number>();
  for (const id of people) {
    const seat = before?.get(id);
    if (seat !== undefined) {
      seats.set(id, seat);
      taken.add(seat);
    }
  }
  let next = 0;
  for (const id of people) {
    if (!seats.has(id)) {
      while (taken.has(next)) {
        next += 1;
      }
      seats.set(id, next);
      next += 1;
    }
  }
  return seats;
}
