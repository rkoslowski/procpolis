import type { FactStore } from './facts';

// The devices of the workshop (track R4): what sysfs and udev's hardware database say about each
// PCI and USB device. Pure TypeScript.

export const PCI = 'pci devices';
export const USB = 'usb devices';

/** A device's name for people: its model, else its vendor, else its kind, else its address. */
export function deviceName(store: FactStore, group: string, item: string): string {
  for (const key of ['model', 'vendor', 'kind']) {
    const text = store.text(group, item, key);
    if (text !== null && text !== '') {
      return text;
    }
  }
  return item;
}

/** The IDs of the modules that drive a device. Drivers that are built into the kernel have none in the city. */
export const moduleLinks = (store: FactStore, group: string, item: string): string[] =>
  (store.text(group, item, 'module') ?? '')
    .split(', ')
    .filter((module) => module !== '')
    .map((module) => `modules/${module}`);

/** The other PCI devices in the same IOMMU group, which can reach each other's memory. */
export function iommuNeighbors(store: FactStore, address: string): string[] | null {
  const group = store.text(PCI, address, 'IOMMU group');
  if (group === null) {
    return null;
  }
  return store
    .items(PCI)
    .filter((other) => other !== address && store.text(PCI, other, 'IOMMU group') === group);
}

/** One or two sentences about a PCI device's driver and its IOMMU group. */
export function describePci(store: FactStore, address: string): string {
  const driver = store.text(PCI, address, 'driver');
  const module = store.text(PCI, address, 'module');
  const kind = store.text(PCI, address, 'kind') ?? 'A device';
  const parts = [
    `${kind}, on the PCI bus inside the computer.`,
    driver === null
      ? 'No driver has taken it: the kernel knows it is there, and nothing more.'
      : `The kernel talks to it through the driver ${driver}${module === null || module === driver ? '' : `, in the module ${module}`}.`,
  ];
  const group = store.text(PCI, address, 'IOMMU group');
  const others = iommuNeighbors(store, address);
  if (group !== null && others !== null) {
    parts.push(
      others.length === 0
        ? `The IOMMU keeps it apart (group ${group}): it can reach only memory that the kernel gives it.`
        : `It shares IOMMU group ${group} with ${others.map((other) => deviceName(store, PCI, other)).join(', ')}: these could reach each other’s memory.`,
    );
  }
  return parts.join(' ');
}

/** One or two sentences about a USB device. */
export function describeUsb(store: FactStore, item: string): string {
  if (item.startsWith('usb')) {
    return 'The root of a USB bus: the controller’s own hub, where the ports begin.';
  }
  const kind = store.text(USB, item, 'kind');
  const driver = store.text(USB, item, 'driver');
  return [
    `A USB device${kind === null ? '' : ` (${kind})`}, plugged in behind ${store.text(USB, item, 'behind') ?? 'a hub'}.`,
    driver === null
      ? 'No driver has taken it.'
      : `The kernel talks to it through ${driver.includes(',') ? 'the drivers' : 'the driver'} ${driver}.`,
  ].join(' ');
}
