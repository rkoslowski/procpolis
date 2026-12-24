import { describePci, describeUsb, deviceName, moduleLinks, PCI, USB } from '../store/devices';
import { WATCHERS, watcherHolders } from '../store/held';
import type { ProcessStore } from '../store/processes';
import { cameAndWent, vanished } from './hotplug';
import { building, type Building, type Desk, type Quarter } from './quarter';

// The workshop (track R4, ADR 0028): one building per device, by how it is connected.
// Pure TypeScript, no DOM and no Three.js.

const INPUT = 'input devices';
const UPDATES = 'firmware updates';

function pciDevices(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(PCI).map((address) => {
    const driver = store.text(PCI, address, 'driver');
    const isBridge = /bridge/i.test(store.text(PCI, address, 'kind') ?? '');
    return building({
      id: `${PCI}/${address}`,
      name: deviceName(store, PCI, address),
      height: isBridge ? 0.12 : 0.3,
      shade: driver === null ? 'quiet' : 'plain',
      summary: [store.text(PCI, address, 'kind') ?? '', driver ?? 'no driver']
        .filter((part) => part !== '')
        .join(', '),
      about: describePci(store, address),
      facts: [...desk.take(PCI, address), ...cameAndWent(desk, PCI, address)],
      links: moduleLinks(store, PCI, address),
    });
  });
}

function usbDevices(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(USB).map((item) => {
    const speed = store.number(USB, item, 'speed in Mbit/s');
    const isRoot = item.startsWith('usb');
    return building({
      id: `${USB}/${item}`,
      name: isRoot ? `USB bus ${item.slice(3)}` : deviceName(store, USB, item),
      height: isRoot ? 0.1 : 0.25,
      shade: isRoot ? 'quiet' : store.text(USB, item, 'driver') === null ? 'quiet' : 'plain',
      summary: [
        store.text(USB, item, 'kind') ?? '',
        speed === null ? '' : `${String(speed)} Mbit/s`,
      ]
        .filter((part) => part !== '')
        .join(', '),
      about: describeUsb(store, item),
      facts: [...desk.take(USB, item), ...cameAndWent(desk, USB, item)],
      links: moduleLinks(store, USB, item),
    });
  });
}

function inputDevices(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(INPUT).map((device) =>
    building({
      id: `${INPUT}/${device}`,
      name: store.text(INPUT, device, 'name') ?? device,
      height: 0.2,
      shade: 'plain',
      summary: store.text(INPUT, device, 'kind') ?? '',
      about:
        'An input device as the kernel offers it to programs (/dev/input). The name comes from the device itself. Which processes read it, their inspector says.',
      facts: [...desk.take(INPUT, device), ...cameAndWent(desk, INPUT, device)],
    }),
  );
}

function watchers(desk: Desk, processes: ProcessStore): Building[] {
  const { store } = desk;
  const holders = watcherHolders(processes);
  return store.items(WATCHERS).map((item) => {
    const people = holders.get(item) ?? [];
    const names = people.flatMap((id) => processes.byId.get(id) ?? []).map(({ name }) => name);
    const isCamera = store.text(WATCHERS, item, 'kind') === 'camera';
    return building({
      id: `${WATCHERS}/${item}`,
      name: store.text(WATCHERS, item, 'name') ?? item,
      height: 0.35,
      // The hot end of the scale: this is worth a look.
      shade: people.length > 0 ? 1 : 'plain',
      summary: `${isCamera ? 'camera' : 'microphone'}, ${people.length === 0 ? 'nobody has it open' : `open in ${[...new Set(names)].join(', ')}`}`,
      about:
        'It lights up while a process has it open, a few seconds late at most. Often that is PipeWire (or WirePlumber), which passes the picture or the sound on to the programs that asked for it. Without the sensor of the system, only your own processes can be seen.',
      facts: desk.take(WATCHERS, item),
      people,
    });
  });
}

function firmwareUpdates(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(UPDATES).map((device) =>
    building({
      id: `${UPDATES}/${device}`,
      name: device,
      height: 0.3,
      shade: 'weak',
      summary: `${store.text(UPDATES, device, 'version') ?? '?'} → ${store.text(UPDATES, device, 'update') ?? '?'}`,
      about:
        'A newer firmware waits for this device. fwupd found it, the service that updates firmware; "fwupdmgr update" installs it. The city asks fwupd only while it runs, and never starts it.',
      facts: desk.take(UPDATES, device),
    }),
  );
}

export function workshop(desk: Desk, processes: ProcessStore): Quarter {
  const pci = pciDevices(desk);
  const usb = usbDevices(desk);
  const input = inputDevices(desk);
  const updates = firmwareUpdates(desk);
  const watching = watchers(desk, processes);
  const count = pci.length + usb.filter(({ id }) => !id.startsWith(`${USB}/usb`)).length;
  return {
    name: 'Workshop',
    about:
      'The devices of the computer, by how they are connected, with the drivers that serve them.',
    summary: count === 0 ? '' : `${String(count)} devices`,
    sections: [
      {
        name: 'PCI devices',
        about:
          'Devices on the PCI bus inside the computer: the processor’s helpers, graphics, network, storage, and the bridges they hang on. Gray: no driver has taken it.',
        buildings: [...pci, ...vanished(desk, PCI)],
        weight: Math.max(pci.length, 3),
      },
      {
        name: 'USB devices',
        about:
          'Devices plugged in over USB, and the hubs between them and the computer. One that was unplugged stays for ten minutes, gray and flat.',
        buildings: [...usb, ...vanished(desk, USB)],
        weight: Math.max(usb.length, 3),
      },
      {
        name: 'Input devices',
        about: 'What the kernel offers to programs as keyboards, mice, buttons and switches.',
        buildings: [...input, ...vanished(desk, INPUT)],
        weight: Math.max(input.length, 2),
      },
      ...(watching.length === 0
        ? []
        : [
            {
              name: 'Cameras and microphones',
              about: 'What can see and hear you. Red: a process has it open.',
              buildings: watching,
              weight: Math.max(watching.length, 2),
            },
          ]),
      ...(updates.length === 0
        ? []
        : [{ name: 'Firmware updates', buildings: updates, weight: updates.length }]),
    ],
  };
}
