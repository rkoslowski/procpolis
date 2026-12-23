import type { CivicPlan, Move } from './civic-layout';
import {
  METER,
  numberOf,
  PLINTH,
  planOn,
  textOf,
  type PlaceIt,
  type Size,
  type Span,
} from './landmark';
import type { Building, Quarter } from './quarter';
import type { Rect } from './treemap';

// A station of the U-Bahn, cut open (ADR 0033, docs/visual-design.md): each disk is a tunnel, and what is made from it
// lies above it, level by level, up to the street, where its files are. This says where each thing stands and which model it
// has; scene/kit/metro.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. Halls and tunnels are rows of bays. */
export const MODELS = {
  metroSite: [111, 14, 166],
  tunnelBay: [8, 14, 30],
  hallBay: [8, 14, 30],
  vaultBay: [8, 14, 30],
  stationLight: [8, 14, 30],
  soil: [10, 10, 30],
  metroCar: [17, 6.4, 5.4],
  metroLight: [17, 6.4, 5.4],
  trolley: [17, 1.6, 5.4],
  vaultWall: [10, 14, 3],
  vaultDoor: [12, 12, 3],
  vaultOpen: [12, 12, 14],
  shaft: [2.6, 10, 0.4],
  metroStairs: [8, 9, 10],
  metroShed: [6, 4, 6],
} as const satisfies Record<string, Size>;

/** Where the ground is cut open, and the yard in front of it. */
const CUT: { readonly x: Span; readonly z: Span } = { x: [-53, 53], z: [-160, -44] };
const YARD: Span = [-38, -4];
const LEVEL = MODELS.hallBay[1];
const DEEPEST = MODELS.hallBay[2];
/** As high as the cut may get, however many layers there are. */
const HIGHEST = 64;
/** Rows of disks that stand next to each other, and the share of a row that is not a path. */
const IN_A_ROW = 3;

/** How often a second the train of the busiest disk goes to the other end and back. */
const FASTEST = 0.25;

const LUKS = 'crypto_LUKS';
const isEncrypted = (device: Building): boolean => textOf(device, 'kind').startsWith('encrypted');
/** Something lies on it, or its files are mounted, or it holds swapped memory. */
const isUsed = ({ shade }: Building): boolean => shade !== 'quiet';
const isMounted = (device: Building): boolean =>
  device.inside === undefined && isUsed(device) && textOf(device, 'filesystem') !== 'swap';

const levelsOf = ({ inside = [] }: Building): number => 1 + Math.max(0, ...inside.map(levelsOf));

/** Divides a span: half of it in equal parts, so that small ones can be seen, and half of it by size. */
function divide(devices: readonly Building[], [from, to]: Span): (readonly [Building, Span])[] {
  const sizes = devices.map((device) => numberOf(device, 'block devices', 'size') ?? 0);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  let at = from;
  return devices.map((device, i) => {
    const share =
      total === 0 ? 1 / devices.length : 0.5 / devices.length + (0.5 * (sizes[i] ?? 0)) / total;
    const start = at;
    at += (to - from) * share;
    return [device, [start, at]];
  });
}

export function placeMetro(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, boxAt, put, fill, spread, open, placeRest } = planOn(
    quarter,
    ground,
    MODELS,
  );
  put('metroSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  const disks = open('Disks', CUT.x, CUT.z);
  const rows = Math.ceil(disks.buildings.length / IN_A_ROW);
  const apart = Math.min(DEEPEST + 14, (CUT.z[1] - CUT.z[0]) / Math.max(1, rows));
  const deep = Math.min(DEEPEST, apart * 0.7);
  for (let row = 0; row < rows; row++) {
    const inRow = disks.buildings.slice(row * IN_A_ROW, (row + 1) * IN_A_ROW);
    const levels = Math.max(...inRow.map(levelsOf));
    const high = Math.min(LEVEL, HIGHEST / levels);
    const front = CUT.z[1] - row * apart;
    const z: Span = [front - deep, front];
    const street = levels * high;

    /** A device on its level, and on top of it what is made from it, or the way up to the street. */
    const dig = (device: Building, x: Span, level: number, place: PlaceIt): void => {
      const [low, top] = [level * high, (level + 1) * high];
      const wide = x[1] - x[0];
      const middle = (x[0] + x[1]) / 2;
      place(device, boxAt(x, [low, top], z));
      const bays = Math.max(1, Math.round(wide / MODELS.hallBay[0]));
      for (let i = 0; i < bays; i++) {
        const span: Span = [x[0] + (i * wide) / bays, x[0] + ((i + 1) * wide) / bays];
        const box = boxAt(span, [low, top], z);
        fill(level === 0 ? 'tunnelBay' : isEncrypted(device) ? 'vaultBay' : 'hallBay', device, box);
        if (isUsed(device)) {
          fill('stationLight', device, box, { tint: 'light', lit: true });
        }
      }
      const scale = high / LEVEL;
      if (level === 0) {
        const [long] = MODELS.metroCar;
        const track = wide * 0.94;
        // Short enough to have somewhere to go.
        const most = Math.floor(track / (long * scale));
        const cars = Math.min(most, Math.max(1, Math.floor(most * 0.6)));
        const pace = device.pace ?? 0;
        const move: Move = {
          kind: 'drive',
          pace: FASTEST * pace,
          reach: ((track - cars * long * scale) / 2) * METER,
        };
        for (let i = 0; i < cars; i++) {
          const at = [
            middle + (i - (cars - 1) / 2) * long * scale,
            low + 1.2 * scale,
            front - deep * 0.3,
          ] as const;
          put('metroCar', device, at, { size: scale, move });
          if (pace > 0) {
            put('metroLight', device, at, { size: scale, move, tint: 'light', lit: true });
          }
        }
      }
      if (textOf(device, 'filesystem') === LUKS) {
        fill('vaultWall', device, boxAt(x, [low, top], [front - 4, front - 1]));
        const size = Math.min(scale, (wide * 0.9) / MODELS.vaultDoor[0]);
        const model = device.inside === undefined ? 'vaultDoor' : 'vaultOpen';
        put(
          model,
          device,
          [middle, low + 0.8 * size, front + (MODELS[model][2] / 2 - 2.6) * size],
          {
            size,
          },
        );
      }
      if (device.inside !== undefined) {
        for (const [inner, span] of divide(device.inside, x)) {
          dig(inner, span, level + 1, place);
        }
        return;
      }
      if (top < street - 0.01) {
        fill('soil', null, boxAt(x, [top, street], [z[0], front - 0.8]));
      }
      if (isMounted(device)) {
        const size = Math.min(1, (wide * 0.8) / MODELS.metroStairs[0], deep / 12);
        if (top < street - 0.01) {
          put('shaft', device, [middle, top, front - 0.6], {
            size,
            high: street - top,
            tint: 'light',
            lit: true,
          });
        }
        put('metroStairs', device, [middle, street, front - 6 * size], { size });
      }
    };
    for (const [disk, x] of divide(inRow, CUT.x)) {
      dig(disk, [x[0] + 0.6, x[1] - 0.6], 0, disks.place);
    }
    // The ground around it, so that it looks cut and not built.
    fill('soil', null, boxAt([CUT.x[0] - 1.6, CUT.x[1] + 1.6], [0, street], [z[0] - 5, z[0]]));
  }

  // --- what is no disk but behaves like one: cars in the yard ---
  const others = open('Other block devices', [-53, 53], YARD);
  const [long, tall, thick] = MODELS.metroCar;
  spread(others.buildings, [-53, 53], YARD, long * 1.1, (device, x, z, fit) => {
    const size = fit * 1.1;
    const isGone = device.height <= 0.02;
    const high = isGone ? MODELS.trolley[1] : tall;
    others.place(device, around(x, z, long * size, [0, high * size], thick * size));
    put(isGone ? 'trolley' : 'metroCar', device, [x, 0, z], { size });
    if (!isGone && isUsed(device)) {
      put('metroLight', device, [x, 0, z], { size, tint: 'light', lit: true });
    }
  });
  placeRest('metroShed', [], [-50, 50], [-165.5, -160.5]);
  return plan;
}
