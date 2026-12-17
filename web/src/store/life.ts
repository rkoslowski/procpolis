import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import type { Process, ProcessStore } from './processes';

// What processes are doing, and who they belong to. Free of DOM and Three.js.

/** The name of a terminal in /dev, from the number that the kernel gives devices. Null for 0. */
export function terminalName(device: number): string | null {
  if (device === 0) {
    return null;
  }
  const major = (device >>> 8) & 0xfff;
  const minor = (device & 0xff) | ((device >>> 12) & 0xfff00);
  if (major >= 136 && major <= 143) {
    return `pts/${String((major - 136) * 256 + minor)}`; // a window, or a login from elsewhere
  }
  if (major === 4) {
    return minor < 64 ? `tty${String(minor)}` : `ttyS${String(minor - 64)}`;
  }
  return `terminal ${String(major)}:${String(minor)}`;
}

/**
 * Whether the process outlived the one that began its session, such as the shell it was started in.
 * A session has the PID of that process for a name, and the kernel gives its orphans to another parent.
 */
export const isLeftBehind = ({ session }: Process, processes: ProcessStore): boolean =>
  session !== 0 && processes.withPid(session) === undefined;

export const LIFE_STATES = [
  'Ended, but not buried (zombie)',
  'Stopped',
  'Waiting for a device',
  'Running',
  'Left behind by its session',
  'Waiting for something to do',
] as const;

/** The place in LIFE_STATES. */
export function lifeState(process: Process, processes: ProcessStore): number {
  switch (processes.usage(process.id)?.state) {
    case 'Z':
    case 'X':
      return 0;
    case 'T':
    case 't':
      return 1;
    case 'D':
      return 2;
    case 'R':
      return 3;
    default:
      return isLeftBehind(process, processes) ? 4 : 5;
  }
}

export const DISK_USES = [
  'More than 10 MiB per second',
  'More than 100 KiB per second',
  'Less than that',
  'Nothing right now',
  'Can’t be seen',
] as const;

/** How much a process reads and writes. The place in DISK_USES. */
export function diskUse(process: Process, processes: ProcessStore): number {
  const activity = processes.activity(process.id);
  if (process.flags & ProcessFlags.KernelThread || (activity?.read ?? null) === null) {
    return 4;
  }
  const { read, written } = processes.pace(process.id) ?? { read: 0, written: 0 };
  const limits = [10 * 2 ** 20, 100 * 2 ** 10, 0];
  const place = limits.findIndex((limit) => read + written > limit);
  return place < 0 ? 3 : place;
}

export interface SharedMemory {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly people: readonly number[];
}

/** Memory without a file that several processes have open, by the number of its inode. */
export function findSharedMemory(processes: ProcessStore): SharedMemory[] {
  const pieces = new Map<bigint, { name: string; size: number; people: number[] }>();
  for (const { id } of processes.byId.values()) {
    for (const { inode, name, size } of processes.activity(id)?.memory ?? []) {
      const piece = pieces.get(inode) ?? { name, size, people: [] };
      piece.people.push(id);
      pieces.set(inode, piece);
    }
  }
  return [...pieces].flatMap(([inode, piece]) =>
    piece.people.length > 1 ? [{ id: `shared memory/${String(inode)}`, ...piece }] : [],
  );
}
