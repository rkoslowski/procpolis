import * as THREE from 'three';

import { ContentKind } from './protocol/generated/procpolis/proto/content-kind.js';
import { Building, buildingOf, stageOf } from './layout/buildings';
import { CityLayout } from './layout/treemap';
import { City } from './scene/city';
import { random } from './scene/kit/builder';
import { FsStore, GROUND } from './store/fs-store';
import { LENSES, LensView } from './store/lens';
import { columns, dir, file, type Item } from './store/testing';

// A made-up city, for looking at the scene without a server and for measuring it with a million files:
// /bench.html?files=1000000&view=overview (or district, close), and &lens=0 to 2.
// /bench.html?view=kinds shows every kind of file in every size, small ones in front.

const query = new URLSearchParams(location.search);
const wanted = Number(query.get('files') ?? 300_000);
const view = query.get('view') ?? 'overview';

const element = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`#${id} is missing`);
  }
  return found;
};

/** How often each ending occurs, roughly as below /usr. */
const ENDINGS: readonly (readonly [string, number])[] = [
  ['.txt', 0.2],
  ['.conf', 0.12],
  ['.html', 0.1],
  ['.so', 0.1],
  ['.py', 0.16],
  ['.h', 0.06],
  ['.svg', 0.08],
  ['.gz', 0.04],
  ['', 0.14],
];

/** One file of each kind and size in one folder: a row per size, in the order of these endings. */
function everyKind(): FsStore {
  const endings = ['', '.so', '.py', '.txt', '.svg', '.gz', '.link', '.dat'];
  const sizes = [8e6, 3e5, 2e4, 4e3, 500];
  const items = sizes.flatMap((size, row) =>
    endings.map((ending, i): Item => {
      const id = 2 + row * endings.length + i;
      const item = file(id, 1, size, `${String(row)}${String(i)}${ending}`);
      if (ending === '.link') {
        return { ...item, size: 20, mode: 0o120777 };
      }
      return ending === '' ? { ...item, mode: 0o100755, program: PROGRAM } : item;
    }),
  );
  const store = new FsStore();
  store.applyCreates(columns([dir(1, 0, '/kinds'), ...items]));
  return store;
}

function makeStore(): FsStore {
  const r = random(7);
  const store = new FsStore();
  const folders = [1];
  let batch: Item[] = [dir(1, 0, '/made-up')];
  let id = 1;
  while (id < wanted) {
    const parent = folders[Math.floor(r() ** 1.5 * folders.length)] ?? 1;
    folders.push(++id);
    batch.push(dir(id, parent));
    const files = Math.floor(2 + 30 * r() ** 3 * (r() < 0.03 ? 12 : 1));
    for (let i = 0; i < files; i++) {
      let pick = r();
      const [ending] = ENDINGS.find(([, share]) => (pick -= share) < 0) ?? ['.txt'];
      // Many small files and few huge ones: the logarithm of the size is normally distributed.
      const normal = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
      const size = Math.floor(Math.exp(8 + 2.3 * normal));
      const item = file(++id, folders[folders.length - 1] ?? 1, size, `f${String(id)}${ending}`);
      // Those without an ending are programs.
      batch.push(ending === '' ? { ...item, mode: 0o100755, program: PROGRAM } : item);
    }
    if (batch.length > 4000) {
      store.applyCreates(columns(batch));
      batch = [];
    }
  }
  store.applyCreates(columns(batch));
  return store;
}
const PROGRAM = { kind: ContentKind.Program, interpreter: '', hardening: 0 };

const store = view === 'kinds' ? everyKind() : makeStore();
const layout = new CityLayout();
const touched = store.takeTouched();
const started = performance.now();
const changed = layout.update(store, touched);
const laidOut = performance.now();
const city = new City(element('canvas') as HTMLCanvasElement, element('labels'));
city.update(layout, store, changed, touched);
const written = performance.now();
const lens = LENSES[Number(query.get('lens') ?? -1)];
if (lens !== undefined) {
  city.setLens(new LensView(lens, store));
}

if (view === 'kinds') {
  const s = layout.side;
  city.lookFrom(new THREE.Vector3(0, s * 0.42, s * 0.78), new THREE.Vector3(0, 0, -s * 0.06));
} else if (view === 'close') {
  // A house of text in the middle stage near the middle of the city, with its neighbors.
  let best = GROUND;
  let nearest = Infinity;
  for (let row = 1; row < store.rowCount; row++) {
    const away = Math.hypot(layout.x[row] ?? 0, layout.z[row] ?? 0);
    const fits = buildingOf(store, row) === Building.Text && stageOf(layout.height[row] ?? 0) === 2;
    if (fits && away < nearest) {
      nearest = away;
      best = row;
    }
  }
  const x = (layout.x[best] ?? 0) + 3;
  const z = (layout.z[best] ?? 0) + 6;
  const base = layout.base[best] ?? 0;
  city.lookFrom(new THREE.Vector3(x - 9, base + 8, z + 19), new THREE.Vector3(x + 1, base + 4, z));
} else if (view === 'district') {
  // The folder with about 150 files that is nearest to the middle.
  let best = GROUND;
  let nearest = Infinity;
  for (let row = 1; row < store.rowCount; row++) {
    const files = layout.children(row).length;
    const away = Math.hypot(layout.x[row] ?? 0, layout.z[row] ?? 0);
    if (files > 100 && files < 220 && away < nearest) {
      nearest = away;
      best = row;
    }
  }
  const x = (layout.x[best] ?? 0) + (layout.width[best] ?? 0) / 2;
  const z = (layout.z[best] ?? 0) + (layout.depth[best] ?? 0) / 2;
  const base = layout.base[best] ?? 0;
  city.lookFrom(new THREE.Vector3(x - 70, base + 85, z + 150), new THREE.Vector3(x, base, z));
}

let frames = 0;
let since = performance.now();
city.start((now) => {
  frames += 1;
  if (now - since > 1000) {
    element('fps').textContent =
      `${((frames * 1000) / (now - since)).toFixed(0)} fps · ${String(store.size)} files and folders · ` +
      `layout ${(laidOut - started).toFixed(0)} ms, scene ${(written - laidOut).toFixed(0)} ms · ` +
      `${(city.modelTriangles / 1000).toFixed(0)}k triangles in models`;
    frames = 0;
    since = now;
  }
});
