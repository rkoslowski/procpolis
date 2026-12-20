import { expect, it } from 'vitest';

import { describeMachines, machineName } from './machines';

it('reads the name QEMU was given', () => {
  expect(
    machineName('qemu-system-x86_64\0-name\0guest=fedora,debug-threads=on\0-m\x004096\0'),
  ).toBe('fedora');
  expect(machineName('qemu-kvm\0-name\0test\0')).toBe('test');
  expect(machineName('qemu-kvm\0-name\0')).toBeNull();
  expect(machineName('qemu-kvm\0-name')).toBeNull();
  expect(machineName('qemu-kvm\0-name\0guest=\0')).toBeNull();
  expect(machineName('qemu-kvm\0-m\x004096\0')).toBeNull();
});

it('counts machines and processors', () => {
  expect(describeMachines({ machines: 1, processors: 1 })).toBe(
    '1 virtual machine with 1 processor',
  );
  expect(describeMachines({ machines: 2, processors: 6 })).toBe(
    '2 virtual machines with 6 processors',
  );
});
