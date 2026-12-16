import type { FactStore } from './facts';
import { checkProcess, STANDINGS } from './process-check';
import type { Process, ProcessStore } from './processes';
import { USER_KINDS, userKind } from './rights';

/** A question about every inhabitant, with a few possible answers. */
export interface PeopleLens {
  readonly label: string;
  readonly categories: readonly string[];
  categoryOf(process: Process): number;
}

export const peopleLenses = (facts: FactStore): PeopleLens[] => [
  {
    label: 'Safety',
    categories: STANDINGS,
    categoryOf: (process) => checkProcess(process, facts).standing,
  },
  {
    label: 'User',
    categories: USER_KINDS,
    // Without rights it is a part of the kernel, or has just ended. Both belong to root.
    categoryOf: ({ rights }) => userKind(rights?.uids[1] ?? 0),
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
