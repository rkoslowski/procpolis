import type { FactStore } from './facts';
import { DISK_USES, diskUse, LIFE_STATES, lifeState } from './life';
import { checkProcess, STANDINGS } from './process-check';
import type { Process, ProcessStore } from './processes';
import { USER_KINDS, userKind } from './rights';
import { LOCK_LEVELS, lockLevel, lockOf } from './units';

/** A question about every inhabitant, with a few possible answers. */
export interface PeopleLens {
  readonly label: string;
  readonly categories: readonly string[];
  categoryOf(process: Process): number;
}

export const peopleLenses = (facts: FactStore, processes: ProcessStore): PeopleLens[] => [
  {
    label: 'Safety',
    categories: STANDINGS,
    categoryOf: (process) =>
      checkProcess(process, facts, { activity: processes.activity(process.id) }).standing,
  },
  {
    label: 'User',
    categories: USER_KINDS,
    // Without rights it is a part of the kernel, or has just ended. Both belong to root.
    categoryOf: ({ rights }) => userKind(rights?.uids[1] ?? 0),
  },
  {
    label: 'State',
    categories: LIFE_STATES,
    categoryOf: (process) => lifeState(process, processes),
  },
  {
    label: 'Disk use',
    categories: DISK_USES,
    categoryOf: (process) => diskUse(process, processes),
  },
  {
    label: 'Locked in by systemd',
    categories: LOCK_LEVELS,
    categoryOf: ({ cgroup }) => lockLevel(lockOf(facts, cgroup)),
  },
];

/** The answers for everyone, by process ID. */
export class PeopleView {
  private readonly answers = new Map<number, number>();

  constructor(
    readonly lens: PeopleLens,
    processes: ProcessStore,
  ) {
    for (const process of processes.byId.values()) {
      this.answers.set(process.id, lens.categoryOf(process));
    }
  }

  get counts(): number[] {
    const counts = this.lens.categories.map(() => 0);
    for (const category of this.answers.values()) {
      counts[category] = (counts[category] ?? 0) + 1;
    }
    return counts;
  }

  category(id: number): number | null {
    return this.answers.get(id) ?? null;
  }

  members(category: number): number[] {
    return [...this.answers].flatMap(([id, answer]) => (answer === category ? [id] : []));
  }
}
