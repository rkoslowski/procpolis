import type { CivicPlan } from './civic-layout';
import { litOf, METER, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The courtyards of the Hackesche Höfe (ADR 0033, docs/visual-design.md): who lives apart from the system has a yard with
// walls around it, and the walls show how well they hold. This says where each thing stands and which model it has;
// scene/kit/courtyards.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  courtSite: [122, 14, 166],
  court: [36, 19, 34],
  appCourt: [36, 19, 34],
  machineCourt: [36, 21, 34],
  courtWall: [13.6, 5, 1.6],
  courtBreach: [13.6, 5, 9],
  breachGlow: [13.6, 5, 9],
  gateShut: [7, 5.6, 1.2],
  gateHome: [7, 5.6, 9],
  homeLight: [7, 5.6, 9],
  courtLamp: [2, 2.6, 2],
  courtWindow: [2, 2.4, 0.2],
  pen: [13, 4.6, 13],
  penPanel: [5.6, 4.2, 0.5],
  courtShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Windows to the yard in the wing at its back, from the left. Their middle in x, their sill in y. */
export const YARD_WINDOWS = {
  x: [-7.2, -3.6, 0, 3.6, 7.2],
  y: [1.6, 5.6, 9.6],
  /** The wall that they are in, from the front of the court. */
  z: -24,
} as const;
/** Kinds of namespaces in the kernel: a fence has a panel for each. */
export const PANELS = 8;

const HOUSES: Span = [-162, -46];
const LEFT: Span = [-59, 15];
const RIGHT: Span = [19, 59];
const PENS: { readonly x: Span; readonly z: Span } = { x: [-58, 58], z: [-40, -4] };

type Court = 'court' | 'appCourt' | 'machineCourt';

/** Made to feel like the host: their gate stands open to your home. */
const isOpenToHome = ({ summary }: Building): boolean => /^(toolbox|distrobox)\b/.test(summary);

export function placeCourtyards(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, spread, open, placeRest } = planOn(quarter, ground, MODELS);
  put('courtSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  const build = (name: string, model: Court, x: Span, z: Span): void => {
    const { buildings, place } = open(name, x, z);
    const [wide, high, deep] = MODELS[model];
    // Those with a hole in the wall stand in front, or the others would hide it.
    const inOrder = [...buildings].sort(
      (a, b) => Number(b.shade === 'weak') - Number(a.shade === 'weak'),
    );
    spread(inOrder, x, z, wide * 1.08, (building, atX, atZ, fit) => {
      const size = fit * 1.08;
      place(building, around(atX, atZ, wide * size, [0, high * size], deep * size));
      put(model, building, [atX, 0, atZ], { size });
      const front = atZ + (deep / 2) * size;
      /** Something in the wall at the front, `away` meters behind it. */
      const attach = (
        part: keyof typeof MODELS,
        partX: number,
        partY: number,
        away: number,
        more: Parameters<typeof put>[3] = {},
      ): void => {
        put(part, building, [atX + partX * size, partY * size, front - away * size], {
          size,
          ...more,
        });
      };
      if (building.shade === 'weak') {
        attach('courtBreach', -10.2, 0, 3.5);
        attach('breachGlow', -10.2, 0, 3.5, { tint: 'alarm', lit: true });
      } else {
        attach('courtWall', -10.2, 0, 3);
      }
      if (isOpenToHome(building)) {
        attach('gateHome', 0, 0, 4);
        attach('homeLight', 0, 0, 4, { tint: 'light', lit: true });
      } else {
        attach('gateShut', 0, 0, 3);
      }
      attach('courtLamp', 4.6, 5, 3, { tint: building.shade, lit: true });
      const windows = YARD_WINDOWS.y.flatMap((y) => YARD_WINDOWS.x.map((wx) => [wx, y] as const));
      const lit = (building.people?.length ?? 0) === 0 ? 0 : litOf(building.height, windows.length);
      for (const [wx, y] of windows.slice(0, lit)) {
        attach('courtWindow', wx, y, -YARD_WINDOWS.z - 0.15, { tint: 'light', lit: true });
      }
    });
  };
  const count = (name: string): number =>
    quarter.sections.find((section) => section.name === name)?.buildings.length ?? 0;
  // Without virtual machines, or without apps, the others have the whole side.
  const [apps, machines] = [count('Flatpak apps'), count('Virtual machines')];
  const border = HOUSES[1] - ((HOUSES[1] - HOUSES[0]) * machines) / Math.max(1, apps + machines);
  build('Containers', 'court', LEFT, HOUSES);
  build('Virtual machines', 'machineCourt', RIGHT, [border, HOUSES[1]]);
  build('Flatpak apps', 'appCourt', RIGHT, [HOUSES[0], border]);

  // --- everyone else who shares namespaces: a hut, with a panel of fence for each of them ---
  const pens = open('Sandboxes', PENS.x, PENS.z);
  const [wide, high] = MODELS.pen;
  spread(pens.buildings, PENS.x, PENS.z, wide * 1.2, (building, x, z, fit) => {
    const size = fit * 1.2;
    pens.place(building, around(x, z, wide * size, [0, high * size]));
    put('pen', building, [x, 0, z], { size });
    const panels = Math.min(PANELS, Math.max(1, Math.round(building.height * PANELS)));
    for (let i = 0; i < panels; i++) {
      // Two on each side, beginning at the back.
      const turn = Math.PI - (Math.floor(i / 2) * Math.PI) / 2;
      const [along, out] = [((i % 2) * 2 - 1) * 2.9, 5.9];
      const at = [
        x + (Math.cos(turn) * along + Math.sin(turn) * out) * size,
        0,
        z + (Math.cos(turn) * out - Math.sin(turn) * along) * size,
      ] as const;
      put('penPanel', building, at, { size, turn, tint: building.shade });
    }
  });
  placeRest('courtShed', [], [-58, 58], [-45.5, -41]);
  return plan;
}
