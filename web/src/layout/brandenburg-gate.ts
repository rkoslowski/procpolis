import type { CivicPlan } from './civic-layout';
import { inSteps, litOf, METER, numberOf, PLINTH, planOn, type Size, type Span } from './landmark';
import type { Building, Quarter, Shade } from './quarter';
import type { Rect } from './treemap';

// The Brandenburg Gate and the Oberbaumbrücke (ADR 0033, docs/visual-design.md): the ways out of the city. In front of
// them wait the neighbors, behind them lie the doors, connections and local sockets. This says where each thing stands and
// which model it has; scene/kit/brandenburg-gate.ts builds the models. In meters, see landmark.ts. Pure TypeScript, no
// DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  gateSite: [133, 14, 166],
  brandenburg: [62, 25, 13],
  quadriga: [11, 9, 8],
  passageLight: [7, 13, 13],
  bridge: [27, 33, 13],
  viaduct: [57, 10, 6],
  bridgeLight: [2.6, 4.2, 13],
  bridgeFlag: [3.4, 6, 0.5],
  antenna: [6, 9, 2],
  signalBar: [0.8, 6, 0.8],
  tollHouse: [8, 8, 8],
  tollBar: [9, 3, 1],
  tollBarOpen: [9, 9, 1],
  tent: [7, 6, 7],
  routerCart: [8, 9, 7],
  doorway: [5, 7.4, 3],
  doorShut: [5, 7.4, 3],
  doorOpen: [5, 7.4, 3],
  van: [8.6, 4, 3.8],
  cargo: [5.4, 5, 3.4],
  stall: [6, 5.4, 5.4],
  awning: [6, 5.4, 5.4],
  gateHut: [6, 4, 6],
} as const satisfies Record<string, Size>;

const GATE = { x: -29, z: -62 } as const;
/** The roof beside the steps that carry the Quadriga. */
const ATTIC = 21.6;
/** The middle of each of the five passages, the widest one first, and its width. */
export const PASSAGES: readonly (readonly [x: number, wide: number])[] = [
  [0, 7],
  [-10.6, 5.6],
  [10.6, 5.6],
  [-20.4, 5.6],
  [20.4, 5.6],
];
/** Arches in the upper storey of a bridge, from the middle outward. */
export const ARCHES: readonly number[] = [0, -3.4, 3.4, -6.8, 6.8];
export const ARCHES_Y = 12;
export const RIVER: { readonly x: Span; readonly z: Span } = { x: [8, 65], z: [-78, -44] };

const NEIGHBORS: { readonly x: Span; readonly z: Span } = { x: [-20, 64], z: [-36, -4] };
const TOLL: { readonly x: Span; readonly z: Span } = { x: [-64, -26], z: [-40, -12] };
const DOORS: { readonly x: Span; readonly z: Span } = { x: [-64, 64], z: [-108, -82] };
const ROADS: { readonly x: Span; readonly z: Span } = { x: [-64, 64], z: [-133, -111] };
const MARKET: { readonly x: Span; readonly z: Span } = { x: [-64, 64], z: [-160, -136] };

/** Bridges that stand next to each other. */
const IN_A_ROW = 3;

/** How many of four bars a radio signal is worth, in dBm. */
const barsOf = (signal: number): number =>
  signal >= -55 ? 4 : signal >= -65 ? 3 : signal >= -75 ? 2 : 1;

const isMain = ({ summary }: Building): boolean => summary.startsWith('main gate');

export function placeBrandenburgGate(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, spread, open, placeRest } = planOn(quarter, ground, MODELS);
  put('gateSite', null, [0, -PLINTH, -ground.depth / METER / 2]);

  // --- the gates ---
  const gates = open('Interfaces', [-62, 65], [-78, -46]);
  const main = gates.buildings.find(isMain) ?? null;
  const antenna = (gate: Building, x: number, y: number, z: number, size: number): void => {
    const signal = numberOf(gate, 'Wi-Fi', 'signal in dBm');
    if (signal === null) {
      return;
    }
    put('antenna', gate, [x, y, z], { size });
    for (let i = 0; i < barsOf(signal); i++) {
      put('signalBar', gate, [x + (i * 1.2 - 1.8) * size, y + 1.4 * size, z + 0.9 * size], {
        size,
        high: (1.6 + i * 1.4) * size,
        tint: gate.shade === 'weak' ? 'alarm' : 'good',
        lit: true,
      });
    }
  };
  // The more traffic, the more passages are lit, and the hotter their color.
  const trafficOf = ({ height }: Building): number => Math.max(0, (height - 0.08) / 0.92);
  const [wide, high, deep] = MODELS.brandenburg;
  put('brandenburg', main, [GATE.x, 0, GATE.z]);
  put('quadriga', main, [GATE.x, high, GATE.z], main?.shade === 'weak' ? { tint: 'weak' } : {});
  if (main !== null) {
    gates.place(main, around(GATE.x, GATE.z, wide, [0, high], deep), {
      also: [around(GATE.x, GATE.z, 11, [high, high + MODELS.quadriga[1]], 8)],
    });
    const traffic = trafficOf(main);
    for (const [x, passage] of PASSAGES.slice(0, litOf(traffic, PASSAGES.length))) {
      put('passageLight', main, [GATE.x + x, 0, GATE.z], {
        wide: passage,
        tint: traffic,
        lit: true,
      });
    }
    antenna(main, GATE.x + 21, ATTIC, GATE.z, 1);
  }
  const [span, tall, thick] = MODELS.bridge;
  // Side by side they are one long bridge.
  const others = gates.buildings.filter((gate) => gate !== main);
  const rows = Math.ceil(others.length / IN_A_ROW);
  const apart = (RIVER.z[1] - RIVER.z[0]) / Math.max(1, rows);
  for (let row = 0; row < rows; row++) {
    const inRow = others.slice(row * IN_A_ROW, (row + 1) * IN_A_ROW);
    const size = Math.min(
      1,
      (RIVER.x[1] - RIVER.x[0]) / (inRow.length * span),
      (apart * 0.9) / thick,
    );
    const z = RIVER.z[1] - (row + 0.5) * apart;
    const low = -1.4 * size;
    const middle = (RIVER.x[0] + RIVER.x[1]) / 2;
    put('viaduct', null, [middle, low, z], { size, wide: RIVER.x[1] - RIVER.x[0] });
    inRow.forEach((gate, i) => {
      const x = middle + (i - (inRow.length - 1) / 2) * span * size;
      gates.place(gate, around(x, z, span * size, [low, low + tall * size], thick * size));
      put('bridge', gate, [x, low, z], { size });
      put('bridgeFlag', gate, [x, low + 18 * size, z], { size, tint: gate.shade });
      const traffic = trafficOf(gate);
      for (const arch of ARCHES.slice(0, litOf(traffic, ARCHES.length))) {
        put('bridgeLight', gate, [x + arch * size, low + ARCHES_Y * size, z], {
          size,
          tint: traffic,
          lit: true,
        });
      }
      antenna(gate, x + 4 * size, low + 18 * size, z, size * 0.8);
    });
  }

  // --- outside: who is near, and the toll houses that let them in or not ---
  const near = open('Neighbors', NEIGHBORS.x, NEIGHBORS.z);
  spread(near.buildings, NEIGHBORS.x, NEIGHBORS.z, 9, (building, x, z, size) => {
    const model = building.summary.endsWith('a router') ? 'routerCart' : 'tent';
    const [w, h, d] = MODELS[model];
    near.place(building, around(x, z, w * size, [0, h * size], d * size));
    put(model, building, [x, 0, z], { size, tint: building.shade });
  });
  const toll = open('Firewall', TOLL.x, TOLL.z);
  spread(toll.buildings, TOLL.x, TOLL.z, 19, (building, x, z, size) => {
    const [w, h, d] = MODELS.tollHouse;
    toll.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('tollHouse', building, [x, 0, z], { size });
    // A bar that is up: this zone lets in nearly everybody.
    const isOpen = building.shade === 'weak';
    put(isOpen ? 'tollBarOpen' : 'tollBar', building, [x + 5.2 * size, 0, z + 3 * size], {
      size,
      tint: building.shade,
    });
  });

  // --- inside: doors, what is on its way, and where local programs meet ---
  const doors = open('Doors', DOORS.x, DOORS.z);
  spread(doors.buildings, DOORS.x, DOORS.z, 6, (building, x, z, size) => {
    const [w, h, d] = MODELS.doorway;
    doors.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('doorway', building, [x, 0, z], { size });
    const isOpen = building.shade === 'weak';
    const look: { tint: Shade | 'alarm'; lit?: true } = isOpen
      ? { tint: 'alarm', lit: true }
      : { tint: building.shade };
    put(isOpen ? 'doorOpen' : 'doorShut', building, [x, 0, z], { size, ...look });
  });
  const roads = open('Connections', ROADS.x, ROADS.z);
  spread(roads.buildings, ROADS.x, ROADS.z, 9.4, (building, x, z, size) => {
    const [w, h, d] = MODELS.van;
    const load = MODELS.cargo[1] * inSteps(building.height) * size;
    const bed = 1.3 * size;
    roads.place(building, around(x, z, w * size, [0, Math.max(h * size, bed + load)], d * size));
    put('van', building, [x, 0, z], { size, ...(building.shade === 'quiet' && { tint: 'quiet' }) });
    put('cargo', building, [x + 1.3 * size, bed, z], { size, high: load, tint: building.shade });
  });
  const market = open('Local sockets', MARKET.x, MARKET.z);
  spread(market.buildings, MARKET.x, MARKET.z, 9, (building, x, z, room) => {
    // The more programs are connected, the larger the stall.
    const size = room * (0.7 + 0.6 * building.height);
    const [w, h, d] = MODELS.stall;
    market.place(building, around(x, z, w * size, [0, h * size], d * size));
    put('stall', building, [x, 0, z], { size });
    put('awning', building, [x, 0, z], { size, tint: building.shade });
  });
  placeRest('gateHut', [], [-64, 64], [-165.5, -161]);
  return plan;
}
