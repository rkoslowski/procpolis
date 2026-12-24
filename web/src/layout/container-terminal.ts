import type { CivicPlan } from './civic-layout';
import { bundled, cells, METER, PLINTH, planOn, room, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The container terminal (ADR 0035, docs/visual-design.md): one concrete yard, where containers are real containers and
// Flatpak apps are parcels. Open doors with a red glow mean that something leads out. This says where each thing stands
// and which model it has; scene/kit/container-terminal.ts builds the models. In meters, see landmark.ts. Pure TypeScript,
// no DOM and no Three.js.

/** Two and a half times as large as real ones, so that they can be seen from the river. */
export const CARGO = { long: 30, high: 6.5, deep: 6.2 } as const;
const CRATE = 2.6;

/** The models, with their width, height and depth. */
export const MODELS = {
  terminalSite: [130, 14, 136],
  cargoBlue: [31, 7, 7],
  cargoGreen: [31, 7, 7],
  cargoOcher: [31, 7, 7],
  cargoOpenBlue: [31, 7, 7],
  cargoOpenGreen: [31, 7, 7],
  cargoOpenOcher: [31, 7, 7],
  cargoCold: [31, 10, 7],
  cargoPower: [7, 5, 5],
  cargoShut: [0.6, 7, 7],
  cargoAjar: [3, 7, 13],
  cargoGlow: [9, 7, 13],
  appParcel: [14, 6.4, 12],
  appParcelOpen: [18, 8.6, 12],
  appParcelGlow: [18, 8.6, 12],
  sandpit: [28, 5, 22],
  crateBlue: [12.6, CRATE, 12.6],
  crateRed: [12.6, CRATE, 12.6],
  crateSand: [12.6, CRATE, 12.6],
  portalCrane: [30, 46, 22],
} as const satisfies Record<string, Size>;

/** From the back to the front: images with their crane, containers, and in front apps and the sandpit. */
const IMAGES: { readonly x: Span; readonly z: Span } = { x: [-61, 24], z: [-132, -92] };
const CRANE = { x: 45, z: -112 } as const;
const BOXES: Span = [-82, -44];
const APPS: { readonly x: Span; readonly z: Span } = { x: [-61, 24], z: [-36, -5] };
const PIT = { x: 44, z: -21 } as const;
const YARD: Span = [-62, 62];

const MOST = { boxes: 12, machines: 4, apps: 12, images: 48 } as const;
/** How high the height 1 is, in meters: 10 GB. */
const TALLEST = 40;

/** Colors of the containers. They mean nothing. */
const CLOSED = ['cargoBlue', 'cargoGreen', 'cargoOcher'] as const;
const OPEN = ['cargoOpenBlue', 'cargoOpenGreen', 'cargoOpenOcher'] as const;
const CRATES = ['crateBlue', 'crateRed', 'crateSand'] as const;

/** Made to feel like the host: their side is open, because they share the home folder on purpose. */
const sharesHome = ({ summary }: Building): boolean => /^(toolbox|distrobox)\b/.test(summary);

export function placeTerminal(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, spread, open } = planOn(quarter, ground, MODELS);
  put('terminalSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  const count = (name: string): number =>
    quarter.sections.find((section) => section.name === name)?.buildings.length ?? 0;

  // --- containers, and virtual machines on the right of them ---
  const machines = Math.min(MOST.machines, count('Virtual machines'));
  const boxes = Math.min(MOST.boxes, count('Containers'));
  const share = machines === 0 ? 0 : Math.max(0.28, (machines / (machines + boxes)) * 0.9);
  const border = boxes === 0 ? YARD[0] : YARD[1] - share * (YARD[1] - YARD[0]);
  /** Rows of containers. Their doors look to the west, where the start camera is. */
  const park = (
    name: string,
    most: number,
    x: Span,
    draw: (
      building: Building,
      add: (part: keyof typeof MODELS, partX: number, more?: Parameters<typeof put>[3]) => void,
      i: number,
    ) => void,
  ): void => {
    const { buildings, place } = open(name, x, BOXES);
    const all = bundled(buildings, most);
    // Three times as long as deep, with room for the doors: so the field is stretched for `cells`.
    const [wide, deep] = [38, 13];
    const stretch = wide / deep;
    const spots = cells(all.length, x, [BOXES[0] * stretch, BOXES[1] * stretch]);
    const fits = Math.min(x[1] - x[0], (BOXES[1] - BOXES[0]) * stretch);
    const size = Math.min(1.15, (all.length > 1 ? room(spots, Infinity) / 0.75 : fits) / wide);
    all.forEach((building, i) => {
      const [atX, stretched] = spots[i] ?? [0, 0];
      const z = stretched / stretch;
      const box = around(
        atX,
        z,
        CARGO.long * size,
        [0, (CARGO.high + 0.4) * size],
        CARGO.deep * size,
      );
      // The name is on its side.
      place(building, box, {
        label: { x: box.x + box.width / 2, y: box.base + box.height / 2, z: box.z + box.depth },
      });
      draw(
        building,
        (part, partX, more = {}) => {
          put(part, building, [atX + partX * size, 0, z], { size, ...more });
        },
        i,
      );
    });
  };
  park('Containers', MOST.boxes, [YARD[0], border], (building, add, i) => {
    add((sharesHome(building) ? OPEN : CLOSED)[i % CLOSED.length] ?? 'cargoBlue', 0);
    const end = -CARGO.long / 2;
    if (building.shade === 'weak') {
      add('cargoAjar', end - 1.3);
      add('cargoGlow', end - 4.4, { tint: 'alarm', lit: true });
    } else {
      add('cargoShut', end - 0.2);
    }
  });
  park('Virtual machines', MOST.machines, [border, YARD[1]], (_, add) => {
    add('cargoCold', 0);
    add('cargoPower', CARGO.long / 2 + 3.8);
  });

  // --- Flatpak apps: parcels on pallets ---
  const apps = open('Flatpak apps', APPS.x, APPS.z);
  spread(bundled(apps.buildings, MOST.apps), APPS.x, APPS.z, 19, (building, x, z, size) => {
    const isOpen = building.shade === 'weak';
    const [wide, high, deep] = MODELS.appParcel;
    apps.place(building, around(x, z, wide * size, [0, high * size], deep * size));
    put(isOpen ? 'appParcelOpen' : 'appParcel', building, [x, 0, z], { size });
    if (isOpen) {
      put('appParcelGlow', building, [x, 0, z], { size, tint: 'alarm', lit: true });
    }
  });

  // --- all other sandboxes together ---
  const [pitWide, , pitDeep] = MODELS.sandpit;
  const pit = open(
    'Sandboxes',
    [PIT.x - pitWide / 2, PIT.x + pitWide / 2],
    [PIT.z - pitDeep / 2, PIT.z + pitDeep / 2],
    0,
    [],
    [PIT.x, 3, PIT.z],
  );
  if (pit.buildings.length > 0) {
    put('sandpit', null, [PIT.x, 0, PIT.z]);
  }

  // --- container images: a stack each, turned from level to level, small ones in front ---
  const images = open('Container images', IMAGES.x, IMAGES.z);
  const crate = MODELS.crateBlue[0];
  const stacks: (() => void)[] = [];
  const inOrder = [...bundled(images.buildings, MOST.images)].sort((a, b) => a.height - b.height);
  spread(inOrder, IMAGES.x, IMAGES.z, crate, (building, x, z, size) => {
    const levels = Math.max(1, Math.round((building.height * TALLEST) / CRATE));
    for (let i = 0; i < levels; i++) {
      put(CRATES[i % CRATES.length] ?? 'crateBlue', building, [x, i * CRATE, z], {
        size,
        high: CRATE,
        turn: ((i % 2) * Math.PI) / 2,
        ...(building.shade === 'quiet' ? { tint: 'quiet' } : {}),
      });
    }
    const box = around(x, z, crate * size, [0, levels * CRATE]);
    stacks.push(() => {
      images.place(building, box);
    });
  });
  // The list of a section has the order of its places, and there the largest are of most interest.
  stacks.reverse().forEach((place) => {
    place();
  });
  const [wide, high, deep] = MODELS.portalCrane;
  const storage = open(
    'Image storage',
    [CRANE.x - wide / 2, CRANE.x + wide / 2],
    [CRANE.z - deep / 2, CRANE.z + deep / 2],
  );
  const [largest] = storage.buildings;
  if (largest !== undefined) {
    storage.place(largest, around(CRANE.x, CRANE.z, wide, [0, high], deep));
    put('portalCrane', largest, [CRANE.x, 0, CRANE.z]);
  }
  return plan;
}
