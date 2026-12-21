import { describe, expect, it } from 'vitest';

import { describePci, describeUsb, deviceName, iommuNeighbors } from './devices';
import { FactStore } from './facts';
import { facts } from './testing';

describe('the devices of the workshop', () => {
  const store = new FactStore();
  store.apply([
    facts('pci devices', {
      '0000:c4:00.0': {
        kind: 'VGA compatible controller',
        model: 'Phoenix',
        driver: 'amdgpu',
        module: 'amdgpu',
        'IOMMU group': '13',
      },
      '0000:c4:00.1': { kind: 'Audio device', model: 'HDMI audio', 'IOMMU group': '13' },
      '0000:c5:00.0': { kind: 'Network controller', driver: 'mt7921e', 'IOMMU group': '14' },
    }),
    facts('usb devices', {
      usb1: { kind: 'hub' },
      '1-3.1': { kind: 'wireless', vendor: 'Example', driver: 'btusb', behind: '1-3' },
      '1-4': {},
    }),
  ]);

  it('names a device by its model, vendor, kind or address', () => {
    expect(deviceName(store, 'pci devices', '0000:c4:00.0')).toBe('Phoenix');
    expect(deviceName(store, 'pci devices', '0000:c5:00.0')).toBe('Network controller');
    expect(deviceName(store, 'usb devices', '1-3.1')).toBe('Example');
    expect(deviceName(store, 'usb devices', '1-4')).toBe('1-4');
  });

  it('knows which devices share an IOMMU group', () => {
    expect(iommuNeighbors(store, '0000:c4:00.0')).toEqual(['0000:c4:00.1']);
    expect(iommuNeighbors(store, '0000:c5:00.0')).toEqual([]);
    expect(describePci(store, '0000:c4:00.0')).toContain(
      'It shares IOMMU group 13 with HDMI audio: these could reach each other’s memory.',
    );
    expect(describePci(store, '0000:c5:00.0')).toContain('The IOMMU keeps it apart (group 14)');
    expect(describePci(store, '0000:c4:00.1')).toContain('No driver has taken it');
  });

  it('tells a root hub from a device', () => {
    expect(describeUsb(store, 'usb1')).toContain('The root of a USB bus');
    expect(describeUsb(store, '1-3.1')).toBe(
      'A USB device (wireless), plugged in behind 1-3. The kernel talks to it through the driver btusb.',
    );
  });
});
