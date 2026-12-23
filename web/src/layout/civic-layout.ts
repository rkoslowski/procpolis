import { GAP, PLATE, placeBuildings, shrink } from './plates';
import type { Building, Quarter, Section, Shade } from './quarter';
import { MODELS as CARILLON, placeCarillon } from './carillon';
import { MODELS as GASOMETER, placeGasometer } from './gasometer';
import { MODELS as WESTHAFEN, placeWesthafen } from './westhafen';
import { MODELS as TACHELES, placeTacheles } from './tacheles';
import { MODELS as METRO, placeMetro } from './metro';
import { MODELS as RAILWAY_WORKS, placeRailwayWorks } from './railway-works';
import { MODELS as COURTYARDS, placeCourtyards } from './courtyards';
import { MODELS as BRANDENBURG_GATE, placeBrandenburgGate } from './brandenburg-gate';
import { MODELS as ROTES_RATHAUS, placeRotesRathaus } from './rotes-rathaus';
import { MODELS as POTSDAMER_PLATZ, placePotsdamerPlatz } from './potsdamer-platz';
import { MODELS as POWER_STATION, placePowerStation } from './power-station';
import { MODELS as REICHSTAG, placeReichstag } from './reichstag';
import { MODELS as TV_TOWER, placeTvTower } from './tv-tower';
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
  /** It is drawn as `pieces` of the plan, not as its box. */
  readonly isModeled?: boolean;
  /** More boxes that belong to it, if it can't be clicked on in a single one. */
  readonly also?: readonly Box[];
  /** Where its name goes, if not over the middle of its box. */
  readonly label?: { readonly x: number; readonly y: number; readonly z: number };
}

/** The models of all landmarks, with their width, height and depth in meters. */
export const MODELS = {
  ...REICHSTAG,
  ...POWER_STATION,
  ...GASOMETER,
  ...TV_TOWER,
  ...CARILLON,
  ...WESTHAFEN,
  ...TACHELES,
  ...METRO,
  ...RAILWAY_WORKS,
  ...COURTYARDS,
  ...BRANDENBURG_GATE,
  ...ROTES_RATHAUS,
  ...POTSDAMER_PLATZ,
} as const;
export type LandmarkModel = keyof typeof MODELS;

/** What a piece does all the time. Motion means flow: work, data or traffic, and the more of it, the faster. */
export interface Move {
  /**
   * spin: turns like a wheel. swing: like a bell that hangs at its top. drive: along the front, to and fro. flow: to
   * the back, again and again. rise: up like a puff of smoke, again and again. blink: its light goes on and off.
   */
  readonly kind: 'spin' | 'swing' | 'drive' | 'flow' | 'rise' | 'blink';
  /** Rounds per second. */
  readonly pace: number;
  /** How far: in radians for a swing, or else in sides of the city. */
  readonly reach?: number;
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
  readonly move?: Move;
}

/** Whether other things stand on it. */
export const isGround = ({ building }: Place): boolean =>
  building === null || building.inside !== undefined;

export interface CivicPlan {
  /** Quarters come before their sections, and those before their buildings. */
  readonly places: readonly Place[];
  readonly pieces: readonly Piece[];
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
  'Power station': plot(-0.65, 0.22, 0.38),
  'Bell tower': plot(-0.4, 0.17, 0.3),
  Reichstag: plot(-0.2, 0.4, 0.38),
  Gasometer: plot(0.23, 0.22, 0.3),
  'TV Tower': plot(0.48, 0.18, 0.3),
  Shipyard: plot(0.69, 0.14, 0.3),
  'Guest house': plot(0.86, 0.16, 0.3),
  'City gates': plot(1.04, 0.24, 0.3),
  Compounds: plot(1.31, 0.22, 0.3),
  Workshop: plot(1.56, 0.24, 0.3),
  Storage: plot(1.83, 0.2, 0.3),
  Software: plot(2.06, 0.4, 0.34),
  'Town hall': plot(-1.03, 0.35, 0.38),
};
/** Quarters with a landmark place everything themselves. The others stay blocks until they have one. */
const LANDMARKS: Readonly<Record<string, (quarter: Quarter, ground: Rect) => CivicPlan>> = {
  Reichstag: placeReichstag,
  'Power station': placePowerStation,
  Gasometer: placeGasometer,
  'TV Tower': placeTvTower,
  'Bell tower': placeCarillon,
  'Town hall': placeRotesRathaus,
  'City gates': placeBrandenburgGate,
  Compounds: placeCourtyards,
  Workshop: placeRailwayWorks,
  Storage: placeMetro,
  Software: placePotsdamerPlatz,
  'Guest house': placeTacheles,
  Shipyard: placeWesthafen,
};
/** In the far west, because it is empty most of the time. */
const UNSORTED = plot(-1.2, 0.14, 0.3);

/** Thickness of the ground below a quarter. The plate of a section lies on top. */
const QUARTER_SLAB = 0.004;
const BORDER = 0.006;
/** The height of a building whose height is 1. */
const TALLEST = 0.13;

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

export function placeQuarters(quarters: readonly Quarter[]): CivicPlan {
  const places: Place[] = [];
  const pieces: Piece[] = [];
  for (const quarter of quarters) {
    const ground = PLOTS[quarter.name] ?? UNSORTED;
    const plan = LANDMARKS[quarter.name]?.(quarter, ground);
    if (plan === undefined) {
      placeQuarter(quarter, ground, places);
    } else {
      places.push(...plan.places);
      pieces.push(...plan.pieces);
    }
  }
  return { places, pieces };
}

/** The first place a ray hits, and how far away it is. Lengths as in the plan. */
export function pickPlace(plan: CivicPlan, ray: Ray): { place: Place; distance: number } | null {
  let best = Infinity;
  let found: Place | null = null;
  for (const place of plan.places) {
    const boxes = [place.box, ...(place.also ?? [])];
    const distance = Math.min(...boxes.map((box) => hitBox(box, ray)));
    if (distance < best) {
      best = distance;
      found = place;
    }
  }
  return found === null ? null : { place: found, distance: best };
}
