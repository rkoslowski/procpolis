import { compoundIdOf } from '../store/compounds';
import {
  containers,
  CONTAINERS,
  homeFolderOf,
  describeLayers,
  describeNetwork,
  describeUnit,
  KIND_NAMES,
  reachOf,
  type Container,
  type Reach,
} from '../store/containers';
import { FLATPAK_APPS, flatpakApps, reachOfApp, type FlatpakApp } from '../store/flatpaks';
import { findSandboxes, type Sandbox } from '../store/groups';
import { describeMachines, machineName, virtualMachines, type Machine } from '../store/machines';
import {
  imageId,
  imageOfContainer,
  INSTALLED,
  installed,
  installedId,
  runningApps,
} from '../store/installed';
import type { ProcessStore } from '../store/processes';
import { formatMap, NAMESPACES } from '../store/rights';
import { formatPeople, formatSize } from '../ui/format';
import { processName } from '../ui/process';
import { count } from './disk-space';
import { imageSections } from './images';
import { building, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// The container terminal: every container, toolbox, distrobox and Flatpak app that runs (track R2, ADR 0029), the other
// sandboxes, and the container images (ADR 0034). How it looks is decided in container-terminal.ts. Pure TypeScript, no
// DOM and no Three.js.

const ABOUT: Readonly<Record<string, string>> = {
  container:
    'A Podman container: its own files from an image, kept apart by namespaces and a control group.',
  toolbox:
    'A toolbox: a container made to feel like the host, for installing tools without changing the system image. It shares the home folder and the session on purpose, so it keeps nothing apart from the person who uses it.',
  distrobox:
    'A distrobox: a container made to feel like the host, for running another distribution. It shares the home folder, the session and the host’s files on purpose, so it is no protection, only a convenience.',
};

const sentence = (parts: readonly string[]) =>
  parts.length === 0 ? '' : ` ${parts.join('; ').replace(/^./, (c) => c.toUpperCase())}.`;

/** What each of them says: open with a way out, what leads out and what it shares. */
const wallsOf = ({ escapes, shares }: Reach, unread = false) => ({
  shade: escapes.length > 0 ? ('weak' as const) : unread ? ('info' as const) : ('good' as const),
  about:
    (escapes.length > 0 ? ` What leads out of it:${sentence(escapes)}` : '') +
    (shares.length > 0 ? ` What it shares with the host:${sentence(shares)}` : '') +
    (unread ? ' Its settings could not be read: they belong to another user.' : ''),
});

const heightOf = (people: readonly number[]) => 0.04 + 0.96 * logarithmic(people.length, 100);

function compound(desk: Desk, container: Container, people: readonly number[]): Building {
  const image = imageOfContainer(desk.store, container.id);
  const kind = KIND_NAMES[container.kind] ?? container.kind;
  const { shade, about } = wallsOf(
    reachOf(container, homeFolderOf(desk.store, container.user)),
    container.own === null,
  );
  return building({
    id: `containers/${container.id}`,
    name: container.name || container.id.slice(0, 12),
    height: heightOf(people),
    shade,
    summary: `${kind}${container.image === '' ? '' : ` from ${container.image}`}, ${formatPeople(people.length)}`,
    about:
      [
        ABOUT[container.kind] ?? '',
        describeUnit(container),
        describeLayers(container, formatSize),
        describeNetwork(container),
      ]
        .filter(Boolean)
        .join(' ') + about,
    // One folder per line on the wire, where no path has a line break; the inspector shows breaks as
    // escapes, so here they become commas.
    facts: desk
      .take(CONTAINERS, container.id)
      .map((fact) =>
        fact.key === 'host folders' && typeof fact.value === 'string'
          ? { ...fact, value: fact.value.trimEnd().split('\n').join(', ') }
          : fact,
      ),
    people: [...people],
    links: image === null ? [] : [imageId(image)],
  });
}

function app(
  desk: Desk,
  flatpak: FlatpakApp,
  people: readonly number[],
  from: string | undefined,
): Building {
  const { shade, about } = wallsOf(reachOfApp(flatpak));
  return building({
    id: `flatpak/${flatpak.id}`,
    name: flatpak.id,
    // "Firefox" is on the parcel, "org.mozilla.firefox" in the info panel.
    label: desk.store.text(INSTALLED, from ?? '', 'name') ?? flatpak.id.replace(/^.*\./, ''),
    height: heightOf(people),
    shade,
    summary: `Flatpak app${flatpak.runtime === '' ? '' : ` on ${flatpak.runtime}`}, ${formatPeople(people.length)}`,
    about:
      'A Flatpak app: it brings its own libraries (the runtime) and runs in a sandbox that bubblewrap builds from namespaces. What it may reach beyond that was granted when it was installed, and can be changed with Flatseal or `flatpak override`.' +
      about,
    facts: desk.take(FLATPAK_APPS, flatpak.id),
    people: [...people],
    links: from === undefined ? [] : [installedId(from)],
  });
}

function machine(found: Machine): Building {
  const { process } = found;
  return building({
    id: `machines/${String(process.id)}`,
    name: machineName(process.command) ?? processName(process),
    height: 0.04 + 0.96 * logarithmic(found.processors, 64),
    shade: 'good',
    summary: describeMachines(found),
    about:
      'A virtual machine: a whole computer that this process imitates, with a kernel of its own. The processor keeps it apart with help from the hardware (KVM), more strictly than namespaces keep a container apart: what runs in it doesn’t see the host’s kernel at all.',
    facts: [],
    people: [process.id],
  });
}

function sandbox({ id, own, people }: Sandbox): Building[] {
  const [oldest] = people;
  if (oldest === undefined) {
    return [];
  }
  const kinds = own.map((kind) => NAMESPACES[kind]?.[1] ?? '');
  const uidMap = oldest.rights?.uidMap ?? [];
  const isContainer = own.length >= NAMESPACES.length / 2;
  return [
    building({
      id,
      name: processName(oldest),
      height: own.length / NAMESPACES.length,
      shade: isContainer ? 'good' : 'info',
      summary: `${formatPeople(people.length)}, ${own.length === 1 ? '1 own namespace' : `${String(own.length)} own namespaces`}`,
      about:
        `Sees a part of the system as if it were all of it. Has its own: ${kinds.join(', ')}.` +
        (isContainer ? ' That is what a container is made of.' : '') +
        (uidMap.length > 0 ? ` Its users: ${formatMap(uidMap)}.` : ''),
      facts: [],
      people: people.map((process) => process.id),
    }),
  ];
}

export function compoundsQuarter(desk: Desk, processes: ProcessStore): Quarter {
  const members = new Map<string, number[]>();
  for (const process of processes.byId.values()) {
    const id = compoundIdOf(process.cgroup);
    if (id !== null) {
      members.set(id, [...(members.get(id) ?? []), process.id]);
    }
  }
  const boxes = containers(desk.store).map((container) =>
    compound(desk, container, members.get(`containers/${container.id}`) ?? []),
  );
  const from = runningApps(desk.store, installed(desk.store));
  const apps = flatpakApps(desk.store).map((flatpak) =>
    app(desk, flatpak, members.get(`flatpak/${flatpak.id}`) ?? [], from.get(flatpak.id)),
  );
  const machines = virtualMachines(processes).map(machine);
  const sandboxes = findSandboxes(processes, ({ cgroup }) => compoundIdOf(cgroup) !== null).flatMap(
    sandbox,
  );
  const images = imageSections(desk, processes);
  const parts = [
    count(boxes.length, 'container'),
    count(apps.length, 'running Flatpak app'),
    ...(machines.length === 0 ? [] : [count(machines.length, 'virtual machine')]),
    count(images[0]?.buildings.length ?? 0, 'image'),
  ];
  return {
    name: 'Container terminal',
    about:
      'Programs that run apart from the system, more or less: in containers, in virtual machines and in other sandboxes. At the back are the images that containers are made from.',
    summary: parts.join(', '),
    sections: [
      {
        name: 'Containers',
        about:
          'Podman containers, toolboxes and distroboxes that run now. Open doors with a red glow: it can reach the host, so what runs in it is not kept apart. A toolbox or distrobox has a wide open side, because it shares your home folder on purpose. Found through conmon, the small program that watches each container, and the files Podman wrote for it.',
        buildings: boxes,
      },
      {
        name: 'Flatpak apps',
        about:
          'Flatpak apps that run now, a parcel each. An open lid with a red glow: a permission leads out of the sandbox, so the app can do what the person who started it can. Read from the file /.flatpak-info that Flatpak puts into each sandbox.',
        buildings: apps,
      },
      {
        name: 'Virtual machines',
        about:
          'Processes that run a virtual machine through KVM, such as QEMU for GNOME Boxes or virt-manager. Containers with cooling and power of their own, because each has its own kernel.',
        buildings: machines,
      },
      {
        name: 'Sandboxes',
        label: count(sandboxes.length, 'other sandbox', 'other sandboxes'),
        about:
          'Processes that share namespaces: they see their own files, network or process list instead of those of the system. Containers are made of this, and so is the protection of many services. Those of other users are only visible with the rights of root.',
        buildings: sandboxes,
      },
      ...images,
    ],
  };
}
