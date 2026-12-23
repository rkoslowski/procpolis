import type { CivicPlan } from './civic-layout';
import { METER, PLINTH, planOn, textOf, type Size, type Span } from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// The old railway works in Friedrichshain, the RAW (ADR 0033, docs/visual-design.md): a machine for each device, with
// cables to what it is plugged into. This says where each thing stands and which model it has;
// scene/kit/railway-works.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  worksSite: [133, 14, 166],
  mainHall: [74, 27, 104],
  sideHall: [55, 24, 66],
  waterTower: [15, 38, 15],
  machine: [9, 8.5, 7.5],
  signalBox: [6, 4, 4.4],
  usbHub: [5, 8, 5],
  bench: [7, 5.4, 4.6],
  console: [5.4, 4.6, 4],
  studioCamera: [6, 8.4, 7],
  microphone: [4, 8.4, 4],
  onAir: [4.4, 1.8, 0.6],
  deviceLamp: [0.9, 0.9, 0.9],
  parcel: [5, 5, 5],
  footprint: [9, 0.5, 7.5],
  deviceCable: [1, 0.3, 0.5],
  worksShed: [6, 4, 6],
} as const satisfies Record<string, Size>;
type Model = keyof typeof MODELS;

const PCI: { readonly x: Span; readonly z: Span } = { x: [-62, 6], z: [-146, -50] };
const USB: { readonly x: Span; readonly z: Span } = { x: [13, 62], z: [-146, -86] };
const INPUT: { readonly x: Span; readonly z: Span } = { x: [13, 62], z: [-76, -44] };
const STUDIO: { readonly x: Span; readonly z: Span } = { x: [-62, -14], z: [-38, -6] };
const POST: { readonly x: Span; readonly z: Span } = { x: [22, 62], z: [-34, -8] };

const isGone = ({ height }: Building): boolean => height <= 0.02;
const nameOf = ({ id }: Building): string => id.slice(id.indexOf('/') + 1);

/** Each device right after what it is plugged into. */
function asTree(devices: readonly Building[]): Building[] {
  const names = new Set(devices.map(nameOf));
  const behind = new Map<string, Building[]>();
  for (const device of devices) {
    const parent = textOf(device, 'behind');
    const key = names.has(parent) && parent !== nameOf(device) ? parent : '';
    const siblings = behind.get(key);
    if (siblings === undefined) {
      behind.set(key, [device]);
    } else {
      siblings.push(device);
    }
  }
  const done = new Set<Building>();
  const visit = (key: string): void => {
    for (const device of behind.get(key) ?? []) {
      if (!done.has(device)) {
        done.add(device);
        visit(nameOf(device));
      }
    }
  };
  visit('');
  // Devices behind each other in a circle can't be, but a broken recording could say so.
  devices.forEach((device) => done.add(device));
  return [...done];
}

export function placeRailwayWorks(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, spread, open, placeRest } = planOn(quarter, ground, MODELS);
  put('worksSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  put('mainHall', null, [-28, 0, -98]);
  put('sideHall', null, [37.5, 0, -116]);
  put('waterTower', null, [8, 0, -158]);

  /** Puts a model for each thing of a section on its field. */
  const fillField = (
    name: string,
    { x, z }: typeof PCI,
    wide: number,
    modelOf: (building: Building) => Model,
    more: (building: Building, at: readonly [number, number], size: number) => void = () => {
      // Most things are only themselves.
    },
  ): void => {
    const { buildings, place } = open(name, x, z);
    const spots = new Map<string, readonly [number, number]>();
    spread(asTree(buildings), x, z, wide, (building, atX, atZ, size) => {
      const model = isGone(building) ? 'footprint' : modelOf(building);
      const [w, h, d] = MODELS[model];
      const fit = size * Math.min(1, wide / w);
      place(building, around(atX, atZ, w * fit, [0, h * fit], d * fit));
      // Gray: nobody has taken it, or it is gone.
      const quiet = building.shade === 'quiet' ? ({ tint: 'quiet' } as const) : {};
      put(model, building, [atX, 0, atZ], { size: fit, ...quiet });
      spots.set(nameOf(building), [atX, atZ]);
      const parent = spots.get(textOf(building, 'behind'));
      if (parent !== undefined) {
        const [fromX, fromZ] = parent;
        const [dx, dz] = [atX - fromX, atZ - fromZ];
        put('deviceCable', null, [(atX + fromX) / 2, 0.05, (atZ + fromZ) / 2], {
          wide: Math.hypot(dx, dz),
          turn: Math.atan2(-dz, dx),
        });
      }
      if (!isGone(building)) {
        more(building, [atX, atZ], fit);
      }
    });
  };

  /** A green lamp on what a driver runs. */
  const lamp =
    (y: number) =>
    (building: Building, [x, z]: readonly [number, number], size: number): void => {
      if (building.shade !== 'quiet') {
        put('deviceLamp', building, [x, y * size, z], { size, tint: 'good', lit: true });
      }
    };
  fillField(
    'PCI devices',
    PCI,
    10,
    ({ summary }) => (/bridge/i.test(summary) ? 'signalBox' : 'machine'),
    (building, at, size) => {
      const [, high] = MODELS[/bridge/i.test(building.summary) ? 'signalBox' : 'machine'];
      lamp(high - 0.9)(building, at, size);
    },
  );
  fillField(
    'USB devices',
    USB,
    8,
    (building) => (nameOf(building).startsWith('usb') ? 'usbHub' : 'bench'),
    (building, at, size) => {
      if (!nameOf(building).startsWith('usb')) {
        lamp(MODELS.bench[1] - 0.9)(building, at, size);
      }
    },
  );
  fillField('Input devices', INPUT, 6, () => 'console');
  fillField(
    'Cameras and microphones',
    STUDIO,
    8,
    ({ summary }) => (summary.startsWith('camera') ? 'studioCamera' : 'microphone'),
    (building, [x, z], size) => {
      // Somebody is watching or listening.
      if ((building.people?.length ?? 0) > 0) {
        const high = MODELS.studioCamera[1] - MODELS.onAir[1];
        put('onAir', building, [x, high * size, z], { size, tint: 'alarm', lit: true });
      }
    },
  );
  fillField('Firmware updates', POST, 7, () => 'parcel');
  placeRest('worksShed', [], [-62, -4], [-163, -153]);
  return plan;
}
