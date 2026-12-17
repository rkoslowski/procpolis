import type { FactStore } from './facts';
import type { ProcessStore } from './processes';

// Who has locked which files. Free of DOM and Three.js.

const LOCKS = 'file locks';

/** The paths. Where the collector couldn't find one, it is the number of an inode. */
export const lockedFiles = (facts: FactStore): string[] => facts.items(LOCKS);

/** IDs of the processes that hold a lock on a file or wait for one. */
export const holdersOf = (path: string, facts: FactStore, processes: ProcessStore): number[] =>
  facts
    .facts(LOCKS, path)
    .filter(({ key }) => key !== 'kind')
    .flatMap(({ value }) => String(value).split(', '))
    .flatMap((pid) => processes.withPid(Number(pid))?.id ?? []);
