import type { FactStore } from './facts';
import type { Mount } from './mounts';

// The storage stack (track R4): disks, the partitions on them, what is mapped on top (encryption,
// logical volumes, RAID), and where their filesystems are mounted. Pure TypeScript.

export const BLOCK = 'block devices';

/** The devices that a block device is made from: a partition's disk, an encryption's partition. */
export function madeFrom(store: FactStore, device: string): string[] {
  return (store.text(BLOCK, device, 'on') ?? '').split(', ').filter((name) => name !== '');
}

/** The devices that stand directly on `device`, such as the partitions of a disk. */
export function builtOn(store: FactStore, device: string): string[] {
  return store.items(BLOCK).filter((other) => madeFrom(store, other).includes(device));
}

/** Where the filesystem on a device is mounted: every mount with it as its source. */
export function mountsOf(store: FactStore, mounts: readonly Mount[], device: string): Mount[] {
  const file = store.text(BLOCK, device, 'device file') ?? `/dev/${device}`;
  return mounts.filter(({ source }) => source === file);
}

const ABOUT_KIND: Readonly<Record<string, string>> = {
  partition: 'A part of the disk {on}, with a filesystem of its own.',
  'logical volume':
    'A logical volume (LVM), carved out of {on}: it can grow and move between disks.',
  mapped: 'A device that the kernel’s device mapper builds on top of {on}.',
  'compressed memory':
    'Not a disk: a part of memory that holds pages compressed (zram). The system swaps here before anything reaches a disk.',
  loop: 'A file that the kernel offers as if it were a disk.',
};

function aboutKind(store: FactStore, device: string): string {
  const kind = store.text(BLOCK, device, 'kind') ?? '';
  const on = madeFrom(store, device).join(' and ') || 'other devices';
  if (kind === 'disk') {
    const medium = store.text(BLOCK, device, 'medium');
    const bus = store.text(BLOCK, device, 'connected by');
    const behind = store.text(BLOCK, device, 'behind');
    return [
      `A ${medium === null ? '' : `${medium} `}disk`,
      bus === null ? '' : `, connected by ${bus}`,
      behind === null ? '' : `, behind the controller ${behind} in the workshop`,
      '.',
    ].join('');
  }
  if (kind.startsWith('encrypted')) {
    return `An encrypted view of ${on}: what is written here reaches the disk scrambled, and only after the key was given (at boot, or when you unlock it).`;
  }
  if (kind.startsWith('RAID')) {
    return `A software RAID made from ${on}: they hold copies of the same data, or share it out.`;
  }
  return (ABOUT_KIND[kind] ?? 'A block device.').replace('{on}', on);
}

function aboutContents(store: FactStore, mounts: readonly Mount[], device: string): string[] {
  const filesystem = store.text(BLOCK, device, 'filesystem');
  if (filesystem === 'crypto_LUKS') {
    return [
      builtOn(store, device).length > 0
        ? 'It holds a LUKS header, and is unlocked: the device on top of it is the readable side.'
        : 'It holds a LUKS header, and is locked: nothing can read what is in it.',
    ];
  }
  if (filesystem === 'swap') {
    return ['It is swap space: memory pages go here when RAM runs short.'];
  }
  if (filesystem === null) {
    return builtOn(store, device).length > 0 ? [] : ['No filesystem that udev recognizes.'];
  }
  const points = mountsOf(store, mounts, device).map(({ point }) => point);
  const subvolumes = store.text(BLOCK, device, 'subvolumes');
  return [
    `It holds a ${filesystem} filesystem${points.length === 0 ? ', not mounted.' : `, mounted at ${points.join(', ')}.`}`,
    ...(subvolumes === null
      ? []
      : [
          `btrfs divides it into subvolumes, which mount like filesystems of their own; mounted are ${subvolumes}.`,
        ]),
  ];
}

/** Two or three sentences about a block device: what it is, and what it holds. */
export function describeBlock(store: FactStore, mounts: readonly Mount[], device: string): string {
  return [aboutKind(store, device), ...aboutContents(store, mounts, device)].join(' ');
}

/** How full a disk is, as far as anybody can know. */
export interface Fullness {
  /** In use in all filesystems on it, each counted once. Null if none is mounted. */
  readonly used: number | null;
  /** In partitions with something in it that is not mounted, so nobody knows how full they are. */
  readonly unknown: number;
}

/** Adds up a device and everything made from it. */
export function fullnessOf(
  store: FactStore,
  mounts: readonly Mount[],
  device: string,
  seen = new Set<string>(),
): Fullness {
  seen.add(device);
  // One filesystem can be mounted in many places (the subvolumes of btrfs), always with the same numbers.
  const [mount] = mountsOf(store, mounts, device).filter(({ total }) => total > 0);
  if (mount !== undefined) {
    return { used: Math.max(0, mount.total - mount.free), unknown: 0 };
  }
  // Part of a RAID counts on the first of its disks only.
  const above = builtOn(store, device).filter(
    (other) => !seen.has(other) && madeFrom(store, other)[0] === device,
  );
  if (above.length === 0) {
    const filesystem = store.text(BLOCK, device, 'filesystem');
    const isKnown = filesystem === null || filesystem === 'swap';
    return { used: null, unknown: isKnown ? 0 : (store.number(BLOCK, device, 'size') ?? 0) };
  }
  const parts = above.map((other) => fullnessOf(store, mounts, other, seen));
  const known = parts.flatMap(({ used }) => (used === null ? [] : [used]));
  return {
    used: known.length === 0 ? null : known.reduce((sum, used) => sum + used, 0),
    unknown: parts.reduce((sum, { unknown }) => sum + unknown, 0),
  };
}
