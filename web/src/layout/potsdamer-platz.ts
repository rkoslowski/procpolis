import type { CivicPlan } from './civic-layout';
import { litOf, METER, numberFor, PLINTH, planOn, type Size, type Span } from './landmark';
import { logarithmic, type Building, type Quarter } from './quarter';
import type { Rect } from './treemap';

// Potsdamer Platz (ADR 0033, ADR 0035, docs/visual-design.md): a glass tower for each installed app, the highest in the
// middle. What they are built on, their add-ons and their storage are details. This says where each tower stands and which
// parts it has; scene/kit/potsdamer-platz.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no
// Three.js.

/** Height of a floor. */
const FLOOR = 4;

/** The ground plans of the towers. Which one an app has says nothing, it only makes a skyline of them. */
export const SHAPES = ['bow', 'round', 'wedge', 'cut'] as const;
export type Shape = (typeof SHAPES)[number];
/** Pieces of a tower, from the ground up. The light goes behind the windows of a floor. */
const PARTS = {
  Lobby: [14, 6, 14],
  Floor: [14, FLOOR, 14],
  Light: [14, FLOOR, 14],
  Crown: [14, 6, 14],
} as const satisfies Record<string, Size>;
type Part = keyof typeof PARTS;

/** The models, with their width, height and depth. */
export const MODELS = {
  platzSite: [140, 14, 132] as Size,
  ...(Object.fromEntries(
    SHAPES.flatMap((shape) =>
      Object.entries(PARTS).map(([part, size]) => [`${shape}${part}`, size]),
    ),
  ) as Record<`${Shape}${Part}`, Size>),
};

/** How high the height 1 is, above the lobby. */
const TALLEST = 64;
const FIELD: { readonly x: Span; readonly z: Span } = { x: [-61, 61], z: [-128, -4] };

/** How many of `levels` have lights on: at least one if anybody is there, all with 100 processes. */
const lightsOf = ({ people = [] }: Building, levels: number): number =>
  people.length === 0 ? 0 : litOf(Math.max(0.1, logarithmic(people.length, 100)), levels);

export function placePotsdamerPlatz(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, open } = planOn(quarter, ground, MODELS);
  put('platzSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  const { buildings, place } = open('Installed apps', FIELD.x, FIELD.z);

  // The highest get the places nearest to the middle.
  const { spots, size } = towerSpots(buildings.length);
  const tallestFirst = [...buildings].sort((a, b) => b.height - a.height);
  tallestFirst.forEach((building, i) => {
    const [x, z] = spots[i] ?? [0, 0];
    const shape = SHAPES[numberFor(building.id) % SHAPES.length] ?? 'bow';
    const floors = Math.max(1, Math.round((building.height * TALLEST) / FLOOR));
    let y = 0;
    /** Only as wide as there is room, but as high as it was built. */
    const add = (part: Part, more: Parameters<typeof put>[3] = {}): void => {
      put(`${shape}${part}`, building, [x, y, z], { size, high: PARTS[part][1], ...more });
    };
    add('Lobby');
    y += PARTS.Lobby[1];
    const lit = lightsOf(building, floors);
    for (let k = 0; k < floors; k++) {
      add('Floor');
      if (k < lit) {
        add('Light', { tint: 'light', lit: true });
      }
      y += FLOOR;
    }
    add('Crown');
    place(building, around(x, z, PARTS.Floor[0] * size, [0, y + PARTS.Crown[1]]));
  });
  return plan;
}

/** Places for so many towers in staggered rows, those in the middle first, and how large the towers can be there. */
function towerSpots(count: number): { spots: (readonly [number, number])[]; size: number } {
  const [wide, deep] = [FIELD.x[1] - FIELD.x[0], FIELD.z[1] - FIELD.z[0]];
  const middle = (FIELD.z[0] + FIELD.z[1]) / 2;
  // Every second row is moved by half a step, which needs room for that half.
  let columns = 1;
  while (columns * columns < count) {
    columns++;
  }
  const step = Math.min(wide / (columns + 0.5), deep / columns, 26);
  const spots = Array.from({ length: columns * columns }, (_, i): readonly [number, number] => {
    const row = Math.floor(i / columns);
    return [
      ((i % columns) - (columns - 1) / 2 + (row % 2 === 0 ? -0.25 : 0.25)) * step,
      middle + (row - (columns - 1) / 2) * step,
    ];
  }).sort(([ax, az], [bx, bz]) => Math.hypot(ax, az - middle) - Math.hypot(bx, bz - middle));
  return { spots, size: Math.min(1, (step * 0.75) / PARTS.Floor[0]) };
}
