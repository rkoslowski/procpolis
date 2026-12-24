import type { CivicPlan } from '../layout/civic-layout';
import type { Building, Quarter } from '../layout/quarter';
import { displayName } from '../sanitize/name';
import { CRASHES } from '../store/journal';
import { UNITS } from '../store/units';

// The landmarks as stations of two lines, one on each bank of the river. Pure TypeScript, no DOM.

export interface Station {
  /** The place to go to. */
  readonly id: string;
  readonly name: string;
  /** Its most important value, or what needs attention. Safe to display. */
  readonly value: string;
  readonly needsCare: boolean;
}

export interface Network {
  /** Both from west to east. */
  readonly north: readonly Station[];
  readonly south: readonly Station[];
}

const withInside = (building: Building): Building[] => [
  building,
  ...(building.inside ?? []).flatMap(withInside),
];

const count = (number: number, one: string, many: string): string =>
  `${String(number)} ${number === 1 ? one : many}`;

const hasFailed = ({ facts }: Building): boolean =>
  facts.some(({ group, key, value }) => group === UNITS && key === 'state' && value === 'failed');

/**
 * What somebody should do something about, or null. Only what one can act on: a protection that could be stronger stays
 * like that for years, and a station that is always red says nothing.
 */
export function careFor({ name, sections }: Quarter): string | null {
  const buildings = sections.flatMap((section) => section.buildings.flatMap(withInside));
  const withId = (start: string): Building[] => buildings.filter(({ id }) => id.startsWith(start));
  switch (name) {
    case 'Tacheles': {
      const old = sections[0]?.buildings[0];
      return (old?.people?.length ?? 0) > 0 ? (old?.label ?? null) : null;
    }
    case 'Town hall': {
      // The same unit can be in more than one section.
      const failed = new Set(buildings.filter(hasFailed).map(({ id }) => id)).size;
      const crashed = withId(`${CRASHES}/`).length;
      const ended = withId('out of memory/').length;
      return failed > 0
        ? count(failed, 'service failed', 'services failed')
        : ended > 0
          ? 'Memory ran out'
          : crashed > 0
            ? count(crashed, 'program crashed', 'programs crashed')
            : null;
    }
    case 'Power station': {
      const empty = withId('power/').find(({ level, shade }) => level !== null && shade === 'weak');
      return empty === undefined ? null : `Battery ${empty.summary}`;
    }
    case 'Workshop': {
      const updates = withId('firmware updates/').length;
      return updates === 0 ? null : count(updates, 'firmware update', 'firmware updates');
    }
    default:
      return null;
  }
}

/** What fits below the name of a station, in characters. */
const ROOM = 40;

/** The first parts of a list, as many as fit. */
function shorten(text: string): string {
  let short = displayName(text, 200);
  while (short.length > ROOM && short.includes(', ')) {
    short = short.slice(0, short.lastIndexOf(', '));
  }
  return short;
}

/** All landmarks of a city. `riverAt` says where the middle of the river is. */
export function planNetwork({ places }: CivicPlan, riverAt: (x: number) => number): Network {
  const north: (Station & { x: number })[] = [];
  const south: typeof north = [];
  for (const { id, box, quarter, section } of places) {
    if (section !== null) {
      continue;
    }
    const x = box.x + box.width / 2;
    const care = careFor(quarter);
    (box.z + box.depth / 2 < riverAt(x) ? north : south).push({
      ...{ id, x, name: quarter.name, needsCare: care !== null },
      value: shorten(care ?? quarter.summary),
    });
  }
  for (const line of [north, south]) {
    line.sort((a, b) => a.x - b.x);
  }
  return { north, south };
}

/** The line of a station, and its neighbors there. Null if it isn't in the network. */
export function rideFrom(
  { north, south }: Network,
  id: string,
): { line: keyof Network; at: Station; west: Station | null; east: Station | null } | null {
  for (const [line, stations] of [
    ['north', north],
    ['south', south],
  ] as const) {
    const index = stations.findIndex((station) => station.id === id);
    const at = stations[index];
    if (at !== undefined) {
      return { line, at, west: stations[index - 1] ?? null, east: stations[index + 1] ?? null };
    }
  }
  return null;
}
