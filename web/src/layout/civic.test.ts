import { describe, expect, it } from 'vitest';

import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { FactStore, type FactGroup } from '../store/facts';
import { ProcessStore } from '../store/processes';
import { activity, facts, mount, process } from '../store/testing';
import { CENTER } from './center';
import { placeWesthafen } from './westhafen';
import { planQuarters } from './civic';
import { isGround, pickPlace, placeQuarters, type Place } from './civic-layout';
import { modelsIn, plotOf, thing } from './landmark-testing';
import { BLOCKS, type Crowd, type Home } from './people';
import type { Building, Quarter } from './quarter';
import type { Box } from './treemap';

const storeWith = (...groups: FactGroup[]): FactStore => {
  const store = new FactStore();
  store.apply(groups);
  return store;
};

/** With those that stand on others. */
const withInside = (building: Building): Building[] => [
  building,
  ...(building.inside ?? []).flatMap(withInside),
];
const buildingsOf = (quarters: readonly Quarter[]): Building[] =>
  quarters.flatMap(({ sections }) =>
    sections.flatMap(({ buildings }) => buildings.flatMap(withInside)),
  );

const find = (store: FactStore, id: string): Building => {
  const found = buildingsOf(planQuarters(store)).find((building) => building.id === id);
  if (found === undefined) {
    throw new Error(`no building ${id}`);
  }
  return found;
};

const times = (user: number, idle: number) => ({
  user,
  nice: 0,
  system: 0,
  idle,
  iowait: 0,
  irq: 0,
  softirq: 0,
  steal: 0,
});

/** A small system with something for every quarter. */
const SYSTEM: readonly FactGroup[] = [
  facts('cpu', { '': { ...times(1, 1), interrupts: 5 }, cpu0: times(1, 1), cpu1: times(1, 1) }),
  facts('interfaces', { wlan0: { kind: 'Wi-Fi', state: 'up', received: 1, sent: 1 } }),
  facts('Wi-Fi', { wlan0: { network: 'Home', 'signal in dBm': -55 } }),
  facts('cameras and microphones', { video1: { kind: 'camera', name: 'Cam' } }),
  facts('firmware updates', { 'Some SSD': { version: '1', update: '2' } }),
  facts('run queues', { cpu0: { 'waited for it': 5 }, cpu1: { 'waited for it': 6 } }),
  facts('energy', { 'package-0': { energy: 5 }, 'package-0 core': { energy: 3 } }),
  facts('free blocks', { '': { 'free blocks of 4 KiB': 7 } }),
  facts('slab caches', { dentry: { memory: 4096, objects: 20 } }),
  facts('firmware', { 'System firmware': { version: '1.2' } }),
  facts('load', { '': { 'load 1 min': 3, uptime: 100 } }),
  facts('processors', { '': { online: '0-1' }, cpu0: { core: 1 }, cpu1: { core: 0 } }),
  facts('pressure', { cpu: { 'some avg10': 25 }, 'new kind': { 'some avg10': 0 } }),
  facts('interrupts', {
    1: { count: 10, device: 'i8042' },
    LOC: { count: 10, device: 'Local timer interrupts' },
    silent: { count: 0 },
    cpu0: { interrupts: 20 },
  }),
  facts('softirqs', { TIMER: { count: 3 } }),
  facts('memory', {
    '': { MemTotal: 1000, MemAvailable: 250, MemFree: 100, Cached: 300, Shmem: 50, NewKey: 1 },
  }),
  facts('paging', { '': { pgpgin: 1, pgmajfault: 2, 'new counter': 3 } }),
  facts('swap', { '/dev/zram0': { size: 100, used: 10 } }),
  facts('security', {
    'Secure Boot': { value: 'on' },
    lockdown: { value: 'none' },
    'kernel.new': { value: 1 },
  }),
  facts('security modules', { selinux: { position: 3 } }),
  facts('vulnerabilities', { meltdown: { state: 'Not affected' } }),
  facts('kernel config', { CFI: { value: 'y' }, RUST: { value: 'y' } }),
  facts('kernel', { '': { release: '7.2', taint: 4096 } }),
  facts('modules', { evdi: { size: 8192, taint: 'OE' }, ext4: { size: 4096 } }),
  facts('livepatches', { fix: { state: 'on' } }),
  facts('images', {
    'a.0': { state: 'running', system: 'Bluefin', version: '44', arrived: 1_700_000_000 },
  }),
  facts('boot entries', { 'ostree-1': { title: 'Bluefin 44' } }),
  facts('boot', {
    'this boot': { firmware: 20, loader: 6, kernel: 1, userspace: 27, 'in all': 54 },
  }),
  facts('power', { BAT0: { charge: 80, status: 'Charging' }, AC: { online: 1 } }),
  {
    ...facts('sensors', {}),
    facts: [
      { item: 'cpu', key: 'temperature', value: 60, unit: FactUnit.Celsius, counter: false },
      { item: 'cpu', key: 'critical', value: 100, unit: FactUnit.Celsius, counter: false },
      { item: 'fan', key: 'speed', value: 3000, unit: FactUnit.Rpm, counter: false },
      { item: 'broken', key: 'temperature', value: 'cold', unit: FactUnit.None, counter: false },
    ],
  },
  facts('users', { root: { id: 0, group: 0 }, anna: { id: 1000, group: 1000, shell: '/bin/zsh' } }),
  facts('groups', { wheel: { id: 10, members: 'anna' }, empty: { id: 11 } }),
  facts('control groups', {
    '/': { 'processor time': 5 },
    '/a.slice': { memory: 2 ** 30 },
    '/b.service': { memory: 2 ** 20, 'processor time': 1 },
    '/a.slice/c.slice': { memory: 2 ** 29 },
    '/a.slice/d.scope': { memory: 2 ** 29 },
    '/a.slice/c.slice/e.service': { memory: 2 ** 28 },
  }),
  facts('file locks', {
    '/srv/a.db': { kind: 'POSIX', 'locked for writing by': '7', waiting: '8' },
    'inode 5 on 00:24': { kind: 'OFDLCK' },
  }),
  facts('bus names', { 'org.example.Web': { process: 1 } }),
  facts('journal', {
    kernel: { errors: 1, warnings: 0, 'last message': 'a disk failed' },
    'b.service': { errors: 2, warnings: 0 },
    'gone.service': { errors: 0, warnings: 1 },
    'a-program': { errors: 0, warnings: 4 },
  }),
  facts('crashes', { '/usr/bin/editor': { times: 2, signal: 'SIGSEGV' } }),
  facts('pci devices', { '0000:c4:00.0': { kind: 'VGA compatible controller', driver: 'amdgpu' } }),
  facts('usb devices', { usb1: { kind: 'hub' }, '1-3': { model: 'Hub', behind: 'usb1' } }),
  facts('input devices', { event3: { name: 'A keyboard', kind: 'keyboard' } }),
  facts('gpus', {
    card0: { driver: 'evdi', displays: 'DVI-I-1' },
    card1: {
      driver: 'amdgpu',
      device: '0000:c4:00.0',
      power: 'active',
      busy: 25,
      clock: 2.7e9,
      memory: 2 ** 30,
      'memory used': 2 ** 29,
      displays: 'eDP-1',
    },
    card2: { driver: 'nvidia', device: '0000:01:00.0', power: 'suspended' },
  }),
  facts('block devices', {
    vda: { kind: 'disk', size: 2e9, model: 'Example SSD' },
    vda1: { kind: 'partition', size: 1e9, on: 'vda', filesystem: 'ext4' },
    vda2: { kind: 'partition', size: 1e9, on: 'vda' },
    zram0: { kind: 'compressed memory', size: 1e9, filesystem: 'swap' },
  }),
  facts('kernel crashes', { '': { crashes: 1, 'last reason': 'panic', 'last at': 1_700_000_000 } }),
  facts('firewall', { public: { default: 'yes', target: 'default', 'lets in': '22/tcp' } }),
  facts('a new group', { thing: { key: 'value', other: 1 } }),
];

it('says how many trains the load needs', () => {
  // A load of 3 on two processors, of the 4 at which all trains run.
  expect(find(storeWith(...SYSTEM), 'load/').pace).toBe(0.75);
});

describe('planQuarters', () => {
  it('shows every fact in exactly one building, except those of the inspector', () => {
    const shown = buildingsOf(planQuarters(storeWith(...SYSTEM))).flatMap((building) =>
      // Not by key: some buildings name a fact's line after its item (the keep's build options).
      building.facts.map(({ group, item }) => JSON.stringify([group, item])),
    );
    // Locks are shown on the file and on the process (ADR 0028), never as unsorted buildings.
    const sent = SYSTEM.filter(({ name }) => name !== 'file locks' && name !== 'bus names').flatMap(
      (group) => group.facts.map(({ item }) => JSON.stringify([group.name, item])),
    );
    expect(shown.sort()).toEqual(sent.sort());
  });

  it('gives a building to what no quarter knows', () => {
    const unsorted = planQuarters(storeWith(...SYSTEM)).find(({ name }) => name === 'Unsorted');
    expect(buildingsOf(unsorted === undefined ? [] : [unsorted]).map(({ name }) => name)).toEqual([
      'a new group: thing',
      'interrupts: silent',
      'paging',
      'sensors: broken',
    ]);
  });

  it('lights up a camera while a process has it open', () => {
    const store = storeWith(...SYSTEM);
    const processes = new ProcessStore();
    const camera = (): Building | undefined =>
      buildingsOf(planQuarters(store, new Map(), processes)).find(
        ({ id }) => id === 'cameras and microphones/video1',
      );
    expect(camera()).toMatchObject({ shade: 'plain', summary: 'camera, nobody has it open' });
    processes.apply([process(4)], null, null, [activity(4, { cameras: [1] })]);
    expect(camera()).toMatchObject({ shade: 1, summary: 'camera, open in p4', people: [4] });
  });

  it('gives every building an id of its own and a size between 0 and 1', () => {
    const buildings = buildingsOf(planQuarters(storeWith(...SYSTEM)));
    expect(new Set(buildings.map(({ id }) => id)).size).toBe(buildings.length);
    for (const { height, level, shade } of buildings) {
      expect(height).toBeGreaterThan(0);
      expect(height).toBeLessThanOrEqual(1);
      for (const share of [level ?? 0, typeof shade === 'number' ? shade : 0]) {
        expect(share).toBeGreaterThanOrEqual(0);
        expect(share).toBeLessThanOrEqual(1);
      }
    }
  });

  it('builds nothing from nothing', () => {
    expect(planQuarters(new FactStore())).toEqual([]);
  });

  it('fills a processor as far as it was busy since the last reading', () => {
    const store = storeWith(facts('cpu', { cpu0: times(10, 10) }, 0n));
    expect(find(store, 'cpu/cpu0').level).toBe(0);
    expect(find(store, 'cpu/cpu0').summary).toBe('…');
    store.apply([facts('cpu', { cpu0: times(10.25, 10.75) }, 1_000_000_000n)]);
    expect(find(store, 'cpu/cpu0').level).toBeCloseTo(0.25);
    expect(find(store, 'cpu/cpu0').summary).toBe('25% busy');
  });

  it('puts threads of one core next to each other', () => {
    const cores = { cpu0: { core: 0 }, cpu1: { core: 1 }, cpu2: { core: 0 }, cpu3: { core: 1 } };
    const all = { cpu0: times(1, 1), cpu1: times(1, 1), cpu2: times(1, 1), cpu3: times(1, 1) };
    const [power] = planQuarters(storeWith(facts('cpu', all), facts('processors', cores)));
    expect(power?.sections[0]?.buildings.map(({ name }) => name)).toEqual([
      'cpu0',
      'cpu2',
      'cpu1',
      'cpu3',
    ]);
  });

  it('fills the rings of the Gasometer', () => {
    const store = storeWith(...SYSTEM);
    expect(find(store, 'memory/all').level).toBeCloseTo(0.75);
    expect(find(store, 'memory/Files kept ready').level).toBeCloseTo(0.25); // without shared memory
    expect(find(store, 'memory/Drivers').level).toBeCloseTo(0.6); // what no other part explains
    expect(find(store, 'swap//dev/zram0').level).toBeCloseTo(0.1);
    expect(find(store, 'power/BAT0').level).toBeCloseTo(0.8);
  });

  it('shows the pressure of interrupts, which only have a "full"', () => {
    const store = storeWith(facts('pressure', { irq: { 'full avg10': 25 } }));
    expect(find(store, 'pressure/irq').level).toBeCloseTo(0.25);
  });

  it('colors temperatures by the limit of the device', () => {
    expect(find(storeWith(...SYSTEM), 'sensors/cpu').shade).toBeCloseTo(0.5); // 60 of 20 to 100 °C
    expect(find(storeWith(...SYSTEM), 'sensors/cpu').level).toBeCloseTo(0.6);
    expect(find(storeWith(...SYSTEM), 'sensors/fan').level).toBeCloseTo(0.5);
  });

  it('marks what weakens the kernel', () => {
    const store = storeWith(...SYSTEM);
    expect(find(store, 'security/lockdown').shade).toBe('weak');
    expect(find(store, 'security/kernel.new').shade).toBe('info');
    expect(find(store, 'modules/evdi').shade).toBe('weak');
    expect(find(store, 'modules/ext4').shade).toBe('plain');
    expect(find(store, 'kernel/').about).toContain('a module from outside of the kernel');
  });

  it('puts what the journal says where it comes from', () => {
    const store = storeWith(...SYSTEM);
    const keep = find(store, 'kernel/');
    expect(keep.shade).toBe('weak');
    expect(keep.summary).toBe('tainted, 1 error, 1 crash saved');
    expect(keep.about).toContain(
      'the last was a panic, after which the computer had to start again, on 2023-11-14.',
    );
    const service = find(store, 'control groups//b.service');
    expect(service.shade).toBe('weak');
    expect(service.summary).toContain('2 errors');
    expect(service.facts.some(({ group }) => group === 'journal')).toBe(true);
    expect(find(store, 'journal/a-program').summary).toBe('4 warnings');
    expect(find(store, 'journal/gone.service').shade).toBe('plain');
    const crash = find(store, 'crashes//usr/bin/editor');
    expect(crash.name).toBe('editor');
    expect(crash.summary).toBe('SIGSEGV, 2 times');
  });

  it('keeps a device that was removed for a while, and says since when a new one is there', () => {
    const store = new FactStore();
    store.apply([
      facts('usb devices', { '1-1': { model: 'A stick' }, '1-3': { model: 'Back again' } }),
      facts('block devices', {}),
      facts('hotplug', {
        'usb devices/1-1': { 'appeared at': 1000 },
        'usb devices/1-2': { 'vanished at': 1001, name: 'A keyboard', kind: 'keyboard' },
        'usb devices/1-3': { 'vanished at': 1002, name: 'Back again' }, // read again since
        'block devices/sda': { 'vanished at': 1001, name: 'A disk' },
      }),
    ]);
    expect(find(store, 'usb devices/1-1').facts.map(({ key }) => key)).toContain('appeared at');
    const gone = find(store, 'usb devices/1-2');
    expect(gone).toMatchObject({ name: 'A keyboard', shade: 'quiet', summary: 'removed' });
    expect(find(store, 'usb devices/1-3').summary).not.toBe('removed');
    expect(find(store, 'block devices/sda').name).toBe('A disk');
    expect(planQuarters(store).some(({ name }) => name === 'Unsorted')).toBe(false);
  });

  it('puts every device into the workshop', () => {
    const store = storeWith(...SYSTEM);
    const workshop = planQuarters(store).find(({ name }) => name === 'Workshop');
    expect(workshop?.summary).toBe('2 devices'); // not the root hub
    expect(find(store, 'pci devices/0000:c4:00.0').summary).toBe(
      'VGA compatible controller, amdgpu',
    );
    expect(find(store, 'usb devices/usb1').name).toBe('USB bus 1');
    expect(find(store, 'input devices/event3').name).toBe('A keyboard');
  });

  it('puts a solar field for each GPU next to the power station, with the programs that use it', () => {
    const store = storeWith(...SYSTEM);
    const processes = new ProcessStore();
    processes.apply([process(7), process(8)], null, null, [activity(7, { gpuMemory: 1e6 })]);
    const gpu = find(store, 'gpus/card1');
    expect(gpu.summary).toBe('25% busy, 2.7 GHz, 512.0 MiB of 1.0 GiB, drives eDP-1');
    expect(gpu.level).toBe(0.25);
    expect(find(store, 'gpus/card2').summary).toBe('asleep');
    expect(find(store, 'gpus/card0').name).toBe('card0 (evdi)');
    expect(find(store, 'gpus/card0').shade).toBe('quiet');
    // Two real GPUs: whose memory is where is not known, so nobody is shown.
    const power = planQuarters(store, undefined, processes).find(
      ({ name }) => name === 'Power station',
    );
    const towers = power?.sections.find(({ name }) => name === 'Solar field')?.buildings ?? [];
    expect(towers.map(({ people }) => people)).toEqual([[], [], []]);
    const single = storeWith(
      ...SYSTEM.filter(({ name }) => name !== 'gpus'),
      facts('gpus', { card1: { device: '0000:c4:00.0' } }),
    );
    const [tower] =
      planQuarters(single, undefined, processes)
        .find(({ name }) => name === 'Power station')
        ?.sections.find(({ name }) => name === 'Solar field')?.buildings ?? [];
    expect(tower?.people).toEqual([7]);
    expect(tower?.name).toBe('VGA compatible controller');
  });

  it('stacks partitions on their disk in the storage quarter', () => {
    const store = storeWith(...SYSTEM);
    const quarter = planQuarters(
      store,
      undefined,
      undefined,
      [],
      undefined,
      [],
      [
        {
          ...mount(4, 2, '/boot', 'ext4'),
          source: '/dev/vda1',
          total: 1e9,
          free: 5e8,
        },
      ],
    ).find(({ name }) => name === 'Storage');
    expect(quarter?.summary).toBe('1 disk, 1.9 GiB');
    const [disks, others] = quarter?.sections ?? [];
    const [disk] = disks?.buildings ?? [];
    expect(disk?.name).toBe('Example SSD');
    expect(disk?.label).toBe('1.9 GiB disk, 25% full');
    expect(disk?.level).toBeCloseTo(0.25);
    expect(disk?.inside?.map(({ summary }) => summary)).toEqual([
      'partition, 953.7 MiB, ext4, at /boot',
      'partition, 953.7 MiB',
    ]);
    expect(disk?.inside?.map(({ shade }) => shade)).toEqual(['plain', 'quiet']);
    expect(others?.buildings.map(({ id }) => id)).toEqual(['block devices/zram0']);
  });

  it('says how much is read from a disk and written to it, and that a turntable stands for almost nothing', () => {
    const store = storeWith(facts('block devices', { sda: { kind: 'disk', size: 2 ** 30 } }));
    const total = (read: number, written: number, at: bigint) =>
      facts('disk traffic', { sda: { read, written } }, at);
    const disk = () => find(store, 'block devices/sda');
    store.apply([total(0, 0, 0n)]);
    expect(disk().pace).toBe(0);
    store.apply([total(3 * 2 ** 20, 2 ** 20, 1_000_000_000n)]);
    expect(disk().summary).toBe('not mounted, disk, 1.0 GiB, 4.0 MiB/s');
    expect(disk().pace).toBeCloseTo(0.6, 1);
    store.apply([total(3 * 2 ** 20 + 500, 2 ** 20, 2_000_000_000n)]);
    expect(disk().pace).toBe(0);
  });

  it('says when the system was updated last', () => {
    const shipyard = planQuarters(storeWith(...SYSTEM)).find(({ name }) => name === 'Shipyard');
    expect(shipyard?.summary).toBe('1 image, updated 2023-11-14');
  });

  it('claims no image where packages change the system', () => {
    const store = storeWith(facts('boot', { 'this boot': { 'in all': 25, kernel: 2.9 } }));
    const shipyard = planQuarters(store).find(({ name }) => name === 'Shipyard');
    expect(shipyard?.summary).toBe('no images, only packages');
    if (shipyard === undefined) {
      throw new Error('no Shipyard');
    }
    // It still has its ship: the system that runs.
    const plan = placeWesthafen(shipyard, plotOf('Shipyard'));
    expect(modelsIn(plan, 'ship').map(({ place }) => place)).toEqual(['boot/this boot']);
  });

  it('gives AppArmor the flag where it does the job of SELinux', () => {
    const off = facts('security', { SELinux: { value: 'off' } });
    const flag = (store: FactStore) => find(store, 'security/SELinux');
    expect(flag(storeWith(off))).toMatchObject({ name: 'SELinux', shade: 'weak' });
    expect(
      flag(storeWith(off, facts('security modules', { apparmor: { position: 5 } }))),
    ).toMatchObject({ name: 'AppArmor', shade: 'good' });
  });

  it('tells on the running image how long this boot took', () => {
    const image = find(storeWith(...SYSTEM), 'images/a.0');
    expect(image.about).toContain(
      'This boot took 54.0 s: 20.0 s firmware, 6.0 s loader, 1.0 s kernel',
    );
    expect(image.facts.some(({ group }) => group === 'boot')).toBe(true);
  });

  it('lists the eBPF programs that processes hold, by kind', () => {
    const processes = new ProcessStore();
    processes.apply([process(1), process(2)], null, null, [
      activity(1, {
        bpfPrograms: [
          { id: 7, kind: 8 },
          { id: 9, kind: 8 },
        ],
      }),
      activity(2, { bpfPrograms: [{ id: 7, kind: 8 }] }), // the same program, handed on
    ]);
    const plan = planQuarters(storeWith(...SYSTEM), undefined, processes);
    const program = buildingsOf(plan).find(({ id }) => id === 'ebpf/8');
    expect(program?.summary).toBe('2 programs');
    expect(program?.people).toEqual([1, 2]);
  });

  it('gives build options that protect a bollard, and puts the others into the kernel', () => {
    const quarters = planQuarters(storeWith(...SYSTEM));
    const reichstag = quarters.find(({ name }) => name === 'Reichstag');
    const bollards =
      reichstag?.sections.find(({ name }) => name === 'Protections')?.buildings ?? [];
    expect(bollards.map(({ id }) => id)).toContain('kernel config/CFI');
    expect(reichstag?.sections.map(({ name }) => name)).not.toContain('Build options');
    const keep = find(storeWith(...SYSTEM), 'kernel/');
    expect(keep.facts.find(({ key }) => key === 'RUST')?.value).toBe('y');
  });
});

describe('placeQuarters', () => {
  const contains = (outer: Box, inner: Box) =>
    inner.x >= outer.x - 1e-9 &&
    inner.z >= outer.z - 1e-9 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-9 &&
    inner.z + inner.depth <= outer.z + outer.depth + 1e-9;
  /** Things may stand on a roof, but not in each other. */
  const touch = (a: Box, b: Box) =>
    overlap(a, b) && a.base < b.base + b.height - 1e-9 && b.base < a.base + a.height - 1e-9;
  const overlap = (a: Box, b: Box) =>
    a.x < b.x + b.width - 1e-9 &&
    b.x < a.x + a.width - 1e-9 &&
    a.z < b.z + b.depth - 1e-9 &&
    b.z < a.z + a.depth - 1e-9;

  const modules = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [`module${String(i)}`, { size: 4096 * i }]),
  );
  const { places } = placeQuarters(planQuarters(storeWith(...SYSTEM, facts('modules', modules))));
  const quarters = places.filter(({ section }) => section === null);
  const buildings = places.filter(({ building }) => building !== null);
  const solid = places.filter((place) => !isGround(place));

  it('has a block for everyone whose program has no building', () => {
    const crowd: Crowd = new Map<Home, number[]>([
      [5, [1]],
      [BLOCKS.staff, [2]],
      [BLOCKS.hidden, [3, 4]],
    ]);
    const blocks = buildingsOf(planQuarters(new FactStore(), crowd));
    expect(blocks.map(({ id, people }) => [id, people])).toEqual([
      [BLOCKS.staff, [2]],
      [BLOCKS.homeless, []],
      [BLOCKS.foreign, []],
      [BLOCKS.hidden, [3, 4]],
    ]);
    const [, , nobody, two] = blocks;
    expect(two?.height).toBeGreaterThan(nobody?.height ?? 1);
    expect(planQuarters(new FactStore())).toEqual([]); // an old recording without processes
  });

  it('keeps buildings inside their quarter, in the center, and apart from each other', () => {
    expect(buildings.length).toBeGreaterThan(200);
    for (const { box, quarter } of buildings) {
      const ground = quarters.find((place) => place.quarter === quarter);
      expect(ground !== undefined && contains(ground.box, box)).toBe(true);
      expect(contains({ ...CENTER, base: 0, height: Infinity }, box)).toBe(true);
    }
    const pairs = (all: readonly Place[]) =>
      all.flatMap((a, i) => all.slice(i + 1).filter((b) => touch(a.box, b.box)));
    expect(pairs(quarters)).toEqual([]);
    expect(pairs(solid.filter(({ isDetail }) => isDetail !== true))).toEqual([]);
  });

  it('lists what has no place as a detail of its landmark, and nobody can click on it', () => {
    const quarter: Quarter = {
      name: 'Reichstag',
      about: '',
      summary: '',
      sections: [{ name: 'Lost', buildings: [thing('a', { inside: [thing('b')] })] }],
    };
    const plan = placeQuarters(planQuarters(storeWith(...SYSTEM)).concat(quarter));
    const all = buildingsOf(planQuarters(storeWith(...SYSTEM))).map(({ id }) => id);
    const ids = plan.places.map(({ id }) => id);
    expect(all.filter((id) => ids.filter((other) => other === id).length !== 1)).toEqual([]);
    expect(ids).toEqual(expect.arrayContaining(['a', 'b']));

    const detail = plan.places.find(({ id }) => id === 'b');
    const box = { x: 0, z: 0, width: 1, depth: 1, base: 0, height: 1 };
    const ray = { origin: { x: 0.5, y: 5, z: 0.5 }, direction: { x: 0, y: -1, z: 0 } };
    const only = (isDetail: boolean) =>
      pickPlace(
        { places: detail === undefined ? [] : [{ ...detail, box, isDetail }], pieces: [] },
        ray,
      )?.place.id;
    expect([only(false), only(true)]).toEqual(['b', undefined]);
  });

  it('has a park for each landmark without data', () => {
    const bare = placeQuarters(
      planQuarters(
        storeWith(
          facts('processors', { '': { online: '0' } }),
          facts('cpu', { '': times(1, 1), cpu0: times(1, 1) }),
          facts('memory', { '': { MemTotal: 1000, MemAvailable: 250, MemFree: 100 } }),
        ),
      ),
    );
    const parks = new Set(
      bare.pieces.filter(({ model }) => model === 'pocketPark').map(({ quarter }) => quarter),
    );
    const built = new Set(bare.places.map(({ quarter }) => quarter.name));
    expect(built).toContain('Power station');
    expect(built).toContain('Gasometer');
    for (const name of ['Storage', 'TV Tower', 'Apps', 'Workshop', 'City gates']) {
      expect(parks).toContain(name);
    }
    expect([...parks].filter((name) => built.has(name))).toEqual([]);
  });

  it('finds room for 128 processors', () => {
    const cores = Array.from({ length: 128 }, (_, i) => `cpu${String(i)}`);
    const plan = placeQuarters(
      planQuarters(
        storeWith(
          facts('processors', {
            '': { online: '0-127' },
            ...Object.fromEntries(cores.map((name, i) => [name, { core: i >> 1 }])),
          }),
          facts('cpu', {
            '': times(1, 1),
            ...Object.fromEntries(cores.map((c) => [c, times(1, 1)])),
          }),
        ),
      ),
    );
    const ids = new Set(plan.places.map(({ id }) => id));
    expect(cores.filter((name) => !ids.has(`cpu/${name}`))).toEqual([]);
  });

  it('keeps the tree of control groups, but only those that run something have a house', () => {
    const at = (path: string) => buildings.find(({ id }) => id === `control groups/${path}`);
    expect(at('/a.slice')?.isDetail).toBe(true);
    expect(at('/a.slice')?.building?.inside?.map(({ name }) => name)).toEqual([
      'c.slice',
      'd.scope',
    ]);
    expect(at('/a.slice/d.scope')).toBeDefined();
  });

  it('finds a building from above', () => {
    // The rings of the Gasometer lie on each other.
    for (const place of solid.filter(
      ({ section, isDetail }) => section?.name !== 'Memory' && isDetail !== true,
    )) {
      const { x, z, width, depth, base, height } = place.box;
      if (height < 0.5) {
        continue; // A bollard that is sunk lies in the ground of its section.
      }
      const ray = {
        // From close by, because the dome is over the roof.
        origin: { x: x + width / 2, y: base + height + 1e-3, z: z + depth / 2 },
        direction: { x: 0, y: -1, z: 0 },
      };
      expect(pickPlace({ places, pieces: [] }, ray)?.place.id).toBe(place.id);
    }
  });
});

describe('the doors of the Reichstag', () => {
  const calls = (mmap: number, read: number, readNs: bigint) =>
    facts('system calls', { memory: { mmap }, data: { read, write: 0 } }, readNs);
  const protection = facts('security', { lockdown: { value: 'none' }, yama: { value: 1 } });

  it('are not there if nobody counts', () => {
    const ids = buildingsOf(planQuarters(storeWith(protection))).map(({ id }) => id);
    expect(ids.filter((id) => id.startsWith('system calls/'))).toEqual([]);
  });

  it('open further with the calls per second', () => {
    const store = storeWith(protection, calls(0, 0, 0n), calls(100, 10_000, 1_000_000_000n));
    const { pieces } = placeQuarters(planQuarters(store));
    const widthOf = (kind: string): number =>
      pieces.find(({ place }) => place === `system calls/${kind}`)?.box.width ?? 0;
    expect(find(store, 'system calls/data').summary).toBe('10,000/s');
    expect(widthOf('rights')).toBe(0); // dark, because nobody goes through
    expect(widthOf('memory')).toBeGreaterThan(0);
    expect(widthOf('data')).toBeGreaterThan(widthOf('memory'));
  });
});
