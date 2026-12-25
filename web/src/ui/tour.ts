import { displayName } from '../sanitize/name';
import type { Network } from './network';

// A short tour past the most important landmarks. Pure TypeScript, no DOM.

export interface Stop {
  /** The place to fly to, or null for the whole city. */
  readonly id: string | null;
  readonly name: string;
  readonly text: string;
}

/** The place of the load, which is the Ringbahn. */
const LOAD = 'load/';

/** First the bank in the north from west to east, then back in the south, so that no flight is long. */
const STOPS: readonly Stop[] = [
  {
    id: null,
    name: 'A Linux system as a city',
    text: 'Each house is a file, and each district a folder. Windows are lit while a program runs.',
  },
  {
    id: 'quarter/Power station',
    name: 'Power station',
    text: 'The processors. The faster they run, the faster the turbines turn.',
  },
  {
    id: 'quarter/Reichstag',
    name: 'Reichstag',
    text: 'The kernel. Every program has to ask it for files, memory and the network.',
  },
  {
    id: 'quarter/TV Tower',
    name: 'TV Tower',
    text: 'The temperatures and the fans.',
  },
  {
    id: 'quarter/Town hall',
    name: 'Town hall',
    text: 'Services and apps have their towers here. A burnt-out house is a program that crashed.',
  },
  {
    id: 'quarter/City gates',
    name: 'City gates',
    text: 'The network. Every connection to the outside goes through one of these gates.',
  },
  {
    id: 'quarter/Gasometer',
    name: 'Gasometer',
    text: 'The memory. The more of it is in use, the fuller the gas holder.',
  },
  {
    id: LOAD,
    name: 'Ringbahn',
    text: 'The load. The more work is waiting for the processors, the more trains run.',
  },
];

/** The stops that this city has. A virtual machine, for example, may have no temperatures. */
export function planTour(has: (id: string) => boolean): readonly Stop[] {
  return STOPS.filter(({ id }) => id === null || has(id));
}

/** What the place of a stop says right now, or '' if nothing. `load` is that of the system. Safe to display. */
export function valueAt({ id }: Stop, { north, south }: Network, load: string | null): string {
  if (id === LOAD) {
    return load === null ? '' : `Load ${displayName(load, 40)}`;
  }
  return [...north, ...south].find((station) => station.id === id)?.value ?? '';
}
