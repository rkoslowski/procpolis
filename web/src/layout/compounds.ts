import {
  containerOf,
  containers,
  CONTAINERS,
  homeOf,
  KIND_NAMES,
  reachOf,
  type Container,
} from '../store/containers';
import { findSandboxes, type Sandbox } from '../store/groups';
import type { ProcessStore } from '../store/processes';
import { formatMap, NAMESPACES } from '../store/rights';
import { formatPeople } from '../ui/format';
import { processName } from '../ui/process';
import { building, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// Compounds (track R2, ADR 0029): every container, toolbox and distrobox gets one, and the other
// sandboxes stand beside them. Red when it can reach the host. Pure TypeScript, no DOM and no
// Three.js.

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

function compound(desk: Desk, container: Container, people: readonly number[]): Building {
  const { escapes, shares } = reachOf(container, homeOf(desk.store, container.user));
  const kind = KIND_NAMES[container.kind] ?? container.kind;
  const unread = container.own === null;
  return building({
    id: `containers/${container.id}`,
    name: container.name || container.id.slice(0, 12),
    height: 0.04 + 0.96 * logarithmic(people.length, 100),
    shade: escapes.length > 0 ? 'weak' : unread ? 'info' : 'good',
    summary: `${kind}${container.image === '' ? '' : ` from ${container.image}`}, ${formatPeople(people.length)}`,
    about:
      (ABOUT[container.kind] ?? '') +
      (escapes.length > 0 ? ` What leads out of it:${sentence(escapes)}` : '') +
      (shares.length > 0 ? ` What it shares with the host:${sentence(shares)}` : '') +
      (unread ? ' Its settings could not be read: they belong to another user.' : ''),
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
    const id = containerOf(process.cgroup);
    if (id !== null) {
      members.set(id, [...(members.get(id) ?? []), process.id]);
    }
  }
  const boxes = containers(desk.store).map((container) =>
    compound(desk, container, members.get(container.id) ?? []),
  );
  const sandboxes = findSandboxes(processes, ({ cgroup }) => containerOf(cgroup) !== null).flatMap(
    sandbox,
  );
  return {
    name: 'Compounds',
    about:
      'Programs that live apart from the system, more or less: containers and other sandboxes.',
    summary: `${String(boxes.length)} containers, ${String(sandboxes.length)} other sandboxes`,
    sections: [
      {
        name: 'Containers',
        about:
          'Podman containers, toolboxes and distroboxes that run now. Red: it can reach the host, so what runs in it is not kept apart. Found through conmon, the small program that watches each container, and the files Podman wrote for it.',
        buildings: boxes,
        weight: 40,
      },
      {
        name: 'Sandboxes',
        about:
          'Processes that share namespaces: they see their own files, network or process list instead of those of the system. Containers are made of this, and so is the protection of many services. Those of other users are only visible with the rights of root.',
        buildings: sandboxes,
        weight: 60,
      },
    ],
  };
}
