import { MODELS as GROUND, parkOn, PLOTS } from './center';
import { GAP, PLATE, placeBuildings, shrink } from './plates';
import type { Building, Quarter, Section, Shade } from './quarter';
import { MODELS as FIRE_STATION, placeFireStation } from './fire-station';
import { MODELS as GASOMETER, placeGasometer } from './gasometer';
import { MODELS as WESTHAFEN, placeWesthafen } from './westhafen';
import { MODELS as TACHELES, placeTacheles } from './tacheles';
import { MODELS as ROUNDHOUSE, placeRoundhouses } from './roundhouse';
import { MODELS as RAILWAY_WORKS, placeRailwayWorks } from './railway-works';
import { MODELS as TERMINAL, placeTerminal } from './container-terminal';
import { MODELS as BRANDENBURG_GATE, placeBrandenburgGate } from './brandenburg-gate';
import { MODELS as ROTES_RATHAUS, placeRotesRathaus } from './rotes-rathaus';
import { MODELS as POTSDAMER_PLATZ, placePotsdamerPlatz } from './potsdamer-platz';
import { MODELS as POWER_STATION, placePowerStation } from './power-station';
import { MODELS as REICHSTAG, placeReichstag } from './reichstag';
import { MODELS as TV_TOWER, placeTvTower } from './tv-tower';
import { hitBox, split, type Box, type Ray, type Rect } from './treemap';

// Where the quarters from civic.ts stand (ADR 0016): on the banks of the Spree, see center.ts (ADR 0035). In units of the
// city. Pure TypeScript, no DOM and no Three.js.

/** Something in a quarter that has a name and can be clicked on. */
export interface Place {
  readonly id: string;
  readonly box: Box;
  readonly quarter: Quarter;
  /** Both null for the quarter itself. */
  readonly section: Section | null;
  readonly building: Building | null;
  /** It is drawn as `pieces` of the plan, not as its box. */
  readonly isModeled?: boolean;
  /** It stands nowhere and is only in the list of its landmark. Its box is the ground of its section or landmark. */
  readonly isDetail?: boolean;
  /** More boxes that belong to it, if it can't be clicked on in a single one. */
  readonly also?: readonly Box[];
  /** Where its name goes, if not over the middle of its box. */
  readonly label?: { readonly x: number; readonly y: number; readonly z: number };
}

/** The models of all landmarks, with their width, height and depth in meters. */
export const MODELS = {
  ...GROUND,
  ...REICHSTAG,
  ...POWER_STATION,
  ...GASOMETER,
  ...TV_TOWER,
  ...FIRE_STATION,
  ...WESTHAFEN,
  ...TACHELES,
  ...ROUNDHOUSE,
  ...RAILWAY_WORKS,
  ...TERMINAL,
  ...BRANDENBURG_GATE,
  ...ROTES_RATHAUS,
  ...POTSDAMER_PLATZ,
} as const;
export type LandmarkModel = keyof typeof MODELS;

/** What a piece does all the time. Motion means flow: work, data or traffic, and the more of it, the faster. */
export interface Move {
  /**
   * spin: turns like a wheel. turn: like a turntable. swing: like a bell that hangs at its top. drive: along the front, to and fro. flow: to
   * the back, again and again. rise: up like a puff of smoke, again and again. flicker: like a flame. round: along its `path` and back to where it starts. blink: its light goes on and off.
   */
  readonly kind:
    'spin' | 'turn' | 'swing' | 'drive' | 'flow' | 'rise' | 'flicker' | 'round' | 'blink';
  /** Rounds per second. */
  readonly pace: number;
  /** How far: in radians for a swing, or else in units of the city. */
  readonly reach?: number;
  /** The way of a round trip: points at equal distances, from where it stands and in units of the city. */
  readonly path?: readonly (readonly [x: number, z: number])[];
  /** Where in its round it begins, from 0 to 1. */
  readonly start?: number;
}

/** A model that stands somewhere in a quarter with a landmark (ADR 0033). */
export interface Piece {
  /** The name of the quarter. */
  readonly quarter: string;
  readonly model: LandmarkModel;
  /** The model fills this box, … */
  readonly box: Box;
  /** … and is then turned around its middle, in radians. */
  readonly turn?: number;
  /** Before that, it can be turned like the hand of a clock: around the middle of its front, in radians. */
  readonly lean?: number;
  /** The place it belongs to, so that it lights up with it. Null for what only stands around. */
  readonly place: string | null;
  /** What it says by its color. By default, it has the colors of its material. */
  readonly tint?: Shade | 'light' | 'alarm';
  /** Whether it shines. */
  readonly lit?: boolean;
  /** Which share of its windows is lit. */
  readonly windows?: number;
  readonly move?: Move;
}

/** Whether other things stand on it. */
export const isGround = ({ building, isModeled }: Place): boolean =>
  building === null || (building.inside !== undefined && isModeled !== true);

export interface CivicPlan {
  /** Quarters come before their sections, and those before their buildings. */
  readonly places: readonly Place[];
  readonly pieces: readonly Piece[];
}

/** Quarters with a landmark place everything themselves. The others stay blocks until they have one. */
const LANDMARKS: Readonly<Record<string, (quarter: Quarter, ground: Rect) => CivicPlan>> = {
  Reichstag: placeReichstag,
  'Power station': placePowerStation,
  Gasometer: placeGasometer,
  'TV Tower': placeTvTower,
  'Fire station': placeFireStation,
  'Town hall': placeRotesRathaus,
  'City gates': placeBrandenburgGate,
  'Container terminal': placeTerminal,
  Workshop: placeRailwayWorks,
  Storage: placeRoundhouses,
  Apps: placePotsdamerPlatz,
  Tacheles: placeTacheles,
  Shipyard: placeWesthafen,
};
const UNSORTED: Rect = { x: 0, z: 0, width: 30, depth: 30 };

/** Thickness of the ground below a quarter. The plate of a section lies on top. */
const QUARTER_SLAB = 1.1;
const BORDER = 1.6;
/** The height of a building whose height is 1. */
const TALLEST = 36;

function placeQuarter(quarter: Quarter, ground: Rect, places: Place[]): void {
  const id = `quarter/${quarter.name}`;
  places.push({
    id,
    box: { ...ground, base: 0, height: QUARTER_SLAB },
    quarter,
    section: null,
    building: null,
  });
  const inner = shrink(ground, BORDER);
  const { sections } = quarter;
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
    box: { ...rect, base: QUARTER_SLAB, height: PLATE },
    quarter,
    section,
    building: null,
  });
  const place = (building: Building, box: Box): void => {
    places.push({ id: building.id, box, quarter, section, building });
  };
  placeBuildings(section.buildings, rect, QUARTER_SLAB + PLATE, TALLEST, place);
}

const withInside = (building: Building): Building[] => [
  building,
  ...(building.inside ?? []).flatMap(withInside),
];

/** What a plan leaves out becomes a detail, so that no fact gets lost. */
function detailsOf(quarter: Quarter, ground: Rect, { places }: CivicPlan): Place[] {
  const placed = new Set(places.map(({ building }) => building?.id));
  const box = places[0]?.box ?? { ...ground, base: 0, height: QUARTER_SLAB };
  const grounds = new Map(
    places.flatMap((place) =>
      place.section !== null && place.building === null ? [[place.section, place.box]] : [],
    ),
  );
  return quarter.sections.flatMap((section) => [
    ...(grounds.has(section)
      ? []
      : [
          {
            id: `quarter/${quarter.name}/${section.name}`,
            ...{ box, quarter, section, building: null, isDetail: true },
          },
        ]),
    ...section.buildings
      .flatMap(withInside)
      .filter(({ id }) => !placed.has(id))
      .map((building) => ({
        id: building.id,
        box: grounds.get(section) ?? box,
        ...{ quarter, section, building, isDetail: true },
      })),
  ]);
}

/** `plots` is the ground of each landmark, which depends on the size of the city. */
export function placeQuarters(quarters: readonly Quarter[], plots = PLOTS): CivicPlan {
  const places: Place[] = [];
  const pieces: Piece[] = [];
  for (const quarter of quarters) {
    const ground = plots[quarter.name] ?? plots.Unsorted ?? UNSORTED;
    const plan = LANDMARKS[quarter.name]?.(quarter, ground);
    if (plan === undefined) {
      placeQuarter(quarter, ground, places);
    } else {
      places.push(...plan.places, ...detailsOf(quarter, ground, plan));
      pieces.push(...plan.pieces);
    }
  }
  const known = new Set(quarters.map(({ name }) => name));
  for (const [name, plot] of Object.entries(plots)) {
    if (name in LANDMARKS && !known.has(name)) {
      pieces.push(...parkOn(name, plot));
    }
  }
  return { places, pieces };
}

/** The first place a ray hits, and how far away it is. Lengths as in the plan. */
export function pickPlace(plan: CivicPlan, ray: Ray): { place: Place; distance: number } | null {
  let best = Infinity;
  let found: Place | null = null;
  for (const place of plan.places) {
    if (place.isDetail === true) {
      continue;
    }
    const boxes = [place.box, ...(place.also ?? [])];
    const distance = Math.min(...boxes.map((box) => hitBox(box, ray)));
    if (distance < best) {
      best = distance;
      found = place;
    }
  }
  return found === null ? null : { place: found, distance: best };
}
