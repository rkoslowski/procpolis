import * as THREE from 'three';

import { ContentKind } from './protocol/generated/procpolis/proto/content-kind.js';
import { Building, buildingOf, stageOf } from './layout/buildings';
import { CityLayout } from './layout/treemap';
import { City } from './scene/city';
import { random } from './scene/kit/builder';
import { planQuarters } from './layout/civic';
import { placeQuarters } from './layout/civic-layout';
import { BLOCKS } from './layout/people';
import { DenialStore } from './store/denials';
import { FactStore } from './store/facts';
import { FsStore, GROUND } from './store/fs-store';
import { LENSES, LensView } from './store/lens';
import { columns, dir, facts, file, type Item } from './store/testing';

// A made-up city, for looking at the scene without a server and for measuring it with a million files:
// /bench.html?files=1000000&view=overview (or district, close), and &lens=0 to 2.
// /bench.html?view=kinds shows every kind of file in every size, small ones in front.
// /bench.html?view=reichstag shows the kernel of a made-up system that has some problems.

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

/** A kernel with something of everything to see. `calm` leaves out the problems. */
function madeUpKernel(calm: boolean): FactStore {
  const bad = <T>(problem: T, fine: T): T => (calm ? fine : problem);
  const store = new FactStore();
  const items = <T>(count: number, name: string, value: (i: number) => T): Record<string, T> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [name + String(i), value(i)]));
  const calls = (reading: number) =>
    Object.fromEntries(
      ['files', 'data', 'waiting', 'memory', 'processes', 'signals', 'network', 'rights', 'time']
        .concat(['system', '32-bit programs', 'other'])
        .map((kind, i) => [kind, { calls: i > 9 ? 0 : reading * 4 ** (10 - i) }]),
    );
  store.apply([
    facts('kernel', { '': { release: '7.2.15-bench', taint: 0 } }),
    facts('journal', { kernel: { errors: bad(3, 0), warnings: 5 } }),
    facts('security', {
      'Secure Boot': { value: bad('disabled', 'enabled') },
      SELinux: { value: 'enforcing' },
      lockdown: { value: bad('none', 'integrity') },
      'module signatures': { value: 'enforced' },
      'kernel.yama.ptrace_scope': { value: bad(0, 1) },
      'kernel.randomize_va_space': { value: 2 },
      'kernel.kptr_restrict': { value: 1 },
      'kernel.dmesg_restrict': { value: 1 },
      'kernel.unprivileged_bpf_disabled': { value: 2 },
      'fs.protected_symlinks': { value: 1 },
      'fs.protected_hardlinks': { value: 1 },
      'fs.protected_fifos': { value: 1 },
      'fs.protected_regular': { value: 1 },
      'kernel.sysrq': { value: bad(1, 16) },
      'net.ipv4.tcp_syncookies': { value: 1 },
      'vm.mmap_min_addr': { value: 65536 },
    }),
    facts('security modules', {
      ...Object.fromEntries(
        ['lockdown', 'capability', 'yama', 'selinux', 'bpf', 'landlock', 'ipe', 'ima', 'evm'].map(
          (name, i) => [name, { position: i + 1 }],
        ),
      ),
    }),
    facts(
      'vulnerabilities',
      items(19, 'hole ', (i) => ({
        state: !calm && i % 9 === 1 ? 'Vulnerable' : 'Not affected',
      })),
    ),
    facts(
      'modules',
      items(186, 'module', (i) => ({
        size: 2 ** (13 + ((i * 7) % 11)),
        ...(i === 40 ? { taint: 'OE' } : {}),
      })),
    ),
    facts('audit', {
      '': { watched: 1 },
      ...items(9, 'TYPE_', (i) => ({ records: 3 ** i })),
    }),
    facts('system calls', calls(0), 0n),
  ]);
  store.apply([facts('system calls', calls(1), 1_000_000_000n)]);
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

if (view === 'reichstag') {
  const crowd = new Map([[BLOCKS.staff, Array.from({ length: 290 }, (_, i) => i + 1)]]);
  const denials = new DenialStore();
  const calm = query.has('calm');
  denials.apply(
    Array.from({ length: calm ? 0 : 5 }, (_, i) => ({
      source: `system_u:system_r:app${String(i)}_t:s0`,
      target: 'system_u:object_r:etc_t:s0',
      targetClass: 'file',
      permissions: 'read',
      command: 'app',
      name: 'file',
      pid: 1,
      process: 0,
      permissive: i === 2,
      fromProgram: false,
    })),
  );
  const plan = placeQuarters(
    planQuarters(madeUpKernel(calm), crowd, undefined, undefined, undefined, denials.list()),
  );
  city.showPlaces(plan);
  // &from=x,y,z and &to=x,y,z in shares of the city.
  const vector = (name: string, otherwise: string): THREE.Vector3 => {
    const [x = 0, y = 0, z = 0] = (query.get(name) ?? otherwise).split(',').map(Number);
    return new THREE.Vector3(x, y, z).multiplyScalar(layout.side);
  };
  city.lookFrom(vector('from', '-0.14,0.13,-0.4'), vector('to', '0,0.02,-0.72'));
} else if (view === 'kinds') {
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
