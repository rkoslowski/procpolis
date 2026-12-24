import type { Mount } from '../store/mounts';
import { PCI } from '../store/devices';
import { BLOCK, builtOn, describeBlock, fullnessOf, madeFrom, mountsOf } from '../store/storage';
import { formatSize } from '../ui/format';
import { cameAndWent, vanished } from './hotplug';
import {
  building,
  clamp,
  logarithmic,
  percent,
  type Building,
  type Desk,
  type Quarter,
} from './quarter';

// The storage stack (track R4, ADR 0028): each disk carries what is made from it, which lies
// above it: partitions, then encryption or logical volumes, then the mounts of the filesystem in the
// summary. How it looks is decided in roundhouse.ts. Pure TypeScript, no DOM, no Three.js.

/** What reached the disks, and came from them. */
const TRAFFIC = 'disk traffic';
/** Bytes per second. Below the first, a turntable stands; at the second, it can't get faster. */
const HARDLY_ANY = 1024;
const LARGE_TRAFFIC = 2 ** 30;

/** The size that makes a building as tall as it gets: 16 TiB. */
const LARGEST = 2 ** 44;

function stack(desk: Desk, mounts: readonly Mount[], device: string, seen: Set<string>): Building {
  const { store } = desk;
  seen.add(device);
  const size = store.number(BLOCK, device, 'size') ?? 0;
  // A device made from several (a RAID) stands on the first of them only.
  const inside = builtOn(store, device)
    .filter((other) => !seen.has(other) && madeFrom(store, other)[0] === device)
    .map((other) => stack(desk, mounts, other, seen));
  const points = mountsOf(store, mounts, device).map(({ point }) => point);
  const filesystem = store.text(BLOCK, device, 'filesystem');
  const [read, written] = ['read', 'written'].map((key) => store.rate(TRAFFIC, device, key) ?? 0);
  const moved = (read ?? 0) + (written ?? 0);
  const controller = store.text(BLOCK, device, 'behind');
  return building({
    id: `${BLOCK}/${device}`,
    name: store.text(BLOCK, device, 'model') ?? device,
    height: logarithmic(size, LARGEST),
    shade: points.length === 0 && inside.length === 0 && filesystem !== 'swap' ? 'quiet' : 'plain',
    pace: moved < HARDLY_ANY ? 0 : logarithmic(moved / HARDLY_ANY, LARGE_TRAFFIC / HARDLY_ANY),
    summary: [
      store.text(BLOCK, device, 'kind') ?? '',
      formatSize(size),
      filesystem ?? '',
      points.length === 0 ? '' : `at ${points[0] ?? ''}${points.length > 1 ? ' …' : ''}`,
      moved < HARDLY_ANY ? '' : `${formatSize(moved)}/s`,
    ]
      .filter((part) => part !== '')
      .join(', '),
    about: describeBlock(store, mounts, device),
    facts: [
      ...desk.take(TRAFFIC, device),
      ...desk.take(BLOCK, device),
      ...cameAndWent(desk, BLOCK, device),
    ],
    ...(controller === null ? {} : { links: [`${PCI}/${controller}`] }),
    ...(inside.length > 0 ? { inside } : {}),
  });
}

/** A disk as a whole: how full it is, as far as its filesystems are mounted. */
function disk(desk: Desk, mounts: readonly Mount[], device: string, seen: Set<string>): Building {
  const { store } = desk;
  const { used, unknown } = fullnessOf(store, mounts, device);
  const size = store.number(BLOCK, device, 'size') ?? 0;
  const share = used === null || size === 0 ? null : clamp(used / size);
  // A few megabytes that only the firmware uses are not worth a word.
  const rest = unknown > 0.01 * size ? `, ${percent(unknown / size)} unknown` : '';
  const full = share === null ? 'not mounted' : `${percent(share)} full${rest}`;
  const stacked = stack(desk, mounts, device, seen);
  return {
    ...stacked,
    level: share,
    label: `${formatSize(size)} disk, ${full}`,
    summary: `${full}, ${stacked.summary}`,
    about:
      stacked.about +
      (share === null
        ? ' Nothing on it is mounted, so nobody knows how full it is.'
        : ` ${formatSize(used ?? 0)} of it are used by the filesystems that are mounted, each counted once.${
            rest === ''
              ? ''
              : ` How full the other ${formatSize(unknown)} are is unknown, because they are not mounted.`
          }`),
  };
}

export function storage(desk: Desk, mounts: readonly Mount[] = []): Quarter {
  const { store } = desk;
  const seen = new Set<string>();
  const roots = store.items(BLOCK).filter((device) => madeFrom(store, device).length === 0);
  const disks = roots.filter((device) => store.text(BLOCK, device, 'kind') === 'disk');
  const total = disks.reduce((sum, device) => sum + (store.number(BLOCK, device, 'size') ?? 0), 0);
  const build = (devices: string[]) => devices.map((device) => stack(desk, mounts, device, seen));
  return {
    name: 'Storage',
    about:
      'The storage stack: the disks, the partitions on them, what is mapped on top (encryption, logical volumes), and the filesystems that the city’s districts are mounted from.',
    summary:
      disks.length === 0
        ? ''
        : `${String(disks.length)} ${disks.length === 1 ? 'disk' : 'disks'}, ${formatSize(total)}`,
    sections: [
      {
        name: 'Disks',
        about:
          'Each disk is a roundhouse with ten stalls. A locomotive in a stall stands for each 10% that is full. The turntable turns while the disk is read or written, the more the faster. Partitions, and what is made from them, are in the list of the disk.',
        buildings: disks.map((device) => disk(desk, mounts, device, seen)),
      },
      {
        name: 'Other block devices',
        about:
          'Devices that behave like disks without being one: compressed memory, files used as disks. And for ten minutes, what was removed.',
        buildings: [
          ...build(roots.filter((device) => !disks.includes(device))),
          ...vanished(desk, BLOCK),
        ],
      },
    ],
  };
}
