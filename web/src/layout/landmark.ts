import type { CivicPlan, LandmarkModel, Piece, Place } from './civic-layout';
import { building, clamp, type Building, type Quarter, type Section } from './quarter';
import type { Box, Rect } from './treemap';

// Tools to place the things of a quarter with a landmark (ADR 0033). In meters, at the size of real buildings:
// x from the middle, y up from the top of the ground, z from its front, so it is negative. Pure TypeScript, no
// DOM and no Three.js.

/** One meter, in units of the city: the same for landmarks and for the houses of the files (ADR 0035). */
export const METER = 0.5;
/** Thickness of the ground, in meters. */
export const PLINTH = 2.2;

export type Span = readonly [number, number];
/** Width, height and depth of a model. */
export type Size = readonly [number, number, number];

/** So many places in rows from the front to the back, as square as the ground allows. */
export function cells(
  count: number,
  [x0, x1]: Span,
  [z0, z1]: Span,
): (readonly [number, number])[] {
  const wide = x1 - x0;
  const deep = z1 - z0;
  const columns = Math.max(1, Math.min(count, Math.round(Math.sqrt((count * wide) / deep))));
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, i) => [
    x0 + (((i % columns) + 0.5) * wide) / columns,
    z1 - ((Math.floor(i / columns) + 0.5) * deep) / rows,
  ]);
}

/** How large something can be so that it doesn't touch its neighbors in `cells`. */
export function room(places: readonly (readonly [number, number])[], most: number): number {
  let least = most;
  const [first] = places;
  for (const [x, z] of places) {
    const apart = Math.max(Math.abs(x - (first?.[0] ?? 0)), Math.abs(z - (first?.[1] ?? 0)));
    if (apart > 0) {
      least = Math.min(least, apart * 0.75);
    }
  }
  return least;
}

/** Less than this is not worth a lit window. */
export const IDLE = 0.02;
/** How many of `count` are lit or filled. The first one as soon as there is anything. */
export const litOf = (share: number, count: number): number =>
  share < IDLE ? 0 : Math.max(1, Math.round(clamp(share) * count));

/** In steps of half a percent, or every reading would redraw all shadows of the city. */
export const inSteps = (share: number): number => Math.round(clamp(share) * 200) / 200;

/** A text among the facts of a building. */
export function textOf({ facts }: Building, key: string): string {
  const value = facts.find((fact) => fact.key === key)?.value;
  return typeof value === 'string' ? value : '';
}

/** A number among the facts of a building. */
export function numberOf({ facts }: Building, group: string, key: string): number | null {
  const value = facts.find((fact) => fact.group === group && fact.key === key)?.value;
  return typeof value === 'number' ? value : null;
}

/**
 * At most `most` buildings: with more of them, one stands for several neighbors, and its name says so. Those it stands for
 * get no place, so they become details, and its links lead to them.
 */
export function bundled(buildings: readonly Building[], most: number): readonly Building[] {
  if (buildings.length <= most) {
    return buildings;
  }
  const each = Math.ceil(buildings.length / most);
  return Array.from({ length: Math.ceil(buildings.length / each) }, (_, i) => {
    const members = buildings.slice(i * each, (i + 1) * each);
    const [first] = members;
    if (first === undefined || members.length === 1) {
      return first ?? building({ id: '', name: '', height: 0, summary: '', facts: [] });
    }
    const mean = (of: (one: Building) => number): number =>
      members.reduce((sum, one) => sum + of(one), 0) / members.length;
    const shades = members.map(({ shade }) => shade);
    const heat = mean(({ shade }) => (typeof shade === 'number' ? shade : 0));
    return building({
      id: `${first.id} and more`,
      name: `${first.name} to ${members.at(-1)?.name ?? ''}`,
      height: Math.max(...members.map(({ height }) => height)),
      level: members.every(({ level }) => level === null) ? null : mean(({ level }) => level ?? 0),
      pace: mean(({ pace }) => pace ?? 0),
      shade: shades.includes('weak')
        ? 'weak'
        : typeof first.shade === 'number'
          ? heat
          : first.shade,
      summary: `${String(members.length)} together`,
      about: `There are more of them than fit here, so this stands for ${String(members.length)}. ${first.about}`,
      facts: [],
      people: members.flatMap(({ people }) => people ?? []),
      links: members.map(({ id }) => id),
    });
  });
}

type More = Pick<Place, 'also' | 'label'>;
export type PlaceIt = (building: Building, box: Box, more?: More) => void;

/** An empty plan for a quarter, and what fills it. `sizes` are those of its models. */
export function planOn<M extends LandmarkModel>(
  quarter: Quarter,
  ground: Rect,
  sizes: Readonly<Record<M, Size>>,
) {
  const places: Place[] = [];
  const pieces: Piece[] = [];
  const plan: CivicPlan = { places, pieces };
  const middle = ground.x + ground.width / 2;
  const front = ground.z + ground.depth;
  const id = `quarter/${quarter.name}`;

  const boxAt = ([x0, x1]: Span, [y0, y1]: Span, [z0, z1]: Span): Box => ({
    x: middle + x0 * METER,
    z: front + z0 * METER,
    width: (x1 - x0) * METER,
    depth: (z1 - z0) * METER,
    base: (PLINTH + y0) * METER,
    height: (y1 - y0) * METER,
  });
  const around = (x: number, z: number, wide: number, y: Span, deep = wide): Box =>
    boxAt([x - wide / 2, x + wide / 2], y, [z - deep / 2, z + deep / 2]);
  /** A model with the middle of its ground at x and z, as large as it was built or scaled to fit. */
  const put = (
    model: M,
    building: Building | null,
    [x, y, z]: readonly [number, number, number],
    more: Partial<Pick<Piece, 'turn' | 'lean' | 'tint' | 'lit' | 'windows' | 'move'>> & {
      readonly size?: number;
      readonly high?: number;
      readonly wide?: number;
    } = {},
  ): void => {
    const { size = 1, high, wide, ...rest } = more;
    const [w, h, d] = sizes[model];
    pieces.push({
      quarter: quarter.name,
      model,
      box: around(x, z, wide ?? w * size, [y, y + (high ?? h * size)], d * size),
      place: building?.id ?? null,
      ...rest,
    });
  };
  /** The same for a box that is known already, in units of the city. */
  const fill = (
    model: M,
    building: Building | null,
    box: Box,
    more: Partial<Pick<Piece, 'turn' | 'tint' | 'lit'>> = {},
  ): void => {
    pieces.push({ quarter: quarter.name, model, box, place: building?.id ?? null, ...more });
  };
  /** Spreads things over a field. `draw` gets their middle, and how much smaller than `wide` they have to be. */
  const spread = <T>(
    things: readonly T[],
    x: Span,
    z: Span,
    wide: number,
    draw: (thing: T, x: number, z: number, size: number, i: number) => void,
  ): void => {
    const spots = cells(things.length, x, z);
    const size = room(spots, Math.min(wide, x[1] - x[0], z[1] - z[0])) / wide;
    things.forEach((thing, i) => {
      const [atX, atZ] = spots[i] ?? [0, 0];
      draw(thing, atX, atZ, size, i);
    });
  };
  const add = (
    section: Section | null,
    building: Building | null,
    name: string,
    box: Box,
    more: More = {},
  ): void => {
    places.push({ id: name, box, quarter, section, building, isModeled: true, ...more });
  };
  /** Marks the ground of a section and returns what stands on it. */
  const open = (
    name: string,
    x: Span,
    z: Span,
    y = 0,
    also: readonly Box[] = [],
    label?: readonly [x: number, y: number, z: number],
  ) => {
    const section = quarter.sections.find((one) => one.name === name);
    const buildings = section?.buildings ?? [];
    if (section !== undefined && buildings.length > 0) {
      add(section, null, `${id}/${name}`, boxAt(x, [y, y + 0.2], z), {
        also,
        ...(label && {
          label: {
            x: middle + label[0] * METER,
            y: (PLINTH + label[1]) * METER,
            z: front + label[2] * METER,
          },
        }),
      });
    }
    const place: PlaceIt = (building, box, more) => {
      add(section ?? null, building, building.id, box, more);
    };
    return { buildings, place };
  };
  /** Plain houses for `others` and for all sections that nobody opened, so nothing gets lost. */
  const placeRest = (
    model: M,
    others: readonly { readonly building: Building; readonly place: PlaceIt }[],
    x: Span,
    z: Span,
  ): void => {
    const known = new Set(places.map((place) => place.section));
    const all = [...others];
    for (const section of quarter.sections.filter((one) => !known.has(one))) {
      const place: PlaceIt = (building, box) => {
        add(section, building, building.id, box);
      };
      all.push(...section.buildings.map((building) => ({ building, place })));
    }
    const spots = cells(all.length, x, z);
    const size = room(spots, 5);
    const [wide] = sizes[model];
    all.forEach(({ building, place }, i) => {
      const [atX, atZ] = spots[i] ?? [0, 0];
      const high = 2 + 14 * building.height;
      place(building, around(atX, atZ, size, [0, high]));
      put(model, building, [atX, 0, atZ], { size: size / wide, high, tint: building.shade });
    });
  };

  add(null, null, id, { ...ground, base: 0, height: PLINTH * METER });
  return { plan, middle, front, boxAt, around, put, fill, spread, open, placeRest };
}
