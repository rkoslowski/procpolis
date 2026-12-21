import type { FileAccess } from './accesses';
import type { Denial } from './denials';
import type { Signal } from './signals';

// Which programs start, and how they end (ADR 0021). Free of DOM and Three.js.

/** A process started a program. */
export interface ProgramStart {
  /** ID of the file, or 0 if it isn't in the city. Then `path` says which one it was. */
  readonly program: number;
  readonly path: string;
  /** ID of the process that it was made from, or 0. */
  readonly parent: number;
}

/** A process ended. */
export interface ProcessExit {
  readonly program: number;
  readonly path: string;
  /** Its ID, or 0 if it never was in the city. */
  readonly process: number;
  /** As wait(2) returns it. */
  readonly status: number;
  /** In seconds. */
  readonly lasted: number;
}

/** What happened since the last frame. */
export interface Pulses {
  readonly starts: readonly ProgramStart[];
  readonly exits: readonly ProcessExit[];
  /** How many more there were. */
  readonly lost: number;
  /** What SELinux refused (ADR 0027). */
  readonly denials: readonly Denial[];
  readonly signals: readonly Signal[];
  /** How many more signals there were. */
  readonly lostSignals: number;
  /** Files that were read or written, if the sensor was asked for them. */
  readonly accesses: readonly FileAccess[];
}

/** A program: the ID of its file, or its path if that isn't in the city. */
export type ProgramKey = number | string;

export const programKey = ({ program, path }: { program: number; path: string }): ProgramKey =>
  program === 0 ? path : program;

export interface Program {
  readonly key: ProgramKey;
  starts: number;
  ends: number;
  /** Ends with a signal, or with another code than 0. */
  failures: number;
  lastExit: ProcessExit | null;
  /** The process that started it last, or 0. */
  lastParent: number;
  /** Starts and failures of the last minute, one entry per second in which there were any. */
  recent: { second: number; starts: number; failures: number }[];
}

/** The signal that ended it, or 0. */
export const signalOf = (status: number): number => status & 0x7f;
export const exitCodeOf = (status: number): number => (status >> 8) & 0xff;
/** Many programs also say "no" that way, such as grep when it finds nothing. */
export const isFailure = ({ status }: ProcessExit): boolean => status !== 0;

const MINUTE = 60;
/** A build can make any number of programs, start them once and delete them. */
const MAX_PROGRAMS = 5000;

/** Counts since the page was opened. */
export class ProgramStore {
  private readonly programs = new Map<ProgramKey, Program>();
  starts = 0;
  lost = 0;

  /** `now` is in seconds, from any clock that only goes forward. */
  apply({ starts, exits, lost }: Pulses, now: number): void {
    this.starts += starts.length;
    this.lost += lost;
    for (const start of starts) {
      const program = this.touch(programKey(start), now);
      program.starts += 1;
      program.lastParent = start.parent;
      this.second(program, now).starts += 1;
    }
    for (const exit of exits) {
      const program = this.touch(programKey(exit), now);
      program.ends += 1;
      program.lastExit = exit;
      if (isFailure(exit)) {
        program.failures += 1;
        this.second(program, now).failures += 1;
      }
    }
  }

  clear(): void {
    this.programs.clear();
    this.starts = 0;
    this.lost = 0;
  }

  get(key: ProgramKey): Program | undefined {
    return this.programs.get(key);
  }

  /** Starts and failures of one program in the last minute. */
  lastMinute(program: Program, now: number): { starts: number; failures: number } {
    const from = Math.floor(now) - MINUTE;
    let starts = 0;
    let failures = 0;
    for (const entry of program.recent) {
      if (entry.second > from) {
        starts += entry.starts;
        failures += entry.failures;
      }
    }
    return { starts, failures };
  }

  /** Whoever started or failed in the last minute, most starts first. */
  busiest(now: number, limit: number): { program: Program; starts: number; failures: number }[] {
    return [...this.programs.values()]
      .map((program) => ({ program, ...this.lastMinute(program, now) }))
      .filter(({ starts, failures }) => starts + failures > 0)
      .sort((a, b) => b.starts - a.starts || b.failures - a.failures)
      .slice(0, limit);
  }

  /** The program, as the one that was used last. */
  private touch(key: ProgramKey, now: number): Program {
    const program = this.programs.get(key) ?? {
      key,
      starts: 0,
      ends: 0,
      failures: 0,
      lastExit: null,
      lastParent: 0,
      recent: [],
    };
    // A map keeps the order in which its keys were added. So the first one is the one to forget.
    this.programs.delete(key);
    this.programs.set(key, program);
    if (this.programs.size > MAX_PROGRAMS) {
      for (const oldest of this.programs.keys()) {
        this.programs.delete(oldest);
        break;
      }
    }
    const from = Math.floor(now) - MINUTE;
    if ((program.recent[0]?.second ?? now) <= from) {
      program.recent = program.recent.filter(({ second }) => second > from);
    }
    return program;
  }

  private second({ recent }: Program, now: number): { starts: number; failures: number } {
    const second = Math.floor(now);
    const last = recent.at(-1);
    if (last?.second === second) {
      return last;
    }
    const entry = { second, starts: 0, failures: 0 };
    recent.push(entry);
    return entry;
  }
}
