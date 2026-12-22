import type { CivicPlan } from './civic-layout';
import { cells, METER, PLINTH, planOn, room, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Box, Rect } from './treemap';

// The Reichstag (ADR 0033, docs/visual-design.md): the kernel, and on the lawn in front of it what protects it.
// This says where each thing stands and which model it has; scene/kit/reichstag.ts builds the models. In meters,
// see landmark.ts. Pure TypeScript, no DOM and no Three.js.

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
  site: [222, 14, 211],
  parliament: [134, 50, 106],
  dome: [44, 28, 44],
  cone: [44, 28, 44],
  pane: [44, 28, 44],
  darkPane: [44, 28, 44],
  flag: [9, 16, 9],
  halfFlag: [9, 16, 9],
  pole: [9, 16, 9],
  check: [13, 6, 2.6],
  door: [2.2, 7, 0.4],
  office1: [6, 4, 6],
  office3: [6, 10, 6],
  office6: [6, 19, 6],
  radome: [8, 12, 8],
  barrier: [5, 3, 1.6],
  openBarrier: [5, 6, 1.6],
  scaffold: [9, 24, 2],
  cabin: [6, 2.8, 2.6],
} as const satisfies Record<string, Size>;
type Model = keyof typeof MODELS;

export function placeReichstag(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, middle, front, boxAt, around, put, open, placeRest } = planOn(
    quarter,
    ground,
    MODELS,
  );
  put('site', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // What found no place of its own stands behind the house.
  const others: { readonly building: Building; readonly place: (b: Building, box: Box) => void }[] =
    [];

  // --- the lawn: a flag for each protection ---
  const flags = open('Flags', [-64, 64], [-81, -13]);
  const onLawn = flags.buildings.filter((building) => building.id !== 'security/SELinux');
  const half = Math.ceil(onLawn.length / 2);
  const spots = [
    ...cells(half, [-63, -11], [-81, -13]),
    ...cells(onLawn.length - half, [11, 63], [-81, -13]),
  ];
  const flagOf = ({ shade }: Building): Model =>
    shade === 'good' ? 'flag' : shade === 'weak' ? 'halfFlag' : 'pole';
  onLawn.forEach((building, i) => {
    const [x, z] = spots[i] ?? [0, 0];
    flags.place(building, around(x, z, 2, [0, 16]));
    put(flagOf(building), building, [x, 0, z]);
  });
  // SELinux watches everyone, so its flag is the large one on the roof.
  for (const building of flags.buildings.filter((one) => !onLawn.includes(one))) {
    flags.place(building, around(0, STEPS - 26, 2.5, [ROOF, ROOF + 24]));
    put(flagOf(building), building, [0, ROOF, STEPS - 26], { size: 1.5 });
  }

  // --- the way to the door: first the barriers, then the checks in the order in which the kernel asks ---
  const barriers = open('Refusals', [-34, 34], [-11, -1]);
  const atBarriers = cells(barriers.buildings.length, [-34, 34], [-11, -1]);
  const barrierSize = room(atBarriers, 5) / 5;
  barriers.buildings.forEach((building, i) => {
    const [x, z] = atBarriers[i] ?? [0, 0];
    const refused = building.shade !== 'info';
    const model = refused ? 'barrier' : 'openBarrier';
    const [w, h, d] = MODELS[model];
    barriers.place(building, around(x, z, w * barrierSize, [0, h * barrierSize], d * barrierSize));
    put(model, building, [x, 0, z], { size: barrierSize });
  });
  const checks = open('Entrance checks', [-8, 8], [-81, -13]);
  checks.buildings.forEach((building, i) => {
    const z = -15 - ((i + 0.5) * 64) / checks.buildings.length;
    const size = Math.min(1, 64 / checks.buildings.length / 3.2);
    checks.place(building, around(0, z, 13 * size, [0, 6 * size], 2.6 * size));
    put('check', building, [0, 0, z], { size });
  });

  // --- the house ---
  const kernel = open('Kernel', [-62, 62], [STEPS - 104, STEPS - 20]);
  put('parliament', kernel.buildings[0] ?? null, [0, 0, STEPS - 53]);
  put('dome', kernel.buildings[0] ?? null, [0, ROOF, DOME_Z]);
  for (const building of kernel.buildings) {
    const sides: Span = [STEPS - 88.5, STEPS - 35.5];
    kernel.place(building, boxAt([-48.5, 48.5], [0, 25.5], [STEPS - 104, STEPS - 20]), {
      also: [boxAt([-62, -48.5], [0, 25.5], sides), boxAt([48.5, 62], [0, 25.5], sides)],
      // Where the inscription is on the real one.
      label: { x: middle, y: (PLINTH + 31) * METER, z: front + (STEPS - 8) * METER },
    });
    // The cone of mirrors in the dome is a red light while the kernel writes errors.
    const alarm = building.shade === 'weak';
    put('cone', building, [0, ROOF, DOME_Z], alarm ? { tint: 'alarm', lit: true } : {});
  }
  const staff = open('Staff', [49, 65], [STEPS - 35, STEPS - 18.5], 40);
  for (const building of staff.buildings) {
    const tower = (x: Span, z: number): Box => boxAt(x, [0, 39.5], [z - 16.5, z]);
    const [first, ...towers] = [STEPS - 18.5, STEPS - 89].flatMap((z) => [
      tower([49, 65], z),
      tower([-65, -49], z),
    ]);
    if (first !== undefined) {
      staff.place(building, first, { also: towers });
    }
  }
  const doors = open('Doors', [-17, 17], [STEPS - 19.9, STEPS - 9], 4);
  doors.buildings.forEach((building, i) => {
    if (i >= MOST_DOORS) {
      others.push({ building, place: doors.place });
      return;
    }
    const x = (i - (MOST_DOORS - 1) / 2) * 2.7;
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
  const dome = open('Dome', [-22, 22], [DOME_Z - 22, DOME_Z + 22], ROOF);
  for (let i = 0; i < Math.max(RIBS, dome.buildings.length); i++) {
    const building = dome.buildings[i];
    if (i >= RIBS) {
      if (building !== undefined) {
        others.push({ building, place: dome.place });
      }
      continue;
    }
    // From the front, then around.
    const turn = ((i + 0.5) * 2 * Math.PI) / RIBS;
    const isClear = building === undefined || building.shade === 'good';
    put(isClear ? 'pane' : 'darkPane', building ?? null, [0, ROOF, DOME_Z], {
      turn,
      ...(building?.shade === 'info' ? { tint: 'info' as const } : {}),
    });
    if (building !== undefined) {
      const [x, z] = [Math.sin(turn) * 18.6, DOME_Z + Math.cos(turn) * 18.6];
      dome.place(building, around(x, z, 3.3, [ROOF + 2.5, ROOF + 15]));
    }
  }
  const repairs = open('Repairs', [-48, -19], [STEPS - 20, STEPS - 17]);
  repairs.buildings.forEach((building, i) => {
    if (i >= 3) {
      others.push({ building, place: repairs.place });
      return;
    }
    const x = -24 - i * 9.6;
    repairs.place(building, around(x, STEPS - 18.6, 9, [0, 24], 2));
    put('scaffold', building, [x, 0, STEPS - 18.6]);
  });

  // --- the offices of the members, on both sides ---
  const strip: Span = [-207, -5];
  const modules = open('Modules', [-109, -72], strip, 0, [boxAt([72, 109], [0, 0.2], strip)]);
  const left = Math.ceil(modules.buildings.length / 2);
  const lots = [
    ...cells(left, [-109, -72], strip),
    ...cells(modules.buildings.length - left, [72, 109], strip),
  ];
  const lot = Math.min(room(lots.slice(0, left), 9), room(lots.slice(left), 9));
  modules.buildings.forEach((building, i) => {
    const [x, z] = lots[i] ?? [0, 0];
    const high = 2.5 + 38 * building.height;
    modules.place(building, around(x, z, lot, [0, high]));
    put(high < 6 ? 'office1' : high < 13 ? 'office3' : 'office6', building, [x, 0, z], {
      size: lot / 6,
      high,
      ...(building.shade === 'plain' ? {} : { tint: building.shade }),
    });
  });

  // --- behind the house: the listening station, and what processes brought along ---
  const back: Span = [-209, -192];
  const audit = open('Audit office', [-64, 8], back);
  const hills = cells(audit.buildings.length, [-64, 8], back);
  const hill = room(hills, 8);
  audit.buildings.forEach((building, i) => {
    const [x, z] = hills[i] ?? [0, 0];
    const size = (hill / 8) * (0.55 + 0.45 * Math.min(1, building.height / 0.6));
    audit.place(building, around(x, z, 8 * size, [0, 12 * size]));
    put('radome', building, [x, 0, z], {
      size,
      ...(building.shade === 'quiet' ? { tint: 'quiet' as const } : {}),
    });
  });
  const guests = open('eBPF programs', [12, 44], back);
  const yard = cells(guests.buildings.length, [12, 44], back);
  const cabin = room(yard, 6) / 6;
  guests.buildings.forEach((building, i) => {
    const [x, z] = yard[i] ?? [0, 0];
    const floors = 1 + Math.round(building.height * 4);
    guests.place(building, around(x, z, 6 * cabin, [0, 2.8 * cabin * floors], 2.6 * cabin));
    for (let k = 0; k < floors; k++) {
      put('cabin', building, [x, 2.8 * cabin * k, z], { size: cabin });
    }
  });
  placeRest('office3', others, [48, 66], back);
  return plan;
}
