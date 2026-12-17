import {
  building,
  logarithmic,
  perSecond,
  type Building,
  type Desk,
  type Section,
} from './quarter';

// The gates of the citadel: system calls, by what they are for (ADR 0022). Pure TypeScript, no DOM
// and no Three.js.

const GROUP = 'system calls';

/** All kinds that the sensor knows, so that every gate keeps its place from the start. */
const KINDS: Readonly<Record<string, string>> = {
  files: 'Programs open, list, rename and delete files here, and ask about them.',
  data: 'Programs read and write here. Also through pipes and the network, which look like files.',
  waiting: 'Programs wait here until something happens, or until another thread is done.',
  memory: 'Programs get more memory here, and give it back.',
  processes: 'Programs start others here, and end.',
  signals: 'Programs tell each other here to stop, to end or to look up.',
  network: 'Programs talk to others here, on this computer or far away.',
  rights: 'Programs ask here who they are, and give up rights.',
  time: 'Timers and clocks. Asking for the time alone hardly ever needs the kernel.',
  system: 'The system itself: mounts, modules, random numbers.',
  '32-bit programs': 'Old programs have a gate of their own. Nobody sorts their calls by kind.',
  other: 'Calls that Procpolis doesn’t know.',
};

/** More per second than that don't make a gate wider. */
const MOST = 1_000_000;

export function gates(desk: Desk): Section {
  const { store } = desk;
  const rateOf = (kind: string): number =>
    store.facts(GROUP, kind).reduce((sum, { key }) => sum + (store.rate(GROUP, kind, key) ?? 0), 0);
  const total = Object.keys(KINDS).reduce((sum, kind) => sum + rateOf(kind), 0);
  const isOpen = store.items(GROUP).length > 0;
  return {
    name: 'Gates',
    about:
      'Whatever a program wants from the kernel goes through one of these: a system call. The wider a gate, the more calls per second.',
    summary: perSecond(total),
    buildings: isOpen
      ? Object.entries(KINDS).map(([kind, about]): Building => {
          const rate = rateOf(kind);
          return building({
            id: `${GROUP}/${kind}`,
            name: `Gate: ${kind}`,
            height: logarithmic(rate, MOST),
            // How much of all the traffic goes through here.
            shade: rate === 0 ? 'quiet' : rate / total,
            summary: perSecond(rate),
            about,
            facts: desk.take(GROUP, kind),
          });
        })
      : [],
    isWall: true,
    isGate: true,
  };
}
