import * as THREE from 'three';

import { EntityKind } from './protocol/generated/procpolis/proto/entity-kind.js';
import { ContentKind } from './protocol/generated/procpolis/proto/content-kind.js';
import { FactUnit } from './protocol/generated/procpolis/proto/fact-unit.js';
import { Building, buildingOf, stageOf } from './layout/buildings';
import { CityLayout } from './layout/districts';
import { bareOf } from './layout/houses';
import { Use } from './layout/plots';
import { City } from './scene/city';
import { random } from './scene/kit/builder';
import { SIMPLE } from './scene/quality';
import { METER } from './layout/landmark';
import { finish } from './layout/work';
import { Updater } from './updater';
import { planQuarters } from './layout/civic';
import { placeQuarters } from './layout/civic-layout';
import { BLOCKS } from './layout/people';
import { DenialStore } from './store/denials';
import { FactStore } from './store/facts';
import { FsStore, GROUND } from './store/fs-store';
import type { Mount } from './store/mounts';
import { LENSES, LensView } from './store/lens';
import { ProcessStore } from './store/processes';
import { SocketKind, SocketStore } from './store/sockets';
import {
  activity,
  columns,
  dir,
  facts,
  file,
  process,
  rights,
  socket,
  type Item,
} from './store/testing';

// A made-up city, for looking at the scene without a server and for measuring it with a million files:
// /bench.html?files=1000000&view=overview (or district, close), and &lens=0 to 2. &load= sets the load of the system,
// and &simple shows the simpler picture.
// /bench.html?view=changes measures what small changes cost, and writes it to the console.
// /bench.html?view=starts shows how programs start, &rate= of them per second.
// /bench.html?view=kinds shows every kind of file in every size, small ones in front.
// /bench.html?view=reichstag shows the kernel of a made-up system that has some problems, and view=power its
// processors (&threads=16), battery and graphics cards (&gpus=1), view=fire its interrupts, view=memory its memory, and view=tower its
// temperatures. &calm leaves out the problems.

const query = new URLSearchParams(location.search);
const wanted = Number(query.get('files') ?? 300_000);
// view=people stands in front of a program that runs many times.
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
  const sizes = [3e7, 3e5, 2e4, 4e3, 500];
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

/** Control groups as they lie in each other on a desktop. */
const HOME = '/user.slice/user-1000.slice/manager.service';
const GROUPS = [
  ...['/', '/system.slice', '/user.slice', '/user.slice/user-1000.slice', '/machine.slice', HOME],
  ...['init.scope', 'session.slice', 'app.slice', 'app.slice/frozen.scope'].map(
    (name) => `${HOME}/${name}`,
  ),
  ...['/user.slice/user-1000.slice/session.scope', '/machine.slice/one.scope'],
  ...Array.from({ length: 56 }, (_, i) => `/system.slice/s${String(i)}.service`),
  ...Array.from({ length: 48 }, (_, i) => `${HOME}/app.slice/app${String(i)}.scope`),
  ...Array.from({ length: 14 }, (_, i) => `${HOME}/session.slice/shell${String(i)}.service`),
];

/** What the town hall knows besides control groups. `calm` leaves out the problems. */
function townFacts(calm: boolean): ReturnType<typeof facts>[] {
  const items = <T>(count: number, name: string, value: (i: number) => T): Record<string, T> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [name + String(i), value(i)]));
  const failed = calm ? 'active' : 'failed';
  return [
    facts('clock', { 'system clock': { synchronized: calm ? 'yes' : 'no' } }),
    facts('units', {
      ...items(9, 't', () => ({ state: 'active', 'sub state': 'waiting' })),
      ...Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [
          `job${String(i)}.timer`,
          { state: i === 5 ? failed : 'active', next: 1_800_000_000 + ((i * 5) % 9) * 3600 },
        ]),
      ),
      's3.service': { state: failed, 'sub state': 'failed' },
      's9.service': { state: calm ? 'active' : 'activating', 'sub state': 'start' },
      ...Object.fromEntries(
        Array.from({ length: 22 }, (_, i) => [
          `done${String(i)}.${i % 4 === 3 ? 'socket' : 'service'}`,
          { state: i === 0 ? failed : 'active', 'sub state': 'exited' },
        ]),
      ),
    }),
    facts('journal', {
      kernel: { errors: calm ? 0 : 3, warnings: 5 },
      's12.service': { errors: calm ? 0 : 4, warnings: 2 },
      's20.service': { errors: 0, warnings: 7 },
      ...items(7, 'program ', (i) => ({ errors: calm ? 0 : i % 3, warnings: 4 ** i })),
    }),
    facts(
      'crashes',
      calm ? {} : items(3, '/usr/bin/crash', (i) => ({ times: 5 ** i, signal: 'SIGSEGV' })),
    ),
    facts('lives', { '': { watched: 1 } }),
    facts('users', {
      root: { id: 0 },
      person: { id: 1000, shell: '/bin/bash' },
      ...(calm ? {} : { guest: { id: 1001, shell: '/bin/zsh' } }),
      ...items(80, 'service', (i) => ({ id: 100 + i })),
    }),
    facts('sudo', calm ? {} : { person: { may: 'ALL', password: 'not asked' } }),
    facts('groups', { wheel: { id: 10, members: 'person' }, ...items(9, 'g', (i) => ({ id: i })) }),
  ];
}

/** What was started in the last minute. */
const STARTED = Array.from({ length: 47 }, (_, i) => ({
  key: `/usr/bin/tool${String(i)}`,
  path: `/usr/bin/tool${String(i)}`,
  starts: Math.round(1.2 ** i),
  failures: i % 7 === 3 ? Math.round(1.2 ** i / 2) : 0,
}));

const GIB = 2 ** 30;
const sensor = (item: string, key: string, value: number, unit: FactUnit) => ({
  item,
  key,
  value,
  unit,
  counter: false,
});
/** A kernel with something of everything to see. `calm` leaves out the problems. */
function madeUpKernel(calm: boolean): FactStore {
  const bad = <T>(problem: T, fine: T): T => (calm ? fine : problem);
  const store = new FactStore();
  const items = <T>(count: number, name: string, value: (i: number) => T): Record<string, T> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [name + String(i), value(i)]));
  // A second of work for processors with two threads per core, at every load from none to full.
  const threads = Number(query.get('threads') ?? 16);
  const name = (i: number): string => `cpu${String(i)}`;
  const each = <T>(value: (i: number) => T) =>
    Object.fromEntries(Array.from({ length: threads }, (_, i) => [name(i), value(i)]));
  const work = (reading: number) => [
    facts(
      'cpu',
      {
        '': { user: 0, idle: 0 },
        ...each((i) => {
          const user = calm ? 0.01 : i / Math.max(1, threads - 1);
          const none = { nice: 0, system: 0, iowait: 0, irq: 0, softirq: 0, steal: 0 };
          return { ...none, user: reading * user, idle: reading * (1 - user), frequency: 3e9 };
        }),
      },
      BigInt(reading) * 1_000_000_000n,
    ),
    facts(
      'run queues',
      each((i) => ({ 'waited for it': reading * bad(i % 5 === 4 ? 6 : (i % 3) * 0.2, 0) })),
      BigInt(reading) * 1_000_000_000n,
    ),
    facts(
      'energy',
      { 'package-0': { energy: reading * bad(38, 4) }, 'package-0 core': { energy: reading * 9 } },
      BigInt(reading) * 1_000_000_000n,
    ),
  ];
  const disks = (reading: number) =>
    facts(
      'disk traffic',
      { nvme0n1: { read: reading * bad(2e8, 0), written: reading * bad(3e6, 200) } },
      BigInt(reading) * 1_000_000_000n,
    );
  const moved = { pgpgin: 90_000, pgpgout: 4_000, pswpin: bad(900, 0), pswpout: bad(20_000, 0) };
  const cleaned = { pgfault: 400_000, pgmajfault: 12, pgsteal_kswapd: bad(50_000, 0) };
  const paging = (reading: number) =>
    facts(
      'paging',
      {
        '': Object.fromEntries(
          Object.entries({ ...moved, ...cleaned, pgsteal_direct: bad(700, 0), oom_kill: bad(1, 0) })
            // Counters since the start.
            .map(([key, rate]) => [key, reading * rate]),
        ),
      },
      BigInt(reading) * 1_000_000_000n,
    );
  const rings = (reading: number) => {
    const at = BigInt(reading) * 1_000_000_000n;
    const count = (i: number) => 5 + reading * (i % 3 === 0 ? 0 : 3 ** (i % 11));
    return [
      facts(
        'interrupts',
        {
          ...Object.fromEntries(
            Array.from({ length: 64 }, (_, i) => [
              String(i),
              {
                count: count(i),
                device: i < 40 ? `ssd${String(i % 2)}q${String(i)}` : `device ${String(i)}`,
              },
            ]),
          ),
          ...items(12, 'IPI', (i) => ({ count: count(i) })),
        },
        at,
      ),
      facts(
        'softirqs',
        items(10, 'softirq ', (i) => ({ count: count(i) })),
        at,
      ),
    ];
  };
  const traffic = (reading: number) => {
    const gate = (rate: number, state: string, kind: string) => ({
      ...{ state, kind, errors: 0 },
      ...{ received: reading * rate, sent: (reading * rate) / 9 },
    });
    return facts(
      'interfaces',
      {
        wlan0: gate(bad(9e6, 900), 'up', 'Wi-Fi'),
        lo: gate(4000, 'unknown', 'loopback'),
        eth0: gate(0, 'down', 'wired'),
        vpn0: gate(bad(2e5, 0), 'unknown', 'tun'),
      },
      BigInt(reading) * 1_000_000_000n,
    );
  };
  const groups = (reading: number) =>
    facts(
      'control groups',
      Object.fromEntries(
        GROUPS.map((path, i) => [
          path,
          {
            memory: 2 ** (18 + ((i * 7) % 15)),
            'processor time': reading * bad((i % 9) ** 2 / 64, 0.001),
            ...(path.includes('frozen') ? { frozen: 'yes' } : {}),
          },
        ]),
      ),
      BigInt(reading) * 1_000_000_000n,
    );
  const calls = (reading: number) =>
    Object.fromEntries(
      ['files', 'data', 'waiting', 'memory', 'processes', 'signals', 'network', 'rights', 'time']
        .concat(['system', '32-bit programs', 'other'])
        .map((kind, i) => [kind, { calls: i > 9 ? 0 : reading * 4 ** (10 - i) }]),
    );
  store.apply([
    facts('kernel', { '': { release: '7.2.15-bench', taint: 0 } }),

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
        users: (i * 5) % 4,
        ...(i === 40 ? { taint: 'OE' } : {}),
      })),
    ),
    facts('audit', {
      '': { watched: 1 },
      ...items(9, 'TYPE_', (i) => ({ records: 3 ** i })),
    }),
    facts(
      'processors',
      each((i) => ({ core: Math.floor(i / 2), package: 0 })),
    ),
    facts('load', {
      '': {
        'load 1 min': Number(query.get('load') ?? bad(21, 0.4)),
        'load 5 min': bad(9, 0.5),
        'load 15 min': bad(4, 0.3),
      },
    }),
    facts('pressure', {
      cpu: { 'some avg10': bad(62, 0) },
      memory: { 'some avg10': bad(9, 0) },
      io: { 'some avg10': bad(31, 1) },
      irq: { 'full avg10': 0.4 },
    }),
    facts('memory', {
      '': {
        MemTotal: 30 * GIB,
        MemAvailable: bad(3, 19) * GIB,
        MemFree: bad(1, 11) * GIB,
        AnonPages: bad(17, 6) * GIB,
        Cached: bad(5, 9) * GIB,
        Shmem: bad(2, 0.5) * GIB,
        Slab: 2 * GIB,
        PageTables: 0.2 * GIB,
        AnonHugePages: bad(9, 1) * GIB,
      },
    }),
    facts('swap', {
      '/dev/zram0': { size: 8 * GIB, used: bad(5.5, 0) * GIB },
      ...(calm ? {} : { '/dev/sda3': { size: 16 * GIB, used: 7 * GIB } }),
    }),
    {
      ...facts('sensors', {}),
      facts: [
        ...[bad(93, 41), 38, 44, 46, 61, 35, 52, 30, 47, 43, 39, 58, 45].flatMap((value, i) => [
          sensor(`part ${String(i)}`, 'temperature', value, FactUnit.Celsius),
          ...(i % 3 === 0 ? [sensor(`part ${String(i)}`, 'critical', 95, FactUnit.Celsius)] : []),
        ]),
        ...[bad(4800, 0), bad(2100, 0), 0].map((value, i) =>
          sensor(`fan ${String(i)}`, 'speed', value, FactUnit.Rpm),
        ),
        ...[16, 5, 1.3, 0].map((value, i) =>
          sensor(`voltage ${String(i)}`, 'voltage', value, FactUnit.Volts),
        ),
        sensor('chip', 'power', bad(54, 7), FactUnit.Watts),
      ],
    },
    facts('power', {
      AC: { online: bad(0, 1) },
      BAT0: { charge: bad(14, 76), status: 'Discharging' },
      BAT1: { charge: bad(55, 100), status: 'Discharging' },
      'USB-C': { online: 0 },
    }),
    facts('gpus', {
      ...items(Number(query.get('gpus') ?? 1), 'card', (i) => ({
        device: `0000:c${String(i)}:00.0`,
        driver: 'amdgpu',
        busy: bad(60, 0) / (i + 1),
        memory: 2 ** 30,
        'memory used': 0.7 * 2 ** 30,
      })),
    }),
    facts('pci devices', {
      ...items(5, 'bridge ', () => ({ kind: 'PCI bridge', driver: 'pcieport' })),
      ...items(8, 'host ', () => ({ kind: 'Host bridge' })),
      ...items(22, 'card ', (i) => ({
        kind: 'Controller',
        behind: `bridge ${String(i % 5)}`,
        ...(i % 6 === 5 ? {} : { driver: 'driver', module: `module${String(i)}` }),
      })),
    }),
    facts('usb devices', {
      ...items(4, 'usb', () => ({ kind: 'hub' })),
      ...items(7, '1-', (i) => ({ behind: i > 4 ? '1-1' : `usb${String(i % 3)}`, driver: 'usb' })),
    }),
    facts(
      'input devices',
      items(18, 'event', (i) => ({ name: `Input ${String(i)}`, kind: 'keyboard' })),
    ),
    facts('cameras and microphones', {
      video0: { kind: 'camera', name: 'Camera' },
      pcm0: { kind: 'microphone', name: 'Microphone' },
      pcm1: { kind: 'microphone', name: 'Headset' },
    }),
    facts('firmware updates', bad({ 'Bench UEFI': { version: '1.1', update: '1.2' } }, {})),
    facts('Wi-Fi', { wlan0: { network: 'bench', 'signal in dBm': bad(-68, -48) } }),
    facts('routes', { 'main: default on wlan0': { interface: 'wlan0', gateway: '192.0.2.1' } }),
    facts('neighbors', {
      '192.0.2.1': { state: 'reachable', router: 'yes' },
      ...items(4, '192.0.2.1', (i) => ({ state: i === 2 ? 'failed' : 'stale' })),
    }),
    facts('firewall', {
      home: { default: 'yes', interfaces: 'wlan0', 'lets in': '1025-65535/tcp' },
    }),
    facts('containers', {
      a1: {
        kind: 'distrobox',
        name: 'dev',
        image: 'fedora',
        'image ID': 'f3',
        'own namespaces': 'mnt',
        user: 1000,
      },
      b2: { kind: 'container', name: 'web', image: 'nginx', 'own namespaces': 'mnt', user: 1000 },
      c3: { kind: 'container', name: 'risky', privileged: bad('yes', 'no'), user: 1000 },
    }),
    facts('flatpak apps', {
      'org.example.Player': { runtime: 'org.example.Platform' },
      'org.example.Chat': { runtime: 'org.example.Platform', sockets: bad('session-bus', '') },
    }),
    ...madeUpSoftware(calm),
    facts('block devices', {
      nvme0n1: { kind: 'disk', size: 1024 * GIB, model: 'Bench SSD', medium: 'flash' },
      p1: { kind: 'partition', size: GIB, filesystem: 'vfat', on: 'nvme0n1' },
      p2: { kind: 'partition', size: 2 * GIB, filesystem: 'ext4', on: 'nvme0n1' },
      p3: { kind: 'partition', size: 800 * GIB, filesystem: 'crypto_LUKS', on: 'nvme0n1' },
      luks: { kind: 'encrypted (LUKS)', size: 800 * GIB, filesystem: 'btrfs', on: 'p3' },
      p4: { kind: 'partition', size: 200 * GIB, filesystem: 'crypto_LUKS', on: 'nvme0n1' },
      sda: { kind: 'disk', size: 64 * GIB, model: 'Bench stick' },
      sda1: { kind: 'partition', size: 64 * GIB, filesystem: 'exfat', on: 'sda' },
      zram0: { kind: 'compressed memory', size: 8 * GIB, filesystem: 'swap' },
      loop0: { kind: 'loop', size: GIB },
    }),
    facts('images', {
      now: { state: 'running', system: 'Bench', version: '44.2' },
      soon: { state: 'starts next', system: 'Bench', version: '44.3' },
      old: { state: 'kept', system: 'Bench', version: '44.1' },
      ...(calm ? {} : { older: { state: 'kept', system: 'Bench', version: '43.9' } }),
    }),
    facts(
      'boot entries',
      items(3, 'entry ', (i) => ({ title: `Bench 44.${String(i)}` })),
    ),
    facts('system calls', calls(0), 0n),
    groups(0),
    ...townFacts(calm),
    traffic(0),
    ...rings(0),
    disks(0),
    ...work(0),
    paging(0),
  ]);
  store.apply([
    facts('system calls', calls(1), 1_000_000_000n),
    groups(1),
    traffic(1),
    ...rings(1),
    disks(1),
    ...work(1),
    paging(1),
  ]);
  return store;
}

/** Flatpak apps with their runtimes, and container images. `calm` leaves out what nobody needs. */
function madeUpSoftware(calm: boolean): ReturnType<typeof facts>[] {
  const flatpak = (i: number, kind: string, id: string, more = {}) => ({
    [`${kind === 'app' ? 'app' : 'runtime'}/${id}/x86_64/1`]: {
      id,
      kind,
      branch: '1',
      'disk space': 1.13 ** i * 1.2e7,
      'only this': 1.13 ** i * 7e6,
      ...more,
    },
  });
  const runs = ['org.example.Player', 'org.example.Chat'];
  const all = <T>(count: number, make: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => make(i));
  return [
    facts(
      'installed apps',
      Object.assign(
        {},
        ...all(42, (i) =>
          flatpak((i * 17) % 42, 'app', runs[i - 20] ?? `org.example.App${String(i)}`, {
            runtime: `org.example.Platform${String(i % 5)} 1`,
          }),
        ),
        ...all(8, (i) => flatpak(26 + 2 * i, 'runtime', `org.example.Platform${String(i)}`)),
        ...all(3, (i) => flatpak(9 * i, 'add-on', `org.example.Codec${String(i)}`)),
      ) as Record<string, Record<string, number | string>>,
    ),
    facts(
      'container images',
      Object.fromEntries(
        all(21, (i) => [
          `1000:f${String(i)}`,
          {
            id: `f${String(i)}`,
            user: 1000,
            layers: 1 + (i % 9),
            'disk space': 1.4 ** ((i * 8) % 21) * 4e6,
            'only this': 1e6,
            ...(calm || i % 3 !== 2 ? { names: `example.org/image${String(i)}:latest` } : {}),
          },
        ]),
      ),
    ),
    facts('software folders', {
      '/var/lib/flatpak': { kind: 'Flatpak', user: 0, 'disk space': 1.9e10, 'in no app': 1.7e9 },
      '/home/person/.local/share/flatpak': {
        ...{ kind: 'Flatpak', user: 1000, 'disk space': 40960, 'in no app': 40960 },
      },
      '/var/lib/containers/storage': { kind: 'container images', user: 0, readable: 'no' },
      '/home/person/.local/share/containers/storage': {
        ...{ kind: 'container images', user: 1000, 'disk space': 1e10 },
      },
    }),
  ];
}

function makeStore(): FsStore {
  const r = random(7);
  const store = new FsStore();
  const folders = [1, 2];
  let batch: Item[] = [dir(1, 0, '/usr'), dir(2, 0, '/home/made-up')];
  let id = 2;
  while (id < wanted) {
    const parent = folders[Math.floor(r() ** 1.5 * folders.length)] ?? 1;
    folders.push(++id);
    batch.push(dir(id, parent));
    const files = Math.floor(2 + 30 * r() ** 3 * (r() < 0.03 ? 12 : 1));
    // Most files of a folder are of the same kind.
    const usual = r();
    for (let i = 0; i < files; i++) {
      let pick = r() < 0.7 ? usual : r();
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
  if (view === 'park') {
    // One folder with so many files that its free ground becomes a park.
    batch.push(dir(++id, 2));
    const parent = id;
    for (let i = 0; i < 1290; i++) {
      batch.push(file(++id, parent, 4 ** (i % 9), `p${String(i)}.txt`));
    }
  }
  store.applyCreates(columns(batch));
  return store;
}
const PROGRAM = { kind: ContentKind.Program, interpreter: '', hardening: 0 };

const store = view === 'kinds' ? everyKind() : makeStore();
store.takeTouched();
const started = performance.now();
const layout = finish(CityLayout.build(store));
const laidOut = performance.now();
if (query.get('worker') === 'no') {
  Object.assign(window, { Worker: undefined }); // as if the browser refused it
}
const city = new City(element('canvas') as HTMLCanvasElement, element('labels'));
city.moveIn(finish(city.prepare(layout, store)), store);
const written = performance.now();
if (query.has('lots')) {
  // Every seventh file goes, which leaves bare lots.
  const gone = [...store.ids].filter(
    (id, row) => row % 7 === 3 && store.kinds[row] === EntityKind.File,
  );
  // A few at a time: if many go at once, the city is laid out anew, without gaps.
  for (let i = 0; i < gone.length; i += 100) {
    store.applyDeletes(Uint32Array.from(gone.slice(i, i + 100)));
    const touched = store.takeTouched();
    city.update(store, layout.update(store, touched), touched);
  }
}
const lens = LENSES[Number(query.get('lens') ?? -1)];
if (lens !== undefined) {
  const view = new LensView(lens, store);
  finish(view.sort());
  city.setLens(view);
}

// &hour=22 for the night. Every fourth program runs, some of them many times.
city.setHour(Number(query.get('hour') ?? 15));
if (query.has('simple')) {
  city.setQuality(SIMPLE);
}

/** Measures how long the parts of a picture take, in milliseconds. `shadows` counts how often they are drawn again. */
function watchWork(): { take: () => Record<string, number> } {
  type Methods = Record<string, (...args: unknown[]) => unknown>;
  const inside = city as unknown as Record<string, Methods & { shadowMap: THREE.WebGLShadowMap }>;
  let parts: Record<string, number> = {};
  const watch = (name: string, owner: Methods | undefined, method: string): void => {
    const real = owner?.[method];
    if (owner === undefined || real === undefined) {
      throw new Error(`nothing to measure: ${name}`);
    }
    owner[method] = (...args) => {
      if (name === 'render' && inside.renderer?.shadowMap.needsUpdate === true) {
        parts.shadows = (parts.shadows ?? 0) + 1;
      }
      const start = performance.now();
      const result = real.apply(owner, args);
      parts[name] = (parts[name] ?? 0) + performance.now() - start;
      return result;
    };
  };
  watch('render', inside.renderer, 'render');
  watch('models', inside.models, 'choose');
  watch('labels', inside.labels, 'choose');
  watch('ground', inside as unknown as Methods, 'showGround');
  watch('landmarks', inside.landmarks, 'animate');
  watch('ringbahn', inside.ringbahn, 'animate');
  // What is sent to the graphics card.
  const gl = (inside.renderer as unknown as THREE.WebGLRenderer).getContext() as unknown as Methods;
  for (const method of ['bufferData', 'bufferSubData']) {
    const real = gl[method];
    gl[method] = (...args) => {
      const data = args[method === 'bufferData' ? 1 : 2] as ArrayBufferView;
      const length = args[4];
      const bytes = typeof length === 'number' ? length * 4 : data.byteLength;
      parts.transfers = (parts.transfers ?? 0) + 1;
      parts.kilobytes = (parts.kilobytes ?? 0) + bytes / 1000;
      return real?.apply(gl, args);
    };
  }
  return {
    take: () => {
      const done = parts;
      parts = {};
      return done;
    },
  };
}
{
  const people = new Map<number, { count: number; load: number }>();
  for (let row = 1; row < store.rowCount; row++) {
    if (buildingOf(store, row) === Building.Program && row % 4 === 0) {
      people.set(row, { count: 1 + (row % 7) ** 2, load: [0, 0.05, 0.3, 2][row % 5] ?? 0 });
    }
  }
  city.showPeople(people);
}

const MOUNTS = [
  ['/boot/efi', 'p1'],
  ['/boot', 'p2'],
  ['/', 'luks'],
].map(([point = '', device = ''], id): Mount => {
  const none = { root: '/', fsType: '', options: '', readOnly: false, fsReadOnly: false };
  return {
    ...none,
    id,
    parent: 0,
    point,
    source: `/dev/${device}`,
    total: [GIB, 2 * GIB, 800 * GIB][id] ?? 0,
    free: [GIB, GIB, 320 * GIB][id] ?? 0,
    available: 0,
  };
});

/** Programs with connections to other computers, and how many bytes each has sent in the last seconds. */
const ONLINE = [0, 4e7, 0, 2e4, 6e5, 0, 0, 3e3, 0, 9e6, 0, 0, 0];
/** So many of them can be reached from outside. */
const REACHABLE = 3;
/** When the sockets were looked at last. */
const LOOKED = 3;
/** Doors, connections, and local sockets with some programs at each. */
function madeUpSockets(): SocketStore {
  const store = new SocketStore();
  const here = Uint8Array.of(127, 0, 0, 1);
  store.apply(
    [
      ...Array.from({ length: 34 }, (_, i) =>
        socket(1 + i, {
          state: 10,
          localPort: 1000 + i,
          ...(i % 4 === 0 ? {} : { local: i % 4 === 1 ? Uint8Array.of(192, 0, 2, 7) : here }),
        }),
      ),
      ...Array.from({ length: 40 }, (_, i) =>
        socket(100 + i, {
          state: i % 5 === 0 ? 8 : 1,
          local: here,
          localPort: 5000 + i,
          remotePort: 443,
          sent: 10 ** (i % 10),
        }),
      ),
      ...Array.from({ length: 80 }, (_, i) =>
        socket(200 + i, { kind: SocketKind.Unix, state: 10, path: `/run/socket${String(i)}` }),
      ),
      ...Array.from({ length: 300 }, (_, i) =>
        socket(1000 + i, {
          kind: SocketKind.Unix,
          path: `/run/socket${String(Math.floor(Math.sqrt(i)) * 3)}`,
        }),
      ),
      ...Array.from({ length: REACHABLE }, (_, i) =>
        socket(3000 + i, { state: 10, localPort: 8000 + i }),
      ),
    ],
    null,
  );
  for (const [now, share] of [
    [LOOKED - 2, 0],
    [LOOKED, 1],
  ] as const) {
    const online = ONLINE.map((sent, i) =>
      socket(2000 + i, {
        localPort: 6000 + i,
        remote: Uint8Array.of(192, 0, 2, 7),
        remotePort: 443,
        sent: sent * share,
      }),
    );
    store.apply(online, null, now);
  }
  return store;
}

const ME = [1000, 1000, 1000, 1000] as const;
/** Who runs at the container terminal: containers, apps, a virtual machine, and sandboxes. */
function madeUpPeople(): ProcessStore {
  const homes = [
    ...Array.from({ length: 14 }, () => '/user.slice/libpod-a1.scope'),
    ...Array.from({ length: 4 }, () => '/user.slice/libpod-b2.scope'),
    '/user.slice/libpod-c3.scope',
    ...Array.from({ length: 6 }, () => '/user.slice/app-flatpak-org.example.Player-1.scope'),
  ];
  // The first namespaces are its own, the others those of the system.
  const own = (count: number) =>
    rights({ namespaces: Array.from({ length: 8 }, (_, i) => (i < count ? 100 * count + i : i)) });
  const store = new ProcessStore();
  store.apply(
    [
      process(1, { pid: 1, rights: own(0) }),
      ...homes.map((cgroup, i) => process(100 + i, { cgroup })),
      process(200, { name: 'qemu' }),
      ...ONLINE.map((_, i) => process(400 + i, { name: `program ${String(i)}` })),
      // Somebody in each control group, some of them in the name of services.
      ...GROUPS.map((cgroup, i) =>
        process(1000 + i, {
          cgroup,
          rights: { ...own(0), uids: i % 3 === 0 ? [100 + i, 100 + i, 100 + i, 100 + i] : ME },
        }),
      ),
      ...[1, 2, 3, 5, 6, 8].map((count) => process(300 + count, { rights: own(count) })),
    ],
    null,
    null,
    [
      activity(200, { virtualMachines: 1, virtualProcessors: 4 }),
      ...ONLINE.map((_, i) =>
        activity(400 + i, {
          sockets: i < REACHABLE ? [BigInt(2000 + i), BigInt(3000 + i)] : [BigInt(2000 + i)],
        }),
      ),
    ],
  );
  return store;
}

/** The landmark of a view, or null for the whole center: low as at the start, or from above. */
const LANDMARK_VIEWS: Readonly<Record<string, string | null>> = {
  center: null,
  high: null,
  reichstag: 'Reichstag',
  power: 'Power station',
  tower: 'TV Tower',
  memory: 'Gasometer',
  harbor: 'Shipyard',
  tacheles: 'Tacheles',
  storage: 'Storage',
  workshop: 'Workshop',
  terminal: 'Container terminal',
  gates: 'City gates',
  apps: 'Apps',
  town: 'Town hall',
  fire: 'Fire station',
};
if (view !== 'kinds') {
  const people = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
  const crowd = new Map([
    [BLOCKS.staff, people(290)],
    [BLOCKS.foreign, people(28)],
    [BLOCKS.hidden, people(59)],
    [BLOCKS.homeless, people(2)],
  ]);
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
    planQuarters(
      madeUpKernel(calm),
      crowd,
      madeUpPeople(),
      STARTED,
      madeUpSockets(),
      denials.list(),
      MOUNTS,
      [],
      LOOKED,
    ),
    layout.terrain.plots,
  );
  city.showPlaces(plan, layout.terrain.plots);
}
const landmark = LANDMARK_VIEWS[view];
if (landmark !== undefined) {
  // &from=x,y,z and &to=x,y,z in meters, from the middle of the front of the plot.
  const plot = layout.terrain.plots[landmark ?? ''] ?? { x: 0, z: 0, width: 0, depth: 0 };
  const wide = Math.max(plot.width, plot.depth) / METER;
  const front = new THREE.Vector3(plot.x + plot.width / 2, 0, plot.z + plot.depth);
  const vector = (name: string, ...otherwise: number[]): THREE.Vector3 => {
    const [x = 0, y = 0, z = 0] = query.get(name)?.split(',').map(Number) ?? otherwise;
    return new THREE.Vector3(x, y, z).multiplyScalar(METER).add(front);
  };
  if (landmark !== null || query.has('from')) {
    city.lookFrom(
      vector('from', -0.35 * wide, 0.5 * wide, 0.75 * wide),
      vector('to', 0, 8, -0.45 * wide),
    );
  } else if (view === 'high') {
    const far = 1 + layout.terrain.spread;
    city.lookFrom(new THREE.Vector3(0, 620 * far, 330 * far), new THREE.Vector3(0, 0, -10));
  }
} else if (view === 'kinds') {
  const s = layout.side;
  const z = layout.south.ground.z + layout.south.ground.depth / 2;
  city.lookFrom(
    new THREE.Vector3(0, s * 0.42, z + s * 0.78),
    new THREE.Vector3(0, 0, z - s * 0.06),
  );
} else if (view === 'park') {
  // The folder with the most free ground.
  const { south } = layout;
  const free = new Map<number, number[]>();
  for (let step = 0; step < south.used; step++) {
    if (south.use[step] === Use.Park) {
      const folder = south.folder[step] ?? GROUND;
      free.set(folder, [...(free.get(folder) ?? []).slice(-400), step]);
    }
  }
  const [largest] = [...free.values()].sort((a, b) => b.length - a.length);
  const step = largest?.[Math.floor(largest.length / 2)];
  if (step !== undefined) {
    const x = south.xOf(south.path.columnOf(step));
    const z = south.zOf(south.path.lineOf(step));
    city.lookFrom(new THREE.Vector3(x, 60, z + 90), new THREE.Vector3(x, 0, z));
  }
} else if (view === 'ring') {
  // Along the Ringbahn, from inside of it. &at=0 to 1 is where.
  const { ring } = layout.terrain;
  const at = Math.floor(Number(query.get('at') ?? 0.12) * ring.length);
  const [here, there] = [ring[at], ring[(at + 14) % ring.length]];
  if (here !== undefined && there !== undefined) {
    city.lookFrom(
      new THREE.Vector3(here.x * 0.93, 26, here.z * 0.93),
      new THREE.Vector3(there.x, 4, there.z),
    );
  }
} else if (view === 'whole') {
  const s = layout.side;
  city.lookFrom(new THREE.Vector3(0, s * 0.55, s * 0.55), new THREE.Vector3(0, 0, s * 0.02));
} else if (view === 'edge') {
  // From the houses furthest to the south-east to the land around the city.
  const { south } = layout;
  let [x, z] = [0, 0];
  for (let step = 0; step < south.used; step++) {
    const [px, pz] = [south.xOf(south.path.columnOf(step)), south.zOf(south.path.lineOf(step))];
    if (south.use[step] === Use.File && px + pz > x + z) {
      [x, z] = [px, pz];
    }
  }
  city.lookFrom(new THREE.Vector3(x - 260, 150, z - 200), new THREE.Vector3(x + 40, 0, z + 60));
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
} else if (view === 'glow') {
  // Something happens to the neighbors of a program that is selected, again and again.
  let row = 1;
  while (!(buildingOf(store, row) === Building.Program && row % 4 === 0 && row % 7 > 4)) {
    row += 1;
  }
  const x = layout.x[row] ?? 0;
  const z = layout.z[row] ?? 0;
  const base = layout.base[row] ?? 0;
  const others = layout.children(store.indexOf(store.parents[row] ?? 0) ?? GROUND);
  city.select(row, true);
  const flash = (): void => {
    others.slice(0, 60).forEach((other, i) => {
      if (other !== row && i % 2 === 0) {
        city.highlight(
          [other],
          (['changed', 'started', 'failed'] as const)[(i / 2) % 3] ?? 'changed',
        );
      }
    });
  };
  setInterval(flash, 700);
  city.lookFrom(new THREE.Vector3(x + 22, base + 30, z + 42), new THREE.Vector3(x, base, z));
} else if (view === 'starts') {
  // Programs start all the time: `rate` per second, and all others are those of a build.
  const rows = Array.from({ length: store.rowCount }, (_, row) => row).filter(
    (row) => layout.buildings[row] === Building.Program,
  );
  const draw = random(5);
  const few = rows.filter((_, i) => i % Math.ceil(rows.length / 300) === 0);
  setInterval(() => {
    const count = Math.max(1, Math.round(Number(query.get('rate') ?? 5) / 10));
    const started = Array.from({ length: count }, () => few[Math.floor(draw() * few.length)] ?? 0);
    city.highlight(started, 'started');
  }, 100);
} else if (view === 'houses' || view === 'street') {
  // The house in the south that is largest, and has the most others in its folder.
  let best = GROUND;
  let most = 0;
  for (let row = 1; row < store.rowCount; row++) {
    const section = layout.sections[row] ?? 0;
    const isWanted = query.has('bare') ? bareOf(section) !== 0 : section !== 0;
    const isHouse = isWanted && layout.halfOf(row) === layout.south;
    if (isHouse && store.names[row]?.endsWith(query.get('of') ?? '.html') === true) {
      const others = layout.children(store.indexOf(store.parents[row] ?? 0) ?? GROUND);
      const merged = others.filter((other) => layout.sections[other] !== 0).length;
      const count = Math.min(200, merged) + layout.houseOf(row).length;
      if (count > most) {
        most = count;
        best = row;
      }
    }
  }
  const x = (layout.x[best] ?? 0) + 5;
  const z = (layout.z[best] ?? 0) + 5;
  if (view === 'houses') {
    city.lookFrom(new THREE.Vector3(x - 35, 48, z + 55), new THREE.Vector3(x, 0, z));
  } else {
    city.lookFrom(new THREE.Vector3(x - 9, 3, z + 22), new THREE.Vector3(x + 4, 4, z));
  }
  if (query.has('select')) {
    city.select(best);
  }
} else if (view === 'flight') {
  // Low over the southern half, for 20 seconds, from where the most houses are in sight. `seconds=10` flies half
  // of the way.
  const { x, z, width, depth } = layout.south.ground;
  const [from, seconds] = [performance.now(), Number(query.get('seconds') ?? 20)];
  const work = watchWork();
  const pictures: { readonly gap: number; readonly parts: Readonly<Record<string, number>> }[] = [];
  let last = from;
  const fly = (now: number): void => {
    pictures.push({ gap: now - last, parts: work.take() });
    last = now;
    const passed = (now - from) / 1000;
    const t = Math.min(passed, seconds) / 20;
    const [cx, cz] = [x + width * (0.2 + 0.6 * t), z + depth * (0.2 + 0.4 * t)];
    city.lookFrom(new THREE.Vector3(cx, 22, cz), new THREE.Vector3(cx + 40, 0, cz + 30));
    if (passed < seconds) {
      requestAnimationFrame(fly);
      return;
    }
    const late = pictures.filter(({ gap }) => gap > 25);
    console.log(`flight: ${String(pictures.length)} pictures, ${String(late.length)} over 25 ms`);
    const mean = (of: typeof pictures): string => {
      const names = [...new Set(of.flatMap(({ parts }) => Object.keys(parts)))];
      return names
        .map((name) => {
          const sum = of.reduce((all, { parts }) => all + (parts[name] ?? 0), 0);
          return `${name} ${(sum / Math.max(1, of.length)).toFixed(1)}`;
        })
        .join(', ');
    };
    console.log(`all, ms per picture: ${mean(pictures)}`);
    console.log(`late, ms per picture: ${mean(late)}`);
    for (const { gap, parts } of late.sort((a, b) => b.gap - a.gap).slice(0, 8)) {
      console.log(`${gap.toFixed(0)} ms: ${mean([{ gap, parts }])}`);
    }
    console.log(city.modelCount);
  };
  requestAnimationFrame(fly);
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
  if (query.has('select')) {
    city.select(best);
  }
}

// &rebuild: after some seconds, everything is made again while the picture goes on.
const updater = new Updater(store, city);
const pauses: number[] = [];
let rebuildFrom = query.has('rebuild') ? performance.now() + 4000 : Infinity;
/** &view=changes: what small things cost while the city is shown, one after the other. */
const changes = view === 'changes' ? watchChanges() : null;
let last = 0;
let frames = 0;
let since = performance.now();
city.start((now) => {
  frames += 1;
  changes?.(now);
  if (now > rebuildFrom) {
    if (pauses.length === 0) {
      updater.tidy();
    }
    pauses.push(now - last);
    if (updater.step(now) !== null) {
      rebuildFrom = Infinity;
      setTimeout(() => {
        const longest = [...pauses].sort((a, b) => b - a).slice(0, 5);
        console.info(`rebuilt in ${String(pauses.length)} pictures, longest ${longest.join()} ms`);
      }, 1000);
    }
  } else if (pauses.length > 0 && pauses.length < 1e4 && now - last > 20) {
    pauses.push(now - last); // the pictures right after it
  }
  last = now;
  if (now - since > 1000) {
    element('fps').textContent =
      `${((frames * 1000) / (now - since)).toFixed(0)} fps · ${String(store.size)} files and folders · ` +
      `layout ${(laidOut - started).toFixed(0)} ms, scene ${(written - laidOut).toFixed(0)} ms · ` +
      `${(city.modelTriangles / 1000).toFixed(0)}k triangles in models`;
    frames = 0;
    since = now;
  }
});

/** Returns what has to run before every picture. The time is that of all scripts for the picture. */
function watchChanges(): (now: number) => void {
  const side = layout.side;
  const home = (sway: number): void => {
    const at = new THREE.Vector3(sway, side * 0.55, side * 0.55);
    city.lookFrom(at, new THREE.Vector3(sway, 0, side * 0.02));
  };
  let id = 50_000_000;
  let folder = 1; // one with a few files
  while (store.kinds[folder] !== EntityKind.Dir || layout.children(folder).length < 8) {
    folder += 1;
  }
  const parent = store.ids[folder] ?? 0;
  const write = (size: number): void => {
    store.applyCreates(columns([file(id, parent, size)]));
  };
  // The page sorts all files in slices before, so only the painting counts here.
  const colors = LENSES[0] && new LensView(LENSES[0], store);
  if (colors !== undefined) {
    finish(colors.sort());
  }
  const runs: readonly (readonly [string, (picture: number) => void])[] = [
    ['nothing', () => undefined],
    ['the camera moves', home],
    [
      'a file comes',
      (picture) => {
        if (picture === 0) write(5000);
      },
    ],
    [
      'a file grows',
      (picture) => {
        if (picture === 0) write(5_000_000);
      },
    ],
    [
      'a file goes',
      (picture) => {
        if (picture === 0) store.applyDeletes(Uint32Array.of(id++));
      },
    ],
    [
      'other colors',
      (picture) => {
        if (picture === 0 && colors) city.setLens(colors);
      },
    ],
    [
      'no colors',
      (picture) => {
        if (picture === 0) city.setLens(null);
      },
    ],
  ];
  const [each, rounds] = [40, 4];
  const work = watchWork();
  const times = new Map<string, { whole: number[]; parts: Record<string, number> }>();
  let picture = -1;
  let isReady = false;
  home(0);
  updater.tidy();
  return (now) => {
    const start = performance.now();
    if (!isReady) {
      isReady = updater.step(now) !== null;
      return;
    }
    picture += 1;
    const at = picture - 120; // until everything has settled
    const [name, run] = runs[Math.floor(at / each) % runs.length] ?? [];
    if (at < 0 || name === undefined || at >= each * runs.length * rounds) {
      if (at === each * runs.length * rounds) {
        for (const [what, { whole, parts }] of times) {
          const longest = [...whole].sort((a, b) => b - a).slice(0, rounds);
          const list = Object.entries(parts).map(([part, ms]) => `${part} ${ms.toFixed(1)}`);
          console.log(
            `${what}: longest ${longest.map((ms) => ms.toFixed(1)).join(', ')} ms (${list.join(', ')})`,
          );
        }
        console.log('done');
      }
      return;
    }
    run?.(at % each);
    updater.step(now);
    queueMicrotask(() => {
      const entry = times.get(name) ?? { whole: [], parts: {} };
      entry.whole.push(performance.now() - start);
      for (const [part, ms] of Object.entries(work.take())) {
        entry.parts[part] = Math.max(entry.parts[part] ?? 0, ms);
      }
      times.set(name, entry);
    });
  };
}
