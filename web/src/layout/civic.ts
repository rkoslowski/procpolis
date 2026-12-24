import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import type { Refusal } from '../store/denials';
import type { Received } from '../store/signals';
import type { FactStore } from '../store/facts';
import { bpfHolders, bpfKind } from '../store/held';
import {
  complaintsMark,
  complaintsOf,
  describeComplaints,
  JOURNAL,
  summarizeComplaints,
} from '../store/journal';
import { ProcessStore } from '../store/processes';
import { SocketStore } from '../store/sockets';
import {
  aboutGuard,
  checkModule,
  checkOption,
  checkSetting,
  checkVulnerability,
  taintReasons,
  type Check,
  type Mark,
} from '../store/security';
import { deviceName, PCI } from '../store/devices';
import { formatFact, formatPeople, formatSize } from '../ui/format';
import { auditOffice, pavilion } from './audit';
import { cityGates } from './city-gates';
import { compoundsQuarter } from './compounds';
import { doors } from './doors';
import { BLOCKS, type Crowd } from './people';
import {
  building,
  clamp,
  Desk,
  logarithmic,
  percent,
  perSecond,
  type Building,
  type GroupedFact,
  type Quarter,
  type Shade,
} from './quarter';
import type { Registered } from './registry';
import { townHall } from './town-hall';
import type { Mount } from '../store/mounts';
import { softwareQuarter } from './software';
import { BLOCK } from '../store/storage';
import { storage } from './storage';
import { workshop } from './workshop';
import { trafficOf } from './ringbahn';

// Which facts become which buildings (ADR 0016). A quarter is a function from facts to buildings. Some
// also have a square for processes without a building of their own (ADR 0017). What no quarter takes ends up in the quarter "Unsorted", so every fact can be seen in the city. Where the
// buildings stand is decided in civic-layout.ts. Pure TypeScript, no DOM and no Three.js.

/** A building that is nothing but its check. */
const protection = (
  group: string,
  item: string,
  check: Check | null,
  summary: string,
  facts: readonly GroupedFact[],
): Building =>
  building({
    id: `${group}/${item}`,
    name: item,
    height: check?.mark === 'weak' ? 0.35 : 0.55,
    shade: check?.mark ?? 'info',
    // In words too: a color alone doesn't reach everybody.
    summary: check?.mark === 'weak' ? `${summary} (could be stronger)` : summary,
    about: check?.about ?? '',
    facts,
  });

const TIMES = ['user', 'nice', 'system', 'idle', 'iowait', 'irq', 'softirq', 'steal'];

/** Which share of the time a processor was doing something, or null before the second reading. */
function busyShare(store: FactStore, item: string): number | null {
  const rates = TIMES.map((key) => store.rate('cpu', item, key));
  if (rates.some((rate) => rate === null)) {
    return null;
  }
  const total = rates.reduce<number>((sum, rate) => sum + (rate ?? 0), 0);
  // Waiting for a disk counts as idle: the processor could do other work.
  const idle = (rates[TIMES.indexOf('idle')] ?? 0) + (rates[TIMES.indexOf('iowait')] ?? 0);
  return total > 0 ? clamp(1 - idle / total) : 0;
}

// Maps, not objects: names from the stream are looked up, and one of them could be "constructor".
const WAITING: ReadonlyMap<string, string> = new Map([
  ['cpu', 'Waiting for a processor'],
  ['memory', 'Waiting for memory'],
  ['io', 'Waiting for a disk'],
  ['irq', 'Held up by interrupts'],
]);

const IMAGE_STATES: ReadonlyMap<
  string,
  readonly [height: number, Shade, about: string, label: string]
> = new Map<string, readonly [number, Shade, string, string]>([
  ['running', [1, 'good', 'It is running now.', 'Running']],
  ['starts next', [0.75, 'info', 'It will run after the next restart.', 'After the next restart']],
  ['kept', [0.5, 'quiet', 'It is kept, to go back to it if something doesn’t work.', 'Previous']],
]);

/** What a processor draws when it works hard. */
const LARGE_WATTS = 65;

const GPUS = 'gpus';

/** The GPUs: a solar field each, lit as far as it is busy, where the driver tells (amdgpu). */
function solarFields(desk: Desk, processes: ProcessStore): Building[] {
  const { store } = desk;
  const cards = store.items(GPUS);
  // shortcut: a process's GPU use is summed over all GPUs, so users are shown only when there is
  // one real GPU; keep the use per GPU (drm-pdev) once a machine with two needs it.
  const real = cards.filter((card) => store.text(GPUS, card, 'device') !== null);
  const users =
    real.length === 1
      ? [...processes.byId.keys()].filter((id) => (processes.activity(id)?.gpuMemory ?? 0) > 0)
      : [];
  return cards.map((card) => {
    const device = store.text(GPUS, card, 'device');
    const driver = store.text(GPUS, card, 'driver') ?? '';
    const asleep = store.text(GPUS, card, 'power') === 'suspended';
    const busy = store.number(GPUS, card, 'busy');
    const share = busy === null ? null : clamp(busy / 100);
    const clock = store.number(GPUS, card, 'clock');
    const memory = store.number(GPUS, card, 'memory');
    const used = store.number(GPUS, card, 'memory used');
    const displays = store.text(GPUS, card, 'displays');
    const summary = asleep
      ? 'asleep'
      : [
          share === null ? (device === null ? '' : 'load unknown') : `${percent(share)} busy`,
          clock === null ? '' : `${(clock / 1e9).toFixed(1)} GHz`,
          memory === null || used === null ? '' : `${formatSize(used)} of ${formatSize(memory)}`,
          displays === null ? '' : `drives ${displays}`,
        ]
          .filter((part) => part !== '')
          .join(', ');
    return building({
      id: `${GPUS}/${card}`,
      name: device === null ? `${card} (${driver})` : deviceName(store, PCI, device),
      height: 0.6,
      level: share,
      shade: asleep || share === null ? 'quiet' : share,
      summary,
      about: [
        device === null
          ? `A GPU without hardware of its own: the driver ${driver} sends what it draws elsewhere, as DisplayLink does to a dock over USB. So it has no solar field of its own.`
          : 'A GPU: it draws the screen and runs work that programs hand it. Its PCI device is in the workshop.',
        asleep
          ? 'It sleeps to save power, and wakes when a program needs it. The collector does not wake it to ask.'
          : share === null
            ? device === null
              ? ''
              : 'Its driver doesn’t say how busy it is, so the panels stay dark.'
            : 'The busier it is, the more of the solar panels shine.',
        memory === null
          ? ''
          : 'Its own memory (VRAM) is listed below; it can also use RAM that the kernel maps for it (GTT). An integrated GPU takes its memory from RAM as well.',
        users.length > 0 && device !== null ? 'The programs below hold memory on it.' : '',
      ]
        .filter((part) => part !== '')
        .join(' '),
      facts: desk.take(GPUS, card),
      links: device === null ? [] : [`${PCI}/${device}`],
      people: device === null ? [] : users,
    });
  });
}

/** Batteries and chargers. */
function supplies(desk: Desk): Building[] {
  const { store } = desk;
  return store.items('power').map((item) => {
    const charge = store.number('power', item, 'charge');
    const isOn = desk.number('power', item, 'online') > 0;
    return building({
      id: `power/${item}`,
      name: item,
      height: charge === null ? 0.3 : 0.7,
      level: charge === null ? null : clamp(charge / 100),
      shade: charge === null ? (isOn ? 'good' : 'quiet') : charge > 20 ? 'good' : 'weak',
      summary:
        charge === null
          ? isOn
            ? 'plugged in'
            : 'not plugged in'
          : `${charge.toFixed(0)}%, ${(store.text('power', item, 'status') ?? '').toLowerCase()}`,
      about: charge === null ? 'A socket for power.' : 'A battery, filled as far as it is charged.',
      facts: desk.take('power', item),
    });
  });
}

function powerStation(desk: Desk, processes: ProcessStore): Quarter {
  const { store } = desk;
  const all = busyShare(store, '');
  const threads = store
    .items('cpu')
    .filter((item) => item !== '')
    // Threads of one core stand next to each other.
    .sort((a, b) => desk.number('processors', a, 'core') - desk.number('processors', b, 'core'));
  const lastOn = new Map<string, number[]>();
  for (const id of processes.byId.keys()) {
    const processor = processes.activity(id)?.processor;
    if (processor !== undefined) {
      const name = `cpu${String(processor)}`;
      lastOn.set(name, [...(lastOn.get(name) ?? []), id]);
    }
  }
  const processors = threads.map((item) => {
    const busy = busyShare(store, item);
    const facts = [
      ...desk.take('cpu', item),
      ...desk.take('processors', item),
      ...desk.take('interrupts', item),
    ];
    const frequency = desk.number('cpu', item, 'frequency');
    return building({
      id: `cpu/${item}`,
      name: item,
      height: 0.6,
      level: busy ?? 0,
      shade: busy ?? 'quiet',
      summary:
        (busy === null ? '…' : `${percent(busy)} busy`) +
        (frequency > 0 ? `, ${(frequency / 1e9).toFixed(1)} GHz` : ''),
      about:
        'One processor, in a machine hall: the busier it is, the more of its windows are lit. Two that share a core stand side by side before one cooling tower, and its steam rises higher the more they work. The turbine that lies on the roof turns with the clock rate, and stands while there is nothing to do. The programs below ran here last.',
      facts,
      people: lastOn.get(item) ?? [],
    });
  });
  const queues = store.items('run queues').map((item) => {
    // Little's law: seconds waited per second, summed over all who wait, is how many wait.
    const waits = store.rate('run queues', item, 'waited for it');
    return building({
      id: `run queues/${item}`,
      name: `Queue for ${item}`,
      height: 0.03 + 0.97 * logarithmic(waits ?? 0, 32),
      shade: waits === null || waits < 0.01 ? 'quiet' : clamp(waits / 2),
      summary: waits === null ? '…' : `${waits.toFixed(2)} waiting on average`,
      about:
        'Programs that are ready to run but have to wait, because this processor is busy with another. The scheduler decides who goes next. The time they wait is counted for each of them, so it can be more than 100%.',
      facts: desk.take('run queues', item),
    });
  });
  const meters = store.items('energy').map((item) => {
    const watts = store.rate('energy', item, 'energy');
    const isHidden = store.text('energy', item, 'energy') !== null;
    return building({
      id: `energy/${item}`,
      name: item.startsWith('package') && !item.includes(' ') ? `Processor (${item})` : item,
      height: 0.05 + 0.95 * clamp((watts ?? 0) / LARGE_WATTS),
      shade: watts === null ? 'quiet' : clamp(watts / LARGE_WATTS),
      summary: isHidden ? 'readable only by root' : watts === null ? '…' : `${watts.toFixed(1)} W`,
      about:
        'How much power the processor draws, from its own meter (RAPL). A package is the whole chip, core the part that runs programs. Only root may read it: how it changes can give away secret keys that a program works with.',
      facts: desk.take('energy', item),
    });
  });
  const load = desk.number('load', '', 'load 1 min');
  const loadFacts = [
    ...desk.take('load', ''),
    ...desk.take('cpu', ''),
    ...desk.take('processors', ''),
  ];
  const loadNow = building({
    id: 'load/',
    name: 'Load',
    height: 0.05 + 0.95 * clamp(load / Math.max(1, 2 * threads.length)),
    shade: clamp(load / Math.max(1, threads.length)),
    pace: trafficOf(load, threads.length),
    summary: load.toFixed(2),
    about:
      'How many programs want to run at the same time, on average. More than there are processors means that some have to wait. There is one number for the last minute, one for the last 5 and one for the last 15. The trains of the Ringbahn show the last minute: with ten of them, every processor has work, and with more, programs wait.',
    facts: loadFacts,
  });
  const waiting = store.items('pressure').map((item) => {
    // While an interrupt is handled, nothing else runs, so for them there is only "full".
    const waited =
      store.number('pressure', item, 'some avg10') ?? desk.number('pressure', item, 'full avg10');
    const share = waited / 100;
    return building({
      id: `pressure/${item}`,
      name: WAITING.get(item) ?? item,
      height: 0.5,
      level: clamp(share),
      shade: clamp(share * 2),
      summary: `${(share * 100).toFixed(1)}% of the time`,
      about:
        'The share of time in which at least one program had to wait (some), or all of them at once (full).',
      facts: desk.take('pressure', item),
    });
  });
  return {
    name: 'Power station',
    about:
      'The processors, and the power they draw. In front of the plant: the substation for the watts, the battery, and a solar field for the graphics card.',
    summary: all === null ? `${String(threads.length)} processors` : `${percent(all)} busy`,
    sections: [
      { name: 'Processors', buildings: processors },
      {
        name: 'Substation',
        about:
          'The power that the processors draw. The transformers and the power lines shine from blue to red, the more watts it is.',
        buildings: meters,
      },
      {
        name: 'Battery',
        about:
          'One container per 10% of charge. Orange: nearly empty. The post beside them is lit when the computer is plugged in.',
        buildings: supplies(desk),
      },
      { name: 'Solar field', buildings: solarFields(desk, processes) },
      { name: 'Load', buildings: loadFacts.length > 0 ? [loadNow] : [] },
      { name: 'Waiting', buildings: waiting },
      { name: 'Queues', buildings: queues },
    ],
  };
}

/** What follows the name of a device when it has a line for each of its queues, such as "nvme0q3". */
const LINE_OF_MANY = /(?:[-_:.](?:card|config|input|output|queue|req|rx|tx|txrx)?|q)[-_:.]?\d+$/i;

function fireStation(desk: Desk): Quarter {
  const { store } = desk;
  const often = (rate: number | null): Shade =>
    (rate ?? 0) > 0 ? logarithmic(rate ?? 0, 1e5) : 'quiet';
  const source = (group: string, item: string, name: string, about: string): Building => {
    const rate = store.rate(group, item, 'count');
    return building({
      id: `${group}/${item}`,
      name,
      height: 0.05 + 0.95 * logarithmic(rate ?? 0, 1e5),
      shade: often(rate),
      summary: perSecond(rate),
      about,
      facts: desk.take(group, item),
    });
  };
  const lines = store
    .items('interrupts')
    .filter((item) => desk.number('interrupts', item, 'count') > 0);
  const isDevice = (item: string): boolean => /^\d+$/.test(item);
  const name = (item: string): string => store.text('interrupts', item, 'device') ?? item;
  // A device can have a line for each processor. They are one gate, or an SSD would need the whole station.
  const devices = new Map<string, string[]>();
  for (const line of lines.filter(isDevice)) {
    const device = name(line).replace(LINE_OF_MANY, '') || name(line);
    devices.set(device, [...(devices.get(device) ?? []), line]);
  }
  return {
    name: 'Fire station',
    about:
      'Interrupts: a device calls, and a processor drops its work to answer. The lamp above a gate flashes while its device calls, the more often the faster.',
    summary: perSecond(store.rate('cpu', '', 'interrupts')),
    sections: [
      {
        name: 'Devices',
        about:
          'One gate for each device that called since the start. The lamp flashes while it calls; the more often, the faster and the redder.',
        buildings: [...devices].map(([device, own]) => {
          const rates = own.map((line) => store.rate('interrupts', line, 'count'));
          const rate = rates.includes(null)
            ? null
            : rates.reduce<number>((sum, one) => sum + (one ?? 0), 0);
          return building({
            id: `interrupts/${device}`,
            name: device,
            height: 0.05 + 0.95 * logarithmic(rate ?? 0, 1e5),
            shade: often(rate),
            summary: perSecond(rate),
            about: `A device that calls when it has something to say: a key was pressed, data has arrived.${
              own.length > 1
                ? ` It has ${String(own.length)} lines, so that several processors can answer.`
                : ''
            }`,
            // The lines are items of their own, so their number has to be in the text.
            facts: own.flatMap((line) =>
              desk
                .take('interrupts', line)
                .map((fact) => (own.length > 1 ? { ...fact, key: `${line} ${fact.key}` } : fact)),
            ),
          });
        }),
      },
      {
        name: 'Processors',
        buildings: lines
          .filter((item) => !isDevice(item))
          .map((item) =>
            source(
              'interrupts',
              item,
              name(item),
              'Processors call each other, and their clocks call them.',
            ),
          ),
      },
      {
        name: 'Follow-up work',
        buildings: store
          .items('softirqs')
          .map((item) =>
            source(
              'softirqs',
              item,
              item,
              'Softirqs: work that an interrupt leaves for later, so that the next call can come through soon.',
            ),
          ),
      },
    ],
  };
}

function gasometer(desk: Desk): Quarter {
  const { store } = desk;
  const memory = (key: string): number => desk.number('memory', '', key);
  const total = Math.max(1, memory('MemTotal'));
  const used = clamp(1 - memory('MemAvailable') / total);
  const tank = (
    name: string,
    keys: readonly string[],
    size: number,
    about: string,
    more: readonly GroupedFact[] = [],
  ): Building =>
    building({
      id: `memory/${name}`,
      name,
      height: 0.6,
      level: clamp(size / total),
      shade: 'info',
      summary: formatSize(size),
      about,
      facts: [...desk.take('memory', '', keys), ...more],
    });
  const sum = (keys: readonly string[]): number => keys.reduce((all, key) => all + memory(key), 0);
  const tanks: Building[] = [];
  if (store.group('memory') !== undefined) {
    // Without the stacks of the kernel (KernelStack): they are part of VmallocUsed.
    const kernel = ['Slab', 'PageTables', 'SecPageTables', 'VmallocUsed', 'Percpu'];
    // What is in none of the parts. The kernel counts it nowhere, so it is what remains.
    const uses = ['AnonPages', 'Cached', 'Buffers', ...kernel, 'MemFree'];
    const huge = ['AnonHugePages', 'ShmemHugePages', 'FileHugePages', 'Hugetlb'];
    const parts = [
      tank(
        'Programs',
        ['AnonPages'],
        memory('AnonPages'),
        'What programs have stored: documents, web pages, images.',
      ),
      tank(
        'Files kept ready',
        ['Cached', 'Buffers', 'SwapCached', 'Mapped', 'Dirty', 'Writeback'],
        Math.max(0, memory('Cached') + memory('Buffers') - memory('Shmem')),
        'Copies of files that were read before. The kernel gives this memory away as soon as a program needs it.',
      ),
      tank(
        'Shared memory',
        ['Shmem'],
        memory('Shmem'),
        'Memory that several programs use together, and files in /tmp and /dev/shm.',
      ),
      tank(
        'Kernel',
        [...kernel, 'KernelStack', 'KReclaimable', 'SReclaimable', 'SUnreclaim'],
        sum(kernel),
        'What the kernel needs for itself: its objects (slab), the maps of memory (page tables) and a stack for every thread. Objects of one kind share a cache; the largest are listed. dentry holds names of files, and the caches with inode in their name what is known about them.',
        // The caches are items of their own, so their name has to be in the line.
        store
          .items('slab caches')
          .flatMap((item) =>
            desk
              .take('slab caches', item)
              .map((fact) => ({ ...fact, key: `${item} ${fact.key}`.trim() })),
          ),
      ),
      tank(
        'Drivers',
        [],
        Math.max(0, memory('MemTotal') - sum(uses)),
        'What is left when all other parts are counted, because the kernel has no number for it: memory that drivers took for themselves, above all for a graphics chip without memory of its own, and what compressed swap (zram) needs.',
      ),
      tank(
        'Huge pages',
        [
          ...huge,
          'HugePages_Total',
          'HugePages_Free',
          'HugePages_Rsvd',
          'HugePages_Surp',
          'Hugepagesize',
          'ShmemPmdMapped',
          'FilePmdMapped',
        ],
        sum(huge),
        'Memory in pieces of 2 MiB instead of 4 KiB. The processor finds its way faster. They are already counted in the rings of the Gasometer.',
      ),
      tank(
        'Empty',
        ['MemFree'],
        memory('MemFree'),
        'Not used for anything. A healthy system keeps little of it: empty memory is wasted memory. The kernel hands it out in blocks of 1, 2, 4, … pages (the buddy allocator). If only small blocks are left, memory is fragmented, and huge pages are hard to get.',
        desk.take('free blocks', ''),
      ),
    ];
    tanks.push(
      building({
        id: 'memory/all',
        name: 'Main memory',
        label: `${percent(used)} of ${formatSize(total)} in use`,
        height: 1,
        level: used,
        shade: used,
        summary: `${percent(used)} of ${formatSize(total)} in use`,
        about: 'Filled as far as memory is in use and could not be given away at once.',
        facts: desk.take('memory', ''), // everything that the parts left
      }),
      ...parts,
    );
  }
  const swap = store.items('swap').map((item) => {
    const size = desk.number('swap', item, 'size');
    const share = clamp(desk.number('swap', item, 'used') / Math.max(1, size));
    const isZram = item.includes('zram');
    return building({
      id: `swap/${item}`,
      name: item,
      height: 0.6,
      level: share,
      shade: share,
      summary: `${percent(share)} of ${formatSize(size)} in use`,
      about: isZram
        ? 'Swap that isn’t on a disk: what programs haven’t used for a while is compressed and stays in memory.'
        : 'What programs haven’t used for a while is moved here, to make room in memory.',
      facts: desk.take('swap', item),
      links: [`${BLOCK}/${item.replace('/dev/', '')}`],
    });
  });
  const PUMPS: readonly (readonly [string, string, readonly string[], string])[] = [
    ['Read from disks', 'pgpgin', [], 'In KiB.'],
    ['Written to disks', 'pgpgout', [], 'In KiB.'],
    ['Back from swap', 'pswpin', [], 'Pages that a program needed again.'],
    ['Out to swap', 'pswpout', [], 'Pages that had to make room.'],
    [
      'Page faults',
      'pgfault',
      ['thp_fault_alloc', 'thp_fault_fallback', 'thp_collapse_alloc'],
      'A program touched memory that wasn’t there yet, and the kernel brought it. Normal, and fast.',
    ],
    [
      'Slow page faults',
      'pgmajfault',
      [],
      'The memory had to be read from a disk, so the program had to wait.',
    ],
    [
      'Cleaning up',
      'pgsteal_kswapd',
      ['pgscan_kswapd', 'workingset_refault_anon', 'workingset_refault_file', 'compact_stall'],
      'The kernel frees memory in the background, before it runs out.',
    ],
    [
      'Cleaning up in a hurry',
      'pgsteal_direct',
      ['pgscan_direct'],
      'Memory ran short, so programs had to free some themselves before they could go on.',
    ],
    [
      'Programs killed',
      'oom_kill',
      [],
      'Nothing else helped: the kernel ended a program to get memory back.',
    ],
  ];
  const pumps = PUMPS.filter(([, key]) => store.number('paging', '', key) !== null).map(
    ([name, key, others, about]) => {
      const rate = store.rate('paging', '', key);
      return building({
        id: `paging/${key}`,
        name,
        height: 0.05 + 0.7 * logarithmic(rate ?? 0, 1e6),
        shade: (rate ?? 0) > 0 ? logarithmic(rate ?? 0, 1e6) : 'quiet',
        summary: perSecond(rate),
        about,
        facts: desk.take('paging', '', [key, ...others]),
      });
    },
  );
  return {
    name: 'Gasometer',
    about: 'The memory, and what flows in and out.',
    summary: `${percent(used)} of ${formatSize(total)} in use`,
    sections: [
      {
        name: 'Memory',
        about:
          'Everything the memory is used for, as rings of one tank, from below: the kernel, drivers, programs and shared memory. The ring of glass holds copies of files, which the kernel can give away at once. Above it, memory is empty.',
        buildings: tanks,
      },
      { name: 'Swap', buildings: swap },
      { name: 'Pumps', buildings: pumps },
    ],
  };
}

/** From here on, a device without a limit of its own counts as hot. */
const HOT_CELSIUS = 95;
/** What counts as a lot, per unit of a meter. */
const LARGE: Readonly<Partial<Record<FactUnit, number>>> = {
  [FactUnit.Rpm]: 6000,
  [FactUnit.Watts]: 100,
  [FactUnit.Volts]: 20,
  [FactUnit.Amperes]: 5,
  [FactUnit.Hertz]: 3e9,
};

function tvTower(desk: Desk): Quarter {
  const { store } = desk;
  const thermometers: Building[] = [];
  const fans: Building[] = [];
  const meters: Building[] = [];
  let hottest = -Infinity;
  for (const item of store.items('sensors')) {
    const main = store.facts('sensors', item).find(({ key }) => key !== 'critical');
    if (typeof main?.value !== 'number') {
      continue;
    }
    const { value, unit } = main;
    const facts = desk.take('sensors', item);
    if (unit === FactUnit.Celsius) {
      const limit = desk.number('sensors', item, 'critical') || HOT_CELSIUS;
      hottest = Math.max(hottest, value);
      thermometers.push(
        building({
          id: `sensors/${item}`,
          name: item,
          height: 0.05 + 0.95 * clamp(value / 100),
          level: clamp(value / 100),
          // Room temperature is cold, the limit is hot.
          shade: clamp((value - 20) / (limit - 20)),
          summary: `${value.toFixed(0)} °C`,
          about: 'A thermometer in the machine. The closer it is to its limit, the redder it gets.',
          facts,
        }),
      );
      continue;
    }
    const share = clamp(Math.abs(value) / (LARGE[unit] ?? 100));
    (unit === FactUnit.Rpm ? fans : meters).push(
      building({
        id: `sensors/${item}`,
        name: item,
        height: 0.05 + 0.5 * share,
        level: share,
        shade: unit === FactUnit.Rpm ? share : 'info',
        summary: formatFact(main, null),
        about:
          unit === FactUnit.Rpm
            ? 'A fan. Its blades turn with its speed, but much slower, or you couldn’t see them. The faster, the brighter its ring.'
            : 'A meter for electricity or a clock rate.',
        facts,
      }),
    );
  }
  return {
    name: 'TV Tower',
    about: 'Temperatures and fans.',
    summary: Number.isFinite(hottest) ? `up to ${hottest.toFixed(0)} °C` : '',
    sections: [
      {
        name: 'Thermometers',
        about:
          'One for each sensor. The sphere of the tower shines in the color of the one that is closest to its limit: blue is cool, red is hot. Only the three that are closest to theirs stand at its foot.',
        ...(Number.isFinite(hottest) && { label: `up to ${hottest.toFixed(0)} °C` }),
        buildings: thermometers,
      },
      { name: 'Fans', buildings: fans },
      { name: 'Electricity', buildings: meters },
    ],
  };
}

/** Stands for processes that have no building of their own (ADR 0023). */
const blockOf = (id: string, name: string, about: string, people: readonly number[]): Building =>
  building({
    id,
    name,
    height: 0.04 + 0.96 * logarithmic(people.length, 1000),
    shade: people.length === 0 ? 'quiet' : 'info',
    summary: formatPeople(people.length),
    about,
    facts: [],
    people,
  });

function reichstag(
  desk: Desk,
  crowd: Crowd,
  refusals: readonly Refusal[],
  processes: ProcessStore,
  now: number,
): Quarter {
  const { store } = desk;
  const valueOf = (group: string, item: string, key: string): number | string =>
    store.number(group, item, key) ?? store.text(group, item, key) ?? '';
  // Where AppArmor does the job of SELinux, it gets its flag: "SELinux: off" would look like a hole.
  const hasAppArmor = store.items('security modules').includes('apparmor');
  const bollards = store.items('security').map((item) => {
    const value = valueOf('security', item, 'value');
    if (item === 'SELinux' && value === 'off' && hasAppArmor) {
      const flag = protection('security', item, checkSetting('AppArmor', 'on'), 'on', [
        ...desk.take('security', item),
      ]);
      return { ...flag, name: 'AppArmor' };
    }
    return protection('security', item, checkSetting(item, value), String(value), [
      ...desk.take('security', item),
      // The firmware is who checks the first signature.
      ...(item === 'Secure Boot' ? desk.take('firmware', 'System firmware') : []),
    ]);
  });
  const guards = store
    .items('security modules')
    .map((item) =>
      protection(
        'security modules',
        item,
        { mark: 'good', about: aboutGuard(item) },
        `guard number ${String(valueOf('security modules', item, 'position'))}`,
        desk.take('security modules', item),
      ),
    );
  const panes = store.items('vulnerabilities').map((item) => {
    const state = valueOf('vulnerabilities', item, 'state');
    return protection(
      'vulnerabilities',
      item,
      checkVulnerability(state),
      String(state),
      desk.take('vulnerabilities', item),
    );
  });
  // Build options that protect have a bollard too; the others are lines of the kernel (ADR 0028).
  const traits: GroupedFact[] = [];
  for (const item of store.items('kernel config')) {
    const value = valueOf('kernel config', item, 'value');
    const check = checkOption(item, value);
    const facts = desk.take('kernel config', item);
    if (check === null || check.mark === 'info') {
      traits.push(...facts.map((fact) => ({ ...fact, key: item })));
    } else {
      bollards.push(protection('kernel config', item, check, `built with ${String(value)}`, facts));
    }
  }
  const repairs = store
    .items('livepatches')
    .map((item) =>
      protection(
        'livepatches',
        item,
        { mark: 'info', about: 'A repair of the running kernel, without a restart.' },
        String(valueOf('livepatches', item, 'state')),
        desk.take('livepatches', item),
      ),
    );
  const modules = [...store.items('modules')].sort().map((item) => {
    const size = desk.number('modules', item, 'size');
    const check = checkModule(store.text('modules', item, 'taint'));
    const users = desk.number('modules', item, 'users');
    return building({
      id: `modules/${item}`,
      name: item,
      height: 0.04 + 0.4 * clamp(Math.log2(1 + size / 4096) / 12),
      level: users > 0 ? 1 : 0,
      // Signed modules are the normal case. Only the others should catch the eye.
      shade: check.mark === 'good' ? 'plain' : check.mark,
      summary: `${formatSize(size)}, ${users > 0 ? 'in use' : 'only loaded'}${check.mark === 'weak' ? ', no valid signature' : ''}`,
      about: check.about,
      facts: desk.take('modules', item),
    });
  });
  const reasons = taintReasons(desk.number('kernel', '', 'taint'));
  const release = store.text('kernel', '', 'release');
  // The kernel's log, from the journal (dmesg needs a right that the sensor doesn't have).
  const kernelLog = complaintsOf(store, 'kernel');
  const crashed = store.number('kernel crashes', '', 'crashes') ?? 0;
  const crashedAt = new Date((store.number('kernel crashes', '', 'last at') ?? 0) * 1000);
  const crashReport =
    crashed === 0
      ? []
      : [
          `It saved ${crashed === 1 ? 'a report of a crash' : `reports of ${String(crashed)} crashes`} (pstore): the last was ${store.text('kernel crashes', '', 'last reason') === 'panic' ? 'a panic, after which the computer had to start again' : `an ${store.text('kernel crashes', '', 'last reason') ?? 'oops'}`}${
            Number.isNaN(crashedAt.getTime()) || crashedAt.getTime() === 0
              ? ''
              : `, on ${crashedAt.toISOString().slice(0, 10)}`
          }.`,
        ];
  const kernel =
    release === null
      ? []
      : [
          building({
            id: 'kernel/',
            name: `Linux ${release}`,
            height: 1,
            // Not weak for a taint: that mark is for those who read reports about errors.
            shade:
              complaintsMark(kernelLog) ?? (reasons.length > 0 || crashed > 0 ? 'info' : 'good'),
            summary: [
              reasons.length > 0 ? 'tainted' : 'clean',
              summarizeComplaints(kernelLog),
              crashed === 0
                ? ''
                : crashed === 1
                  ? '1 crash saved'
                  : `${String(crashed)} crashes saved`,
            ]
              .filter((part) => part !== '')
              .join(', '),
            about: [
              'The kernel: the only program that may do everything. All others have to ask it.',
              ...(reasons.length > 0
                ? [
                    `It is marked as tainted, because ${reasons.join(', and ')}. Its developers then don’t trust reports about errors.`,
                  ]
                : []),
              ...describeComplaints(kernelLog),
              ...crashReport,
            ].join(' '),
            facts: [
              ...desk.take('kernel', ''),
              ...traits,
              ...desk.take(JOURNAL, 'kernel'),
              ...desk.take('kernel crashes', ''),
            ],
          }),
        ];
  const threads = crowd.get(BLOCKS.staff) ?? [];
  const work = threads.reduce((sum, id) => sum + (processes.load(id) ?? 0), 0);
  const staff =
    threads.length === 0
      ? []
      : [
          {
            ...blockOf(
              BLOCKS.staff,
              'Kernel threads',
              'Threads of the kernel itself. They tidy up memory, write to disks and serve devices. Their names say what for. The more they work, the more windows of the building are lit.',
              threads,
            ),
            level: clamp(work),
            summary: `${String(threads.length)} threads, ${(work * 100).toFixed(1)}% of a processor`,
          },
        ];
  // Only those a process holds: the kernel's own list needs CAP_SYS_ADMIN (ADR 0028).
  const programs = [...bpfHolders(processes)]
    .sort(([a], [b]) => a - b)
    .map(([kind, { ids, people }]) =>
      building({
        id: `ebpf/${String(kind)}`,
        name: bpfKind(kind),
        height: 0.1 + 0.6 * logarithmic(ids.size, 100),
        shade: 'info',
        summary: ids.size === 1 ? '1 program' : `${String(ids.size)} programs`,
        about:
          'Small programs that a process loaded into the kernel, which checked them first. They run when something happens in the kernel. The people hold them; programs that only the kernel still holds can’t be seen.',
        facts: [],
        people,
      }),
    );
  const judged = [...bollards, ...panes];
  const count = (mark: Mark): string => String(judged.filter(({ shade }) => shade === mark).length);
  return {
    name: 'Reichstag',
    about:
      'The seat of the kernel. Bollards in front of it stand for what protects it, and the long office building beside it for its modules.',
    summary: `${count('good')} protections hold, ${count('weak')} could be stronger`,
    sections: [
      {
        name: 'Protections',
        about:
          'One bollard for each protection. Up, with a green ring: it holds. Half up and orange: it could be stronger. Sunk into the ground: it is off, or there is nothing to judge. SELinux, or AppArmor in its place, has the large flag on the roof.',
        buildings: bollards,
      },
      doors(desk),
      { name: 'Kernel', buildings: kernel },
      {
        name: 'Modules',
        about:
          'Parts of the kernel that are loaded when they are needed, mostly drivers. Each has a window in this office building: lit when something uses it, dark when it is only loaded, orange without a valid signature.',
        summary: `${String(modules.length)} modules, ${String(modules.filter(({ level }) => level === 1).length)} in use`,
        buildings: modules,
      },
      pavilion(guards, refusals, now),
      {
        name: 'Dome',
        about:
          'One pane for each known hole in the design of processors. Clear: this processor is safe from it. Dark: it is not.',
        buildings: panes,
      },
      { name: 'Repairs', buildings: repairs },
      { name: 'Kernel threads', buildings: staff },
      { name: 'eBPF programs', buildings: programs },
      auditOffice(desk),
    ],
  };
}

const BOOT = 'this boot';
const PHASES = ['firmware', 'loader', 'kernel', 'initrd', 'userspace'] as const;

/** How long this boot took, phase by phase. */
function describeBoot(store: FactStore): string {
  const all = store.number('boot', BOOT, 'in all');
  const phases = PHASES.flatMap((phase) => {
    const seconds = store.number('boot', BOOT, phase);
    return seconds === null ? [] : [`${seconds.toFixed(1)} s ${phase}`];
  });
  if (store.text('boot', BOOT, 'state') === 'still starting') {
    return 'This boot is still starting.';
  }
  return all === null || phases.length === 0
    ? ''
    : `This boot took ${all.toFixed(1)} s: ${phases.join(', ')}. Firmware and loader ran before the kernel; userspace is systemd starting everything else.`;
}

function shipyard(desk: Desk): Quarter {
  const { store } = desk;
  const images = store.items('images').map((item) => {
    const state = store.text('images', item, 'state') ?? '';
    const [height, shade, about, label] = IMAGE_STATES.get(state) ?? [0.5, 'plain', '', state];
    return building({
      id: `images/${item}`,
      name: `${store.text('images', item, 'system') ?? ''} ${store.text('images', item, 'version') ?? item}`.trim(),
      label,
      height,
      shade,
      summary: state,
      about: `A complete, read-only image of the system (everything below /usr). ${about}${
        state === 'running' ? ` ${describeBoot(store)}` : ''
      }`,
      facts: [
        ...desk.take('images', item),
        ...(state === 'running' ? desk.take('boot', BOOT) : []),
      ],
    });
  });
  const hasImages = images.length > 0;
  // Without images (not an image-based system), this boot stands on its own.
  const boot = desk.take('boot', BOOT);
  if (boot.length > 0) {
    images.push(
      building({
        id: `boot/${BOOT}`,
        name: 'This boot',
        label: 'Running',
        height: 0.5,
        shade: 'good',
        summary: '',
        about: describeBoot(store),
        facts: boot,
      }),
    );
  }
  const entries = store.items('boot entries').map((item) =>
    building({
      id: `boot entries/${item}`,
      name: store.text('boot entries', item, 'title') ?? item,
      height: 0.2,
      shade: 'info',
      summary: 'in the boot menu',
      about: 'A line in the menu that appears when the computer starts.',
      facts: desk.take('boot entries', item),
    }),
  );
  // The last update: the image that arrived last, whether it runs yet or not.
  const arrivals = store
    .items('images')
    .map((item) => store.number('images', item, 'arrived') ?? 0)
    .filter((seconds) => seconds > 0);
  // A broken stream can carry any number, and toISOString() throws for an impossible date.
  const last = new Date(Math.max(0, ...arrivals) * 1000);
  const updated =
    arrivals.length === 0 || Number.isNaN(last.getTime())
      ? ''
      : `, updated ${last.toISOString().slice(0, 10)}`;
  return {
    name: 'Shipyard',
    about:
      'The images of the system, and what the boot menu offers. An update puts a new image next to the running one; it runs after the next restart. Packages that rpm-ostree added or removed are part of each image. A system without images changes its packages in place, so only the running system lies here.',
    summary: !hasImages
      ? 'no images, only packages'
      : (images.length === 1 ? '1 image' : `${String(images.length)} images`) + updated,
    sections: [
      { name: 'Systems', buildings: images },
      { name: 'Boot menu', buildings: entries },
    ],
  };
}

/** Who has no building of its own: those who should start again, and those whose program the city can't show. */
function tacheles(crowd: Crowd, processes: ProcessStore): Quarter {
  const of = (block: string): readonly number[] => crowd.get(block) ?? [];
  const homeless = of(BLOCKS.homeless);
  const programs = new Set(homeless.map((id) => processes.byId.get(id)?.name ?? id)).size;
  const old = {
    ...blockOf(
      BLOCKS.homeless,
      'Program deleted',
      'The file of their program was deleted or replaced by an update. They go on with the old one until they are started again.',
      homeless,
    ),
    label:
      programs === 0
        ? 'Nothing needs a restart'
        : programs === 1
          ? '1 program needs a restart'
          : `${String(programs)} programs need a restart`,
  };
  const hostel = [
    blockOf(
      BLOCKS.foreign,
      'From elsewhere',
      'Their program is in a folder that the city doesn’t show, or in a container that it doesn’t know. Those of known containers and Flatpak apps are at the container terminal.',
      of(BLOCKS.foreign),
    ),
    blockOf(
      BLOCKS.hidden,
      'Hidden',
      'The kernel doesn’t tell us which program they run, because they belong to another user.',
      of(BLOCKS.hidden),
    ),
  ];
  const count = [old, ...hostel].reduce((sum, { people }) => sum + (people?.length ?? 0), 0);
  return {
    name: 'Tacheles',
    about: 'Running programs whose file has no building in the city.',
    summary: formatPeople(count),
    // All three or none, so that they keep their places.
    sections: [
      { name: 'Old programs', buildings: count === 0 ? [] : [old] },
      { name: 'Hostel', buildings: count === 0 ? [] : hostel },
    ],
  };
}

/** Facts that nobody has made a plan for. They get a plain building each. */
function unsorted(desk: Desk): Quarter {
  const buildings = desk.rest().map(({ group, item, facts }) =>
    building({
      id: `unsorted/${group}/${item}`,
      name: item === '' ? group : `${group}: ${item}`,
      height: 0.3,
      summary: facts.length === 1 ? '1 fact' : `${String(facts.length)} facts`,
      about: 'The collector reports this, but the city has no plan for it yet.',
      facts,
    }),
  );
  return {
    name: 'Unsorted',
    about: 'What has no place of its own yet.',
    summary: String(buildings.length),
    sections: [{ name: 'Unsorted', buildings }],
  };
}

const NOBODY: Crowd = new Map();

/** All quarters with at least one building, from west to east. */
export function planQuarters(
  store: FactStore,
  crowd = NOBODY,
  processes = new ProcessStore(),
  programs: readonly Registered[] = [],
  sockets = new SocketStore(),
  refusals: readonly Refusal[] = [],
  mounts: readonly Mount[] = [],
  victims: readonly Received[] = [],
  /** On the page's clock, in seconds. */
  now = 0,
): Quarter[] {
  const desk = new Desk(store);
  // In this order on purpose: "Unsorted" takes what the others left.
  return [
    (d: Desk) => powerStation(d, processes),
    fireStation,
    (d: Desk) => reichstag(d, crowd, refusals, processes, now),
    gasometer,
    tvTower,
    shipyard,
    () => tacheles(crowd, processes),
    (d: Desk) => cityGates(d, { sockets, processes, now }),
    (d: Desk) => compoundsQuarter(d, processes),
    (d: Desk) => workshop(d, processes),
    (d: Desk) => storage(d, mounts),
    (d: Desk) => softwareQuarter(d, processes),
    (d: Desk) => townHall(d, processes, programs, victims),
    unsorted,
  ]
    .map((plan) => plan(desk))
    .map((quarter) => ({
      ...quarter,
      sections: quarter.sections.filter(({ buildings }) => buildings.length > 0),
    }))
    .filter(({ sections }) => sections.length > 0);
}
