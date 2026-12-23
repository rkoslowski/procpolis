import type { CivicPlan, Place } from '../layout/civic-layout';
import { displayName } from '../sanitize/name';
import type { FactStore } from '../store/facts';
import type { FsStore } from '../store/fs-store';
import type { Program } from '../store/programs';
import type { ListItem } from './entity-list';
import { formatCount, formatFact } from './format';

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
          (section.buildings.length === 1
            ? '1 entry'
            : `${formatCount(section.buildings.length)} entries`),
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
    ['What', displayName(building.about, 1200)],
    ['Now', displayName(building.summary, 200)],
    ...building.facts.map((fact): [string, string] => [
      capitalized(displayName(fact.key)) || 'Value',
      formatFact(fact, fact.counter ? store.rate(fact.group, fact.item, fact.key) : null),
    ]),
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

/** Where to go from a place: into a quarter and its sections, and from a building back out. */
export function neighbors({ places }: CivicPlan, place: Place): ListItem<string>[] {
  const inQuarter = places.filter(({ quarter }) => quarter === place.quarter);
  if (place.building !== null) {
    const { id, inside, links = [] } = place.building;
    const has = (outer: Place, inner: string): boolean =>
      outer.building?.inside?.some((other) => other.id === inner) ?? false;
    const around =
      inQuarter.find((other) => has(other, id)) ??
      inQuarter.find((other) => other.building === null && other.section === place.section);
    const within = new Set(inside?.map((other) => other.id));
    return [
      ...(around === undefined ? [] : [around]),
      ...links.flatMap((link) => places.find((p) => p.id === link) ?? []),
      ...inQuarter.filter((p) => within.has(p.id)),
    ].map(listItem);
  }
  // Those on a plate can be reached from there.
  const nested = new Set(
    inQuarter.flatMap(({ building }) => building?.inside?.map(({ id }) => id) ?? []),
  );
  const inside = inQuarter.filter(
    ({ id, section, building }) =>
      !nested.has(id) && building !== null && (place.section === null || section === place.section),
  );
  const isWeak = ({ building }: Place): boolean => building?.shade === 'weak';
  const sections = inQuarter.filter((p) => p.section !== null && p.building === null);
  // What needs attention comes first. Otherwise, the order is that of the buildings.
  return [
    ...(place.section === null ? [] : inQuarter.slice(0, 1)),
    ...inside.filter(isWeak),
    ...(place.section === null && sections.length > 1
      ? sections
      : inside.filter((p) => !isWeak(p))),
  ].map(listItem);
}

/** All quarters: the index of the city. */
export const quarterList = ({ places }: CivicPlan): ListItem<string>[] =>
  places.filter(({ section }) => section === null).map(listItem);
