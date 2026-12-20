import type { Building, Quarter, Section } from './quarter';
import { hitBox, split, type Box, type Ray, type Rect } from './treemap';

// Where the quarters from civic.ts stand (ADR 0016): in a row behind the files, seen from where the
// camera starts. All lengths are shares of the side of the square with the files, so the quarters
// grow with the city and this plan doesn't have to know how large it is. Pure TypeScript, no DOM
// and no Three.js.

/** Something in a quarter that has a name and can be clicked on. */
export interface Place {
  readonly id: string;
  readonly box: Box;
  readonly quarter: Quarter;
  /** Both null for the quarter itself. */
  readonly section: Section | null;
  readonly building: Building | null;
}

/** Whether other things stand on it. */
export const isGround = ({ building }: Place): boolean =>
  building === null || building.inside !== undefined;

export interface CivicPlan {
  /** Quarters come before their sections, and those before their buildings. */
  readonly places: readonly Place[];
  /** Walls between the towers of a quarter. They have nothing to say. */
  readonly walls: readonly Box[];
}

/** The files end at z = -0.5. */
const FRONT = -0.56;

const plot = (x: number, width: number, depth: number): Rect => ({
  x,
  z: FRONT - depth,
  width,
  depth,
});

/** Every quarter keeps its ground, whether or not the others are there. From west to east. */
const PLOTS: Readonly<Record<string, Rect>> = {
  'Power station': plot(-0.65, 0.22, 0.3),
  'Bell tower': plot(-0.4, 0.17, 0.3),
  Citadel: plot(-0.2, 0.4, 0.38),
  Reservoir: plot(0.23, 0.22, 0.3),
  'Weather station': plot(0.48, 0.18, 0.3),
  Shipyard: plot(0.69, 0.14, 0.3),
  'Guest house': plot(0.86, 0.16, 0.3),
  'City gates': plot(1.04, 0.24, 0.3),
  Compounds: plot(1.31, 0.22, 0.3),
  Workshop: plot(1.56, 0.24, 0.3),
  Storage: plot(1.83, 0.2, 0.3),
  'Town hall': plot(-1.03, 0.35, 0.38),
};
/** In the far west, because it is empty most of the time. */
const UNSORTED = plot(-1.2, 0.14, 0.3);

/** Thickness of the ground below a quarter, and of that below a section, which lies on top. */
const QUARTER_SLAB = 0.004;
const SECTION_SLAB = 0.002;
const BORDER = 0.006;
const GAP = 0.003;
/** The height of a building whose height is 1. */
const TALLEST = 0.13;
/** Share of its cell a building covers, and the widest it gets. */
const FOOTPRINT = 0.7;
const WIDEST = 0.05;
const TOWER = 0.014;
const WALL = { height: 0.012, thickness: 0.005 };

const shrink = ({ x, z, width, depth }: Rect, by: number): Rect => ({
  x: x + by,
  z: z + by,
  width: Math.max(0, width - 2 * by),
  depth: Math.max(0, depth - 2 * by),
});

/** The point that far around the edge of a rectangle, clockwise from its north-west corner. */
function alongEdge({ x, z, width, depth }: Rect, share: number): { x: number; z: number } {
  let way = share * 2 * (width + depth);
  if (way <= width) {
    return { x: x + way, z };
  }
  way -= width;
  if (way <= depth) {
    return { x: x + width, z: z + way };
  }
  way -= depth;
  if (way <= width) {
    return { x: x + width - way, z: z + depth };
  }
  return { x, z: z + depth - (way - width) };
}

/**
 * How many buildings a section has room for: up to a quarter more than it has, so that one building
 * more rarely moves the others. The treemap rounds up to powers of two, but that leaves up to half
 * of the ground empty, which shows when a section stands alone.
 */
export function roomFor(count: number): number {
  const step = 2 ** Math.max(0, Math.floor(Math.log2(count)) - 2);
  return Math.ceil(count / step) * step;
}

/** A square building around a point. */
const tower = (x: number, z: number, side: number, base: number, height: number): Box => ({
  x: x - side / 2,
  z: z - side / 2,
  width: side,
  depth: side,
  base,
  height: height * TALLEST,
});

/** The front of the wall belongs to the gates, if there are any. */
function towerOnWall(line: Rect, share: number, hasGates: boolean, height: number): Box {
  const { width, depth } = line;
  const around = 2 * (width + depth);
  // From the south-west corner along three sides, without the two corners at the front.
  const { x, z } = hasGates
    ? alongEdge(
        line,
        ((2 * width + depth + TOWER + share * (width + 2 * (depth - TOWER))) % around) / around,
      )
    : alongEdge(line, share);
  return tower(x, z, TOWER, QUARTER_SLAB, height);
}

/** One of so many gates in the front of a wall. Even a closed one can be seen. */
function gate({ x, z, width, depth }: Rect, share: number, count: number, open: number): Box {
  const most = width / count - GAP;
  const wide = most * (0.15 + 0.85 * open);
  return {
    x: x + share * width + (width / count - wide) / 2,
    z: z + depth - WALL.thickness,
    width: wide,
    depth: 2 * WALL.thickness,
    base: QUARTER_SLAB,
    height: 2 * WALL.height,
  };
}

function wallsAround({ x, z, width, depth }: Rect): Box[] {
  const { height, thickness: t } = WALL;
  const wall = { base: QUARTER_SLAB, height };
  return [
    { ...wall, x, z: z - t / 2, width, depth: t },
    { ...wall, x, z: z + depth - t / 2, width, depth: t },
    { ...wall, x: x - t / 2, z, width: t, depth },
    { ...wall, x: x + width - t / 2, z, width: t, depth },
  ];
}

function placeQuarter(quarter: Quarter, ground: Rect, places: Place[], walls: Box[]): void {
  const id = `quarter/${quarter.name}`;
  places.push({
    id,
    box: { ...ground, base: 0, height: QUARTER_SLAB },
    quarter,
    section: null,
    building: null,
  });
  let inner = shrink(ground, BORDER);
  const onWall = quarter.sections.filter(({ isWall }) => isWall);
  if (onWall.length > 0) {
    const line = shrink(ground, BORDER + TOWER / 2);
    walls.push(...wallsAround(line));
    inner = shrink(ground, 2 * BORDER + TOWER);
    const hasGates = onWall.some(({ isGate, buildings }) => isGate && buildings.length > 0);
    for (const section of onWall) {
      section.buildings.forEach((building, i) => {
        const share = i / section.buildings.length;
        const box = section.isGate
          ? gate(line, share, section.buildings.length, building.height)
          : towerOnWall(line, share, hasGates, building.height);
        places.push({ id: building.id, box, quarter, section, building });
      });
    }
  }

  const sections = quarter.sections.filter(({ isWall }) => isWall !== true);
  if (sections.length === 0) {
    return;
  }
  const weights = sections.map(({ weight, buildings }) => weight ?? buildings.length);
  split(weights, 0, sections.length, inner, (index, rect) => {
    const section = sections[index];
    if (section !== undefined) {
      placeSection(quarter, section, `${id}/${section.name}`, shrink(rect, GAP / 2), places);
    }
  });
}

function placeSection(
  quarter: Quarter,
  section: Section,
  id: string,
  rect: Rect,
  places: Place[],
): void {
  places.push({
    id,
    box: { ...rect, base: QUARTER_SLAB, height: SECTION_SLAB },
    quarter,
    section,
    building: null,
  });
  const place = (building: Building, box: Box): void => {
    places.push({ id: building.id, box, quarter, section, building });
  };
  placeBuildings(section.buildings, rect, QUARTER_SLAB + SECTION_SLAB, place);
}

/** How much ground a building needs compared with others. Plates need that of what is on them. */
function groundFor(buildings: readonly Building[]): number {
  const plates = buildings.filter(({ inside }) => inside !== undefined);
  const others = buildings.length - plates.length;
  return (
    (others === 0 ? 0 : roomFor(others)) +
    plates.reduce((sum, { inside }) => sum + 1 + groundFor(inside ?? []), 0)
  );
}

/** Places buildings in a grid, and plates with others on them next to it. */
function placeBuildings(
  buildings: readonly Building[],
  rect: Rect,
  base: number,
  place: (building: Building, box: Box) => void,
): void {
  const plates = buildings.filter(({ inside }) => inside !== undefined);
  const others = buildings.filter(({ inside }) => inside === undefined);
  const blocks = [...(others.length > 0 ? [others] : []), ...plates.map((plate) => [plate])];
  split(blocks.map(groundFor), 0, blocks.length, rect, (index, part) => {
    const block = blocks[index] ?? [];
    const inside = block[0]?.inside;
    if (inside === undefined || block[0] === undefined) {
      placeGrid(block, part, base, place);
      return;
    }
    const ground = shrink(part, Math.min(GAP / 2, 0.04 * Math.min(part.width, part.depth)));
    place(block[0], { ...ground, base, height: SECTION_SLAB });
    placeBuildings(inside, ground, base + SECTION_SLAB, place);
  });
}

function placeGrid(
  buildings: readonly Building[],
  rect: Rect,
  base: number,
  place: (building: Building, box: Box) => void,
): void {
  const capacity = roomFor(buildings.length);
  // An even number of columns keeps pairs in one row, such as two processors that share a core.
  const columns =
    capacity === 1
      ? 1
      : Math.min(capacity, 2 * Math.ceil(Math.sqrt((capacity * rect.width) / rect.depth) / 2));
  const cellWidth = rect.width / columns;
  const cellDepth = rect.depth / Math.ceil(capacity / columns);
  const side = Math.min(WIDEST, FOOTPRINT * Math.min(cellWidth, cellDepth));
  buildings.forEach((building, i) => {
    const x = rect.x + ((i % columns) + 0.5) * cellWidth;
    const z = rect.z + (Math.floor(i / columns) + 0.5) * cellDepth;
    place(building, tower(x, z, side, base, building.height));
  });
}

export function placeQuarters(quarters: readonly Quarter[]): CivicPlan {
  const places: Place[] = [];
  const walls: Box[] = [];
  for (const quarter of quarters) {
    placeQuarter(quarter, PLOTS[quarter.name] ?? UNSORTED, places, walls);
  }
  return { places, walls };
}

/** The first place a ray hits, and how far away it is. Lengths as in the plan. */
export function pickPlace(plan: CivicPlan, ray: Ray): { place: Place; distance: number } | null {
  let best = Infinity;
  let found: Place | null = null;
  for (const place of plan.places) {
    const distance = hitBox(place.box, ray);
    if (distance < best) {
      best = distance;
      found = place;
    }
  }
  return found === null ? null : { place: found, distance: best };
}
