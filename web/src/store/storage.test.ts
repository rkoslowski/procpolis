import { describe, expect, it } from 'vitest';

import { FactStore } from './facts';
import { builtOn, describeBlock, madeFrom, mountsOf } from './storage';
import { facts, mount } from './testing';

describe('the storage stack', () => {
  const store = new FactStore();
  store.apply([
    facts('block devices', {
      'dm-0': {
        kind: 'encrypted (LUKS2)',
        on: 'vda2',
        'device file': '/dev/mapper/luks-1',
        filesystem: 'btrfs',
        subvolumes: '/root, /home',
      },
      vda: {
        kind: 'disk',
        size: 2e9,
        medium: 'flash',
        'connected by': 'nvme',
        behind: '0000:03:00.0',
      },
      vda1: { kind: 'partition', on: 'vda', filesystem: 'ext4' },
      vda2: { kind: 'partition', on: 'vda', filesystem: 'crypto_LUKS' },
      vda3: { kind: 'partition', on: 'vda', filesystem: 'crypto_LUKS' },
      md0: { kind: 'RAID (raid1)', on: 'vda1, vda3' },
      zram0: { kind: 'compressed memory', filesystem: 'swap' },
    }),
  ]);
  const mounts = [
    { ...mount(2, 1, '/', 'btrfs'), source: '/dev/mapper/luks-1' },
    { ...mount(3, 2, '/var/home', 'btrfs'), source: '/dev/mapper/luks-1' },
    { ...mount(4, 2, '/boot', 'ext4'), source: '/dev/vda1' },
  ];

  it('knows what each device is made from, and what stands on it', () => {
    expect(madeFrom(store, 'md0')).toEqual(['vda1', 'vda3']);
    expect(madeFrom(store, 'vda')).toEqual([]);
    expect(builtOn(store, 'vda')).toEqual(['vda1', 'vda2', 'vda3']);
    expect(builtOn(store, 'vda3')).toEqual(['md0']);
  });

  it('finds the mounts of a device, also through its mapper name', () => {
    expect(mountsOf(store, mounts, 'dm-0').map(({ point }) => point)).toEqual(['/', '/var/home']);
    expect(mountsOf(store, mounts, 'vda1').map(({ point }) => point)).toEqual(['/boot']);
    expect(mountsOf(store, mounts, 'vda')).toEqual([]);
  });

  it('says what a device is and what it holds', () => {
    expect(describeBlock(store, mounts, 'vda')).toBe(
      'A flash disk, connected by nvme, behind the controller 0000:03:00.0 in the workshop.',
    );
    expect(describeBlock(store, mounts, 'dm-0')).toContain('An encrypted view of vda2');
    expect(describeBlock(store, mounts, 'dm-0')).toContain(
      'It holds a btrfs filesystem, mounted at /, /var/home. btrfs divides it into subvolumes, which mount like filesystems of their own; mounted are /root, /home.',
    );
    expect(describeBlock(store, mounts, 'vda2')).toContain('is unlocked');
    expect(describeBlock(store, mounts, 'vda1')).toBe(
      'A part of the disk vda, with a filesystem of its own. It holds a ext4 filesystem, mounted at /boot.',
    );
    expect(describeBlock(store, mounts, 'md0')).toBe(
      'A software RAID made from vda1 and vda3: they hold copies of the same data, or share it out. No filesystem that udev recognizes.',
    );
    expect(describeBlock(store, [], 'zram0')).toContain('swap space');
  });
});
