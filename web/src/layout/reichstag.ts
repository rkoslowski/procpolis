import type { CivicPlan } from './civic-layout';
import { inSteps, METER, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Quarter } from './quarter';
import type { Box, Rect } from './treemap';

// The Reichstag (ADR 0033, docs/visual-design.md): the kernel, in front of it what protects it, and beside it the office
// building of its modules. This says where each thing stands and which model it has; scene/kit/reichstag.ts builds the
// models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The middle of the house. The office building stands to its left. */
export const HOUSE = 18;
const OFFICES = -73;
/** Where the lowest step to the portico begins. */
const STEPS = -84;
/** The dome stands on the roof, around this point. */
const ROOF = 26;
const DOME_Z = STEPS - 62;
/** Ribs of the dome, and so panes between them. */
export const RIBS = 24;
const MOST_DOORS = 12;

/** The models, with their width, height and depth. */
export const MODELS = {
  site: [176, 14, 192],
  parliament: [134, 50, 106],
  dome: [44, 28, 44],
  cone: [44, 28, 44],
  pane: [44, 28, 44],
  darkPane: [44, 28, 44],
  flag: [9, 16, 9],
  halfFlag: [9, 16, 9],
  pole: [9, 16, 9],
  bollard: [1.6, 3.2, 1.6],
  bollardRing: [1.6, 0.4, 1.6],
  pavilion: [32, 8, 16],
  pavilionEdge: [32, 0.8, 16],
  door: [2.2, 7, 0.4],
  officeHall: [26, 24, 9],
  officeWing: [24, 23, 26],
  officeWindow: [2.3, 2.2, 0.3],
  scaffold: [9, 24, 2],
} as const satisfies Record<string, Size>;

/** The windows of one side of a wing of the office building: where they begin, and how far they are apart. */
export const WING = { bays: 8, floors: 6, wide: 3, high: 3.4, first: 1.3 } as const;
const WINDOWS = WING.bays * WING.floors;
const [WING_WIDE, , WING_DEEP] = MODELS.officeWing;
const [, HALL_HIGH, HALL_DEEP] = MODELS.officeHall;
const MOST_WINGS = 6;
/** The front of the first wing, behind the glass hall. */
const WINGS_Z = -6 - HALL_DEEP;

/** Bollards per row and side of the way to the door, and how far they are apart. */
const IN_A_ROW = 16;
const APART = 3.5;
const MOST_ROWS = 4;
/** How far a bollard sticks out of the ground. */
const HEIGHTS = { good: 1, weak: 0.5 } as const;
const SUNK = 0.08;

const PAVILION = [HOUSE + 36, -46] as const;

export function placeReichstag(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, middle, front, boxAt, around, put, open } = planOn(quarter, ground, MODELS);
  const house = ([x0, x1]: Span, y: Span, z: Span): Box => boxAt([HOUSE + x0, HOUSE + x1], y, z);
  put('site', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- a bollard for each protection, in rows before the lawn ---
  const protections = open('Protections', [HOUSE - 64, HOUSE + 64], [-9, -2]);
  const inFront = protections.buildings.filter(({ id }) => id !== 'security/SELinux');
  inFront.slice(0, 2 * IN_A_ROW * MOST_ROWS).forEach((building, i) => {
    const row = Math.floor(i / (2 * IN_A_ROW));
    const spot = (i % (2 * IN_A_ROW)) - IN_A_ROW;
    // The way to the door stays free.
    const x = HOUSE + (spot + 0.5) * APART + (spot < 0 ? -5 : 5);
    const z = -4 - 3 * row;
    const [wide, high] = MODELS.bollard;
    const holds = building.shade === 'good' || building.shade === 'weak' ? building.shade : null;
    const up = high * (holds === null ? SUNK : HEIGHTS[holds]);
    protections.place(building, around(x, z, wide, [0, up]));
    // Sunk, the rest of it is in the ground.
    put('bollard', building, [x, up - high, z]);
    if (holds !== null) {
      put('bollardRing', building, [x, up - 0.9, z], { tint: holds, lit: true });
    }
  });
  // SELinux watches everyone: its flag flies on the roof.
  for (const building of protections.buildings.filter(({ id }) => id === 'security/SELinux')) {
    protections.place(building, around(HOUSE, STEPS - 26, 2.5, [ROOF, ROOF + 24]));
    const { shade } = building;
    const model = shade === 'good' ? 'flag' : shade === 'weak' ? 'halfFlag' : 'pole';
    put(model, building, [HOUSE, ROOF, STEPS - 26], { size: 1.5 });
  }

  // --- the visitor pavilion: who checks every request, and what was refused ---
  const [wide, high, deep] = MODELS.pavilion;
  const [atX, atZ] = PAVILION;
  const visitors = open(
    'Visitor pavilion',
    [atX - wide / 2, atX + wide / 2],
    [atZ - deep / 2, atZ + deep / 2],
    0,
    [around(atX, atZ, wide, [0, high], deep)],
  );
  if (visitors.buildings.length > 0) {
    put('pavilion', null, [atX, 0, atZ]);
    const refused = visitors.buildings.some(({ pace }) => (pace ?? 0) > 0);
    put(
      'pavilionEdge',
      null,
      [atX, high - 1, atZ],
      refused ? { tint: 'alarm', lit: true, move: { kind: 'blink', pace: 0.8 } } : {},
    );
  }

  // --- the house. The more the threads of the kernel work, the more windows are lit ---
  const threads = quarter.sections.find(({ name }) => name === 'Kernel threads')?.buildings[0];
  const work = threads?.level ?? null;
  const kernel = open('Kernel', [HOUSE - 62, HOUSE + 62], [STEPS - 104, STEPS - 20]);
  put('parliament', kernel.buildings[0] ?? null, [HOUSE, 0, STEPS - 53], {
    windows: work === null ? 0 : inSteps(0.06 + 0.94 * Math.sqrt(work)),
  });
  put('dome', kernel.buildings[0] ?? null, [HOUSE, ROOF, DOME_Z]);
  for (const building of kernel.buildings) {
    const sides: Span = [STEPS - 88.5, STEPS - 35.5];
    const tower = (x: Span, z: number): Box => house(x, [0, 39.5], [z - 16.5, z]);
    kernel.place(building, house([-48.5, 48.5], [0, 25.5], [STEPS - 104, STEPS - 20]), {
      also: [
        house([-62, -48.5], [0, 25.5], sides),
        house([48.5, 62], [0, 25.5], sides),
        ...[STEPS - 18.5, STEPS - 89].flatMap((z) => [tower([49, 65], z), tower([-65, -49], z)]),
      ],
      // Where the inscription is on the real one.
      label: {
        x: middle + HOUSE * METER,
        y: (PLINTH + 31) * METER,
        z: front + (STEPS - 8) * METER,
      },
    });
    // The cone of mirrors in the dome is a red light while the kernel writes errors.
    const alarm = building.shade === 'weak';
    put('cone', building, [HOUSE, ROOF, DOME_Z], alarm ? { tint: 'alarm', lit: true } : {});
  }
  const doors = open('Doors', [HOUSE - 17, HOUSE + 17], [STEPS - 19.9, STEPS - 9], 4);
  doors.buildings.slice(0, MOST_DOORS).forEach((building, i) => {
    const x = HOUSE + (i - (MOST_DOORS - 1) / 2) * 2.7;
    const z = STEPS - 19.6;
    doors.place(building, around(x, z, 2.4, [4.2, 11.4], 0.6));
    if (building.shade !== 'quiet') {
      put('door', building, [x, 4.2, z], {
        wide: 2.2 * (0.15 + 0.85 * building.height),
        tint: 'light',
        lit: true,
      });
    }
  });
  const dome = open('Dome', [HOUSE - 22, HOUSE + 22], [DOME_Z - 22, DOME_Z + 22], ROOF);
  for (let i = 0; i < RIBS; i++) {
    const building = dome.buildings[i];
    // From the front, then around.
    const turn = ((i + 0.5) * 2 * Math.PI) / RIBS;
    const isClear = building === undefined || building.shade === 'good';
    put(isClear ? 'pane' : 'darkPane', building ?? null, [HOUSE, ROOF, DOME_Z], {
      turn,
      ...(building?.shade === 'info' ? { tint: 'info' as const } : {}),
    });
    if (building !== undefined) {
      const [x, z] = [HOUSE + Math.sin(turn) * 18.6, DOME_Z + Math.cos(turn) * 18.6];
      dome.place(building, around(x, z, 3.3, [ROOF + 2.5, ROOF + 15]));
    }
  }
  const repairs = open('Repairs', [HOUSE - 48, HOUSE - 19], [STEPS - 20, STEPS - 17]);
  repairs.buildings.slice(0, 3).forEach((building, i) => {
    const x = HOUSE - 24 - i * 9.6;
    repairs.place(building, around(x, STEPS - 18.6, 9, [0, 24], 2));
    put('scaffold', building, [x, 0, STEPS - 18.6]);
  });

  // --- the office building: as long as it takes to give every module a window ---
  const count = quarter.sections.find(({ name }) => name === 'Modules')?.buildings.length ?? 0;
  if (count === 0) {
    return plan;
  }
  const wings = Math.min(MOST_WINGS, Math.ceil(count / WINDOWS));
  const x: Span = [OFFICES - WING_WIDE / 2, OFFICES + WING_WIDE / 2];
  const z: Span = [WINGS_Z - wings * WING_DEEP, WINGS_Z];
  const modules = open('Modules', x, [z[0], -4], 0, [
    boxAt(x, [0, HALL_HIGH - 1], [z[0], WINGS_Z + HALL_DEEP]),
  ]);
  put('officeHall', null, [OFFICES, 0, WINGS_Z + HALL_DEEP / 2]);
  for (let i = 0; i < wings; i++) {
    put('officeWing', null, [OFFICES, 0, WINGS_Z - (i + 0.5) * WING_DEEP]);
  }
  // First the side that looks at the lawn, from the front to the back.
  modules.buildings.slice(0, 2 * wings * WINDOWS).forEach((building, i) => {
    const side = i < wings * WINDOWS ? 1 : -1;
    const spot = i % (wings * WINDOWS);
    const bay = Math.floor(spot / WING.floors);
    const wing = Math.floor(bay / WING.bays);
    const [w, h, d] = MODELS.officeWindow;
    const atX = OFFICES + side * (WING_WIDE / 2 + d / 2);
    const y = WING.first + (WING.floors - 1 - (spot % WING.floors)) * WING.high;
    const atZ = WINGS_Z - wing * WING_DEEP - ((bay % WING.bays) + 0.5) * WING.wide;
    modules.place(building, around(atX, atZ, d, [y, y + h], w));
    put('officeWindow', building, [atX, y, atZ], {
      turn: (side * Math.PI) / 2,
      ...(building.shade === 'weak'
        ? { tint: 'weak', lit: true }
        : building.level === 1
          ? { tint: 'light', lit: true }
          : {}),
    });
  });
  return plan;
}
