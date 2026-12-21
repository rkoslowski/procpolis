import type { Mount } from '../store/mounts';
import { BLOCK, builtOn, describeBlock, madeFrom, mountsOf } from '../store/storage';
import { formatSize } from '../ui/format';
import { cameAndWent, vanished } from './hotplug';
import { building, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// The storage stack (track R4, ADR 0028): each disk is a plate, and what is made from it stands
// on it: partitions, then encryption or logical volumes, then the filesystem's mounts in the
// summary. Plain blocks until all data is there (ADR 0023). Pure TypeScript, no DOM, no Three.js.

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
  return building({
    id: `${BLOCK}/${device}`,
    name: store.text(BLOCK, device, 'model') ?? device,
    height: logarithmic(size, LARGEST),
    shade: points.length === 0 && inside.length === 0 && filesystem !== 'swap' ? 'quiet' : 'plain',
    summary: [
      store.text(BLOCK, device, 'kind') ?? '',
      formatSize(size),
      filesystem ?? '',
      points.length === 0 ? '' : `at ${points[0] ?? ''}${points.length > 1 ? ' …' : ''}`,
    ]
      .filter((part) => part !== '')
      .join(', '),
    about: describeBlock(store, mounts, device),
    facts: [...desk.take(BLOCK, device), ...cameAndWent(desk, BLOCK, device)],
    ...(inside.length > 0 ? { inside } : {}),
  });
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
          'Each disk is a plate; on it stand its partitions, and on those what is made from them. Gray: holds nothing that is mounted.',
        buildings: build(disks),
        weight: Math.max(disks.length * 3, 3),
      },
      {
        name: 'Other block devices',
        about:
          'Devices that behave like disks without being one: compressed memory, files used as disks. And for ten minutes, flat, what was removed.',
        buildings: [
          ...build(roots.filter((device) => !disks.includes(device))),
          ...vanished(desk, BLOCK),
        ],
        weight: Math.max(roots.length - disks.length, 1),
      },
    ],
  };
}
