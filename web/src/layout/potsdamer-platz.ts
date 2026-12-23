import type { CivicPlan } from './civic-layout';
import { litOf, METER, PLINTH, planOn, type Size, type Span } from './landmark';
import { logarithmic, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// Potsdamer Platz and the container village (ADR 0033, ADR 0034, docs/visual-design.md): what is
// installed apart from the system. Glass towers are apps, brick ones the runtimes below them, and
// container images are stacks of real containers, as in Berlin's student village. This says where each
// thing stands and which model it has; scene/kit/potsdamer-platz.ts builds the models. In meters, see
// landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** Height of a floor, and of a container. */
const FLOOR = 4;
const CRATE = 2.6;

/** The models, with their width, height and depth. */
export const MODELS = {
  platzSite: [222, 14, 188],
  glassLobby: [14, 6, 14],
  glassFloor: [14, FLOOR, 14],
  glassLight: [14, FLOOR, 14],
  glassCrown: [14, 5, 14],
  brickLobby: [16, 6, 16],
  brickFloor: [16, FLOOR, 16],
  brickLight: [16, FLOOR, 16],
  brickCrown: [16, 7, 16],
  clayFloor: [12, FLOOR, 12],
  clayRoof: [12, 2, 12],
  forumTent: [44, 40, 44],
  crateBlue: [12.6, CRATE, 12.6],
  crateRed: [12.6, CRATE, 12.6],
  crateSand: [12.6, CRATE, 12.6],
  crateLight: [12.6, CRATE, 12.6],
  crateRoof: [12.6, 2.4, 12.6],
  portalCrane: [30, 62, 22],
  platzKiosk: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** How high the height 1 is, above the lobby or the ground. The same for all, so they can be compared. */
const TALLEST = 64;
/** A storage without anything to speak of is a kiosk, not a tent. */
const SMALL = 0.1;

/** From west to east: the apps, the tent with the runtimes behind it, a street, and the village. */
const APPS: { readonly x: Span; readonly z: Span } = { x: [-108, 2], z: [-184, -12] };
const MIDDLE: Span = [8, 54];
const RUNTIMES: Span = [-184, -64];
const TENTS: Span = [-56, -10];
const VILLAGE: { readonly x: Span; readonly z: Span } = { x: [64, 108], z: [-184, -42] };
const CRANES: Span = [-37, -8];
/** The street between the tent and the village, and what stands on its corner. */
export const STREET: Span = [56, 62];

/** Pieces of a tower, from the ground up. */
interface Tower {
  readonly lobby?: 'glassLobby' | 'brickLobby';
  readonly floor: 'glassFloor' | 'brickFloor' | 'clayFloor';
  readonly light?: 'glassLight' | 'brickLight';
  readonly crown: 'glassCrown' | 'brickCrown' | 'clayRoof';
}
const GLASS: Tower = {
  lobby: 'glassLobby',
  floor: 'glassFloor',
  light: 'glassLight',
  crown: 'glassCrown',
};
const BRICK: Tower = {
  lobby: 'brickLobby',
  floor: 'brickFloor',
  light: 'brickLight',
  crown: 'brickCrown',
};
const CLAY: Tower = { floor: 'clayFloor', crown: 'clayRoof' };

/** Colors of the containers, from the ground up. They mean nothing. */
const CRATES = ['crateBlue', 'crateRed', 'crateSand'] as const;

/** Small ones in front, or the high ones would hide them. */
const bySize = (buildings: readonly Building[]): Building[] =>
  [...buildings].sort((a, b) => a.height - b.height);

/** The list of a quarter has the order of its places, and there the largest are of most interest. */
const largestFirst = (placed: (() => void)[]): void => {
  placed.reverse().forEach((place) => {
    place();
  });
};

/** How many of `levels` have lights on: at least one if anybody is there, all with 100 processes. */
const lightsOf = ({ people = [] }: Building, levels: number): number =>
  people.length === 0 ? 0 : litOf(Math.max(0.1, logarithmic(people.length, 100)), levels);

export function placePotsdamerPlatz(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, spread, open, placeRest } = planOn(quarter, ground, MODELS);
  put('platzSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  const towers = (name: string, kind: Tower, x: Span, z: Span): void => {
    const { buildings, place } = open(name, x, z);
    const wide = MODELS[kind.floor][0];
    const placed: (() => void)[] = [];
    spread(bySize(buildings), x, z, wide, (building, atX, atZ, size) => {
      const gray = building.shade === 'quiet' ? { tint: 'quiet' as const } : {};
      const floors = Math.max(1, Math.round((building.height * TALLEST) / FLOOR));
      let y = 0;
      /** Only as wide as there is room, but as high as it was built. */
      const add = (part: keyof typeof MODELS, more: Parameters<typeof put>[3] = gray): void => {
        put(part, building, [atX, y, atZ], { size, high: MODELS[part][1], ...more });
      };
      if (kind.lobby !== undefined) {
        add(kind.lobby);
        y += MODELS[kind.lobby][1];
      }
      const lit = kind.light === undefined ? 0 : lightsOf(building, floors);
      for (let i = 0; i < floors; i++) {
        add(kind.floor);
        if (kind.light !== undefined && i < lit) {
          add(kind.light, { tint: 'light', lit: true });
        }
        y += FLOOR;
      }
      add(kind.crown);
      const box = around(atX, atZ, wide * size, [0, y + MODELS[kind.crown][1]]);
      placed.push(() => {
        place(building, box);
      });
    });
    largestFirst(placed);
  };
  const count = (name: string): number =>
    quarter.sections.find((section) => section.name === name)?.buildings.length ?? 0;
  // Runtimes are wider than add-ons. Without lone add-ons, they have the whole field.
  const [runtimes, addOns] = [2 * count('Runtimes'), count('Add-ons')];
  const share = addOns === 0 ? 0 : Math.min(0.5, Math.max(0.2, addOns / (runtimes + addOns)));
  const border = RUNTIMES[1] - share * (RUNTIMES[1] - RUNTIMES[0]);
  towers('Apps', GLASS, APPS.x, APPS.z);
  towers('Runtimes', BRICK, MIDDLE, [RUNTIMES[0], border]);
  towers('Add-ons', CLAY, MIDDLE, [border + 3, RUNTIMES[1]]);

  // --- container images: a stack of containers, turned from level to level ---
  const images = open('Container images', VILLAGE.x, VILLAGE.z);
  const crate = MODELS.crateBlue[0];
  const stacks: (() => void)[] = [];
  spread(bySize(images.buildings), VILLAGE.x, VILLAGE.z, crate, (building, x, z, size) => {
    const gray = building.shade === 'quiet' ? { tint: 'quiet' as const } : {};
    const levels = Math.max(1, Math.round((building.height * TALLEST) / CRATE));
    const lit = lightsOf(building, levels);
    for (let i = 0; i < levels; i++) {
      const more = { size, high: CRATE, turn: ((i % 2) * Math.PI) / 2 };
      put(CRATES[i % CRATES.length] ?? 'crateBlue', building, [x, i * CRATE, z], {
        ...more,
        ...gray,
      });
      if (i < lit) {
        put('crateLight', building, [x, i * CRATE, z], { ...more, tint: 'light', lit: true });
      }
    }
    const top = levels * CRATE;
    const high = MODELS.crateRoof[1];
    put('crateRoof', building, [x, top, z], { size, high, ...gray });
    const box = around(x, z, crate * size, [0, top + high]);
    stacks.push(() => {
      images.place(building, box);
    });
  });
  largestFirst(stacks);

  // --- where the files of all of them are kept ---
  const small: Parameters<typeof placeRest>[1][number][] = [];
  const storage = (name: string, model: 'forumTent' | 'portalCrane', x: Span, z: Span): void => {
    const { buildings, place } = open(name, x, z);
    small.push(
      ...buildings.filter(({ height }) => height < SMALL).map((building) => ({ building, place })),
    );
    const [wide, , deep] = MODELS[model];
    const large = buildings.filter(({ height }) => height >= SMALL);
    spread(large, x, z, wide, (building, atX, atZ, size) => {
      const high = 6 + building.height * TALLEST;
      place(building, around(atX, atZ, wide * size, [0, high], deep * size));
      put(model, building, [atX, 0, atZ], { size, high });
    });
  };
  storage('Repositories', 'forumTent', MIDDLE, TENTS);
  storage('Image storage', 'portalCrane', VILLAGE.x, CRANES);
  placeRest('platzKiosk', small, APPS.x, [-9, -2]);
  return plan;
}
