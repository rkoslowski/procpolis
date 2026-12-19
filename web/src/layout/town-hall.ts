import type { ProcessStore } from '../store/processes';
import { findSandboxes, peopleByGroup, unitName, type Sandbox } from '../store/groups';
import { lockedFiles } from '../store/locks';
import { describeSudo, sudoNamesOfUser, sudoPower } from '../store/sudo';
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
    const sudo = sudoPower(store, sudoNamesOfUser(store, name, uid, gid));
    const runs = people.length === 0 ? 'runs nothing' : `runs ${formatPeople(people.length)}`;
    return building({
      id: `users/${name}`,
      name,
      height: 0.04 + 0.96 * logarithmic(people.length, 1000),
      // Root without a password: whoever gets this user's session gets the machine.
      shade: sudo?.noPassword === true ? 'weak' : people.length === 0 ? 'quiet' : 'info',
      summary:
        sudo?.everything === true
          ? `${runs}, may become root${sudo.noPassword ? ' without a password' : ''}`
          : runs,
      about:
        ABOUT_USERS[USER_KINDS[userKind(uid)] ?? 'Services'] +
        (group === null ? '' : ` Its own group is ${group}.`) +
        (sudo === null || name === 'root' ? '' : ` ${describeSudo(sudo, 'It')}`),
      facts: [
        ...desk.take('users', name),
        ...desk.take('sudo', name),
        ...desk.take('sudo', `#${String(uid)}`),
      ],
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
    const gid = desk.number('groups', name, 'id');
    const sudo = sudoPower(store, [`%${name}`, `%#${String(gid)}`]);
    // Once the rules are known, they say what wheel and sudo may; a group without one may not.
    const rulesKnown = store.items('sudo').some((item) => item !== '');
    const powerful = POWERFUL.get(name);
    return building({
      id: `groups/${name}`,
      name,
      height: 0.04 + 0.96 * logarithmic(people.length, 1000),
      summary:
        listed.length === 0
          ? formatPeople(people.length)
          : `${listed.join(', ')}: ${formatPeople(people.length)}`,
      shade:
        sudo?.noPassword === true ? 'weak' : people.length + listed.length === 0 ? 'quiet' : 'info',
      about:
        sudo !== null
          ? describeSudo(sudo, 'Each member')
          : powerful !== undefined && !(rulesKnown && powerful.includes('sudo'))
            ? powerful
            : 'Files and devices can be opened to all members of a group at once.',
      facts: [
        ...desk.take('groups', name),
        ...desk.take('sudo', `%${name}`),
        ...desk.take('sudo', `%#${String(gid)}`),
      ],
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

export function townHall(
  desk: Desk,
  processes: ProcessStore,
  programs: readonly Registered[] = [],
): Quarter {
  // Locks are told on the file and the process (ADR 0028); taken here, so they don't end up unsorted.
  lockedFiles(desk.store).forEach((path) => desk.take('file locks', path));
  // Shown on the processes that read them, until the workshop has the devices (R4).
  desk.store.items('input devices').forEach((device) => desk.take('input devices', device));
  desk.take('sudo', ''); // "readable only by root": then nothing is said about sudo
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
    ],
  };
}
