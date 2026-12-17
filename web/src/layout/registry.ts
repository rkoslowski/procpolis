import { programKey, type ProgramKey } from '../store/programs';
import { building, clamp, logarithmic, type Building, type Desk, type Section } from './quarter';

// The registry of the town hall: who was started in the last minute, and whether it went well. Pure
// TypeScript, no DOM and no Three.js.

/** A program that was started or failed in the last minute. */
export interface Registered {
  readonly key: ProgramKey;
  /** Where its file is. */
  readonly path: string;
  readonly starts: number;
  readonly failures: number;
}

const PREFIX = 'programs/';

export const programSpot = (key: ProgramKey): string =>
  `${PREFIX}${typeof key === 'number' ? '#' : ''}${String(key)}`;

/** The program that a building of the registry stands for, or null. */
export function programOf(spot: string): ProgramKey | null {
  if (!spot.startsWith(PREFIX)) {
    return null;
  }
  const key = spot.slice(PREFIX.length);
  return programKey({ program: /^#\d+$/.test(key) ? Number(key.slice(1)) : 0, path: key });
}

/** As many starts in a minute as make a building as high as it gets. */
const MOST_STARTS = 10_000;

const times = (count: number): string =>
  count === 1 ? 'once' : `${count.toLocaleString('en')} times`;

const entry = ({ key, path, starts, failures }: Registered): Building =>
  building({
    id: programSpot(key),
    name: path === '' ? 'unknown' : path.slice(path.lastIndexOf('/') + 1),
    height: 0.04 + 0.96 * logarithmic(starts, MOST_STARTS),
    // The more of them failed, the hotter.
    shade: failures === 0 ? 'good' : 0.5 + 0.5 * clamp(failures / Math.max(1, starts)),
    summary: `started ${times(starts)} in the last minute${failures === 0 ? '' : `, ${failures.toLocaleString('en')} failed`}`,
    about: path === '' ? 'Nobody could say which file it is.' : `The program ${path}.`,
    facts: [],
  });

export function registry(desk: Desk, programs: readonly Registered[]): Section {
  const watched = desk.store.number('lives', '', 'watched');
  const office =
    watched === null
      ? [] // an old recording
      : [
          building({
            id: 'lives/',
            name: watched === 1 ? 'The kernel reports' : 'Nobody reports',
            height: 0.2,
            shade: watched === 1 ? 'info' : 'quiet',
            summary: watched === 1 ? 'every start is seen' : 'short lives are not seen',
            about:
              watched === 1
                ? 'The kernel tells the collector about every program that starts and every process that ends (eBPF).'
                : 'The collector may not ask the kernel who starts and ends. Programs that run for less than half a second are missing in the city. `just sensor-up` changes that.',
            facts: desk.take('lives', ''),
          }),
        ];
  return {
    name: 'Registry',
    about:
      'Every program that was started in the last minute. Higher: more often. From yellow to red: some of them failed, which means that they ended with an error code or a signal. Many programs also say “no” that way, such as grep when it finds nothing.',
    summary:
      programs.length === 1 ? '1 program' : `${programs.length.toLocaleString('en')} programs`,
    // By name, so that they don't change places whenever one is started more often.
    buildings: [
      ...office,
      ...programs
        .map(entry)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1)),
    ],
    weight: 60,
  };
}
