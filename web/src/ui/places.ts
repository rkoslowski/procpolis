import type { CivicPlan, Place } from '../layout/civic-layout';
import { displayName } from '../sanitize/name';
import type { FactStore } from '../store/facts';
import type { FsStore } from '../store/fs-store';
import type { Program } from '../store/programs';
import type { ListItem } from './entity-list';
import { formatCount, formatFact, formatPeople } from './format';

// Places in words. Everything returned here is safe to display.

/** The name of a place, its most important value, and where it is. */
export function describePlace({ quarter, section, building }: Place): {
  name: string;
  summary: string;
  where: string;
} {
  if (building !== null) {
    return {
      name: displayName(building.name, 120),
      summary: displayName(building.summary, 120),
      where: `${quarter.name}, ${section?.name ?? ''}`,
    };
  }
  return section === null
    ? { name: quarter.name, summary: quarter.summary, where: quarter.about }
    : {
        name: section.name,
        summary:
          section.summary ??
          (section.people === undefined
            ? `${formatCount(section.buildings.length)} buildings`
            : formatPeople(section.people.length)),
        where: quarter.name,
      };
}

const capitalized = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** Everything known about a place, as label and text. */
export function inspectPlace(place: Place, store: FactStore): [string, string][] {
  const { quarter, section, building } = place;
  if (building === null) {
    return [
      [
        'What',
        section?.about ?? (section ? `Part of the quarter ${quarter.name}.` : quarter.about),
      ],
      ['Now', describePlace(place).summary],
    ];
  }
  return [
    ['What', displayName(building.about, 600)],
    ['Now', displayName(building.summary, 200)],
    ...building.facts.map((fact): [string, string] => [
      capitalized(displayName(fact.key)) || 'Value',
      formatFact(fact, fact.counter ? store.rate(fact.group, fact.item, fact.key) : null),
    ]),
  ];
}

/** Where to go from a lock: to the file, if the city has it. */
export function lockedFile({ id, building }: Place, files: FsStore): ListItem[] {
  const path = building !== null && id.startsWith('file locks/') ? id.slice(11) : '';
  const file = path === '' ? undefined : files.find(path);
  return file === undefined
    ? []
    : [
        {
          id: file,
          name: `File: ${displayName(building?.name ?? '', 60)}`,
          detail: displayName(path, 200),
        },
      ];
}

/** Where to go from an entry in the registry: to the file of the program, if the city has it. */
export function programFile({ key }: Program, files: FsStore): ListItem[] {
  const row = typeof key === 'number' ? files.indexOf(key) : undefined;
  return row === undefined || typeof key !== 'number'
    ? []
    : [
        {
          id: key,
          name: `File: ${displayName(files.names[row] ?? '', 60)}`,
          detail: displayName(files.pathOf(row), 200),
        },
      ];
}

const listItem = (place: Place): ListItem<string> => {
  const { name, summary } = describePlace(place);
  return { id: place.id, name, detail: summary };
};

/** Where to go from a place: into a quarter, or from a building back to its quarter. */
export function neighbors({ places }: CivicPlan, place: Place): ListItem<string>[] {
  const inQuarter = places.filter(({ quarter }) => quarter === place.quarter);
  if (place.building !== null) {
    const { id, inside } = place.building;
    const has = (outer: Place, inner: string): boolean =>
      outer.building?.inside?.some((other) => other.id === inner) ?? false;
    const around = inQuarter.find((other) => has(other, id)) ?? inQuarter[0];
    const within = new Set(inside?.map((other) => other.id));
    return [
      ...(around === undefined ? [] : [around]),
      ...inQuarter.filter((p) => within.has(p.id)),
    ].map(listItem);
  }
  // Those on a plate can be reached from there.
  const nested = new Set(
    inQuarter.flatMap(({ building }) => building?.inside?.map(({ id }) => id) ?? []),
  );
  const inside = inQuarter.filter(
    ({ id, section, building }) =>
      !nested.has(id) &&
      (place.section === null
        ? building !== null || section?.people !== undefined
        : building !== null && section === place.section),
  );
  // What needs attention comes first. Otherwise, the order is that of the buildings.
  const isWeak = ({ building }: Place): boolean => building?.shade === 'weak';
  return [...inside.filter(isWeak), ...inside.filter((p) => !isWeak(p))].map(listItem);
}

/** All quarters: the index of the city. */
export const quarterList = ({ places }: CivicPlan): ListItem<string>[] =>
  places.filter(({ section }) => section === null).map(listItem);
