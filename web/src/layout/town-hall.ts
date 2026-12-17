import type { ProcessStore } from '../store/processes';
import { findSandboxes, peopleByGroup, unitName, type Sandbox } from '../store/groups';
import { findSharedMemory, terminalName } from '../store/life';
import { holdersOf, lockedFiles } from '../store/locks';
import { formatMap, groupName, NAMESPACES, USER_KINDS, userKind } from '../store/rights';
import { formatPeople, formatSize } from '../ui/format';
import { processName } from '../ui/process';
import { memoryShare } from './people';
import { registry, type Registered } from './registry';
import { building, clamp, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// The town hall: who belongs together, and who belongs to whom. Pure TypeScript, no DOM and no
// Three.js.

const GROUPS = 'control groups';

/** What the ending of a unit says about it. */
const UNITS: ReadonlyMap<string, string> = new Map([
  ['service', 'A service: programs that systemd starts and watches.'],
  [
    'scope',
    'Programs that something else started and systemd keeps together: an app, a login or a container.',
  ],
  ['slice', 'A slice: the computer is divided between the groups in it.'],
]);

const aboutUnit = (name: string): string =>
  UNITS.get(name.slice(name.lastIndexOf('.') + 1)) ??
  'A group that a program made for its own processes.';

/** The tree of control groups. Groups without others inside become buildings, the rest plates. */
function controlGroups(desk: Desk, processes: ProcessStore): Building[] {
  const { store } = desk;
  const members = peopleByGroup(processes);
  const children = new Map<string, string[]>();
  for (const path of store.items(GROUPS)) {
    const parent = path.slice(0, Math.max(1, path.lastIndexOf('/')));
    if (path !== '/') {
      children.set(parent, [...(children.get(parent) ?? []), path]);
    }
  }
  const build = (path: string): Building => {
    const inside = (children.get(path) ?? []).map(build);
    const people = [...(members.get(path) ?? []), ...inside.flatMap((group) => group.people ?? [])];
    const memory = desk.number(GROUPS, path, 'memory');
    const load = store.rate(GROUPS, path, 'processor time');
    const name = path === '/' ? 'The whole system' : unitName(path);
    return building({
      id: `${GROUPS}/${path}`,
      name,
      height: 0.04 + 0.96 * memoryShare(memory),
      shade: people.length === 0 ? 'quiet' : Math.sqrt(clamp(load ?? 0)),
      summary: [
        formatPeople(people.length),
        ...(memory > 0 ? [formatSize(memory)] : []),
        ...(load === null ? [] : [`${(load * 100).toFixed(load < 0.1 ? 1 : 0)}% of a processor`]),
      ].join(', '),
      about: path === '/' ? 'The group that all others are in.' : aboutUnit(name),
      facts: desk.take(GROUPS, path),
      people,
      ...(inside.length > 0 ? { inside } : {}),
    });
  };
  return store.items(GROUPS).length > 0 ? [build('/')] : [];
}

const ABOUT_USERS: Readonly<Record<(typeof USER_KINDS)[number], string>> = {
  Root: 'The administrator. Files and settings are open to it unless something else forbids it.',
  People: 'A person who can log in.',
  Services:
    'Exists so that a service doesn’t have to run as root. Who breaks into the service gets only what this user may do.',
  'Made up for one service':
    'systemd invented this user when the service started, and forgets it when it ends.',
  'Only inside containers':
    'Stands for a user inside of a container. Outside, it owns nothing but the files of that container.',
};

function users(desk: Desk, processes: ProcessStore): Building[] {
  const { store } = desk;
  const members = new Map<number, number[]>();
  for (const { id, rights } of processes.byId.values()) {
    if (rights !== null) {
      members.set(rights.uids[1], [...(members.get(rights.uids[1]) ?? []), id]);
    }
  }
  const names = store.items('users').map((name) => ({
    name,
    uid: desk.number('users', name, 'id'),
  }));
  const known = new Set(names.map(({ uid }) => uid));
  const nameless = [...members.keys()]
    .filter((uid) => !known.has(uid))
    .sort((a, b) => a - b)
    .map((uid) => ({ name: `user ${String(uid)}`, uid }));
  return [...names, ...nameless].map(({ name, uid }) => {
    const people = members.get(uid) ?? [];
    const gid = store.number('users', name, 'group');
    const group = gid === null ? null : groupName(store, gid);
    return building({
      id: `users/${name}`,
      name,
      height: 0.04 + 0.96 * logarithmic(people.length, 1000),
      shade: people.length === 0 ? 'quiet' : 'info',
      summary: people.length === 0 ? 'runs nothing' : `runs ${formatPeople(people.length)}`,
      about:
        ABOUT_USERS[USER_KINDS[userKind(uid)] ?? 'Services'] +
        (group === null ? '' : ` Its own group is ${group}.`),
      facts: desk.take('users', name),
      people,
    });
  });
}

/** Groups that give their members power. */
const POWERFUL: ReadonlyMap<string, string> = new Map([
  ['wheel', 'Its members may become root with sudo.'],
  ['sudo', 'Its members may become root with sudo.'],
  ['docker', 'Its members may give orders to Docker, which is as good as being root.'],
  ['disk', 'Its members may read and write whole disks, past the permissions of all files.'],
  ['shadow', 'Its members may read the hashes of all passwords.'],
  ['input', 'Its members may read every key that is pressed.'],
  ['libvirt', 'Its members may start virtual machines, with any file of the system as a disk.'],
  ['kvm', 'Its members may run virtual machines at full speed.'],
  ['systemd-journal', 'Its members may read the log of the whole system.'],
  ['video', 'Its members may use cameras and the screen.'],
  ['render', 'Its members may compute on the graphics card.'],
  ['audio', 'Its members may use microphones and speakers.'],
  ['dialout', 'Its members may use serial ports.'],
]);

function userGroups(desk: Desk, processes: ProcessStore): Building[] {
  const { store } = desk;
  const members = new Map<number, number[]>();
  for (const { id, rights } of processes.byId.values()) {
    for (const gid of new Set(rights === null ? [] : [rights.gids[1], ...rights.groups])) {
      const people = members.get(gid) ?? [];
      people.push(id);
      members.set(gid, people);
    }
  }
  return store.items('groups').map((name) => {
    const people = members.get(desk.number('groups', name, 'id')) ?? [];
    const listed = (store.text('groups', name, 'members') ?? '').split(',').filter((m) => m !== '');
    return building({
      id: `groups/${name}`,
      name,
      height: 0.04 + 0.96 * logarithmic(people.length, 1000),
      shade: people.length + listed.length === 0 ? 'quiet' : 'info',
      summary:
        listed.length === 0
          ? formatPeople(people.length)
          : `${listed.join(', ')}: ${formatPeople(people.length)}`,
      about:
        POWERFUL.get(name) ?? 'Files and devices can be opened to all members of a group at once.',
      facts: desk.take('groups', name),
      people,
    });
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

function terminals(processes: ProcessStore): Building[] {
  const members = new Map<number, number[]>();
  for (const { id, terminal } of processes.byId.values()) {
    if (terminal !== 0) {
      members.set(terminal, [...(members.get(terminal) ?? []), id]);
    }
  }
  return [...members]
    .sort(([a], [b]) => a - b)
    .map(([terminal, people]) =>
      building({
        id: `terminals/${String(terminal)}`,
        name: terminalName(terminal) ?? '',
        height: 0.1 + 0.9 * logarithmic(people.length, 100),
        shade: 'info',
        summary: formatPeople(people.length),
        about:
          'Programs that read what is typed here. Ctrl+C ends them, and closing the window ends the whole session.',
        facts: [],
        people,
      }),
    );
}

const sharedMemory = (processes: ProcessStore): Building[] =>
  findSharedMemory(processes).map(({ id, name, size, people }) =>
    building({
      id,
      name: name === '' ? 'memory' : name,
      height: 0.04 + 0.96 * memoryShare(size),
      shade: 'info',
      summary: `${formatSize(size)}, ${formatPeople(people.length)}`,
      about:
        'Memory without a file (memfd). One process made it and handed it to others, so that they can pass on pictures or sound without copying them.',
      facts: [],
      people,
    }),
  );

const ABOUT_LOCKS: ReadonlyMap<string, string> = new Map([
  ['POSIX', 'A process locked a part of this file, as databases do (fcntl).'],
  ['FLOCK', 'A process locked this whole file (flock).'],
  [
    'OFDLCK',
    'A part of this file is locked. The lock belongs to the open file, so the kernel doesn’t say who holds it.',
  ],
  ['LEASE', 'A process wants to know before anybody else opens this file (lease).'],
]);

const fileLocks = (desk: Desk, processes: ProcessStore): Building[] =>
  lockedFiles(desk.store).map((path) => {
    const people = [...new Set(holdersOf(path, desk.store, processes))];
    const isContested = desk.store.text('file locks', path, 'waiting') !== null;
    const isExclusive = desk.store.text('file locks', path, 'locked for writing by') !== null;
    const about = ABOUT_LOCKS.get(desk.store.text('file locks', path, 'kind') ?? '') ?? '';
    return building({
      id: `file locks/${path}`,
      name: path.slice(path.lastIndexOf('/') + 1),
      height: isContested ? 1 : isExclusive ? 0.5 : 0.25,
      shade: isContested ? 1 : 'info',
      summary: isContested
        ? 'somebody has to wait for it'
        : isExclusive
          ? 'locked for writing'
          : 'locked for reading',
      about: `${about} It is ${path}.`,
      facts: desk.take('file locks', path),
      people,
    });
  });

export function townHall(
  desk: Desk,
  processes: ProcessStore,
  programs: readonly Registered[] = [],
): Quarter {
  const groups = controlGroups(desk, processes);
  const boxes = findSandboxes(processes).flatMap(sandbox);
  const count = desk.store.items(GROUPS).length;
  return {
    name: 'Town hall',
    about: 'Which processes belong together, and to whom.',
    summary: `${String(count)} control groups, ${String(boxes.length)} sandboxes`,
    sections: [
      {
        name: 'Control groups',
        about:
          'systemd keeps every process in a group. The kernel counts what each group uses, and can limit it. Groups lie in groups, like the plates here. A building is a group without others in it: its height is the memory, its color the load.',
        summary: `${String(count)} groups`,
        buildings: groups,
        weight: 170,
      },
      registry(desk, programs),
      {
        name: 'Sandboxes',
        about:
          'Processes that share namespaces: they see their own files, network or process list instead of those of the system. Containers are made of this, and so is the protection of many services. Those of other users are only visible with the rights of root.',
        buildings: boxes,
        weight: 60,
      },
      {
        name: 'Users',
        about: 'Everyone in whose name a process can run. Higher: runs more.',
        buildings: users(desk, processes),
        weight: 50,
      },
      {
        name: 'Groups of users',
        about: 'What the members of a group may do together. Higher: more processes have it.',
        buildings: userGroups(desk, processes),
        weight: 50,
      },
      {
        name: 'Terminals',
        about: 'Where people type commands, and the programs that they started there.',
        buildings: terminals(processes),
        weight: 12,
      },
      {
        name: 'Shared memory',
        about: 'Pieces of memory that several processes use together. Higher: larger.',
        buildings: sharedMemory(processes),
        weight: 40,
      },
      {
        name: 'File locks',
        about:
          'Files that a process has reserved, so that others don’t change them at the same time. Red and high: somebody has to wait.',
        buildings: fileLocks(desk, processes),
        weight: 50,
      },
    ],
  };
}
