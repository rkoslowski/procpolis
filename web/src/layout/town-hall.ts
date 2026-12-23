import type { ProcessStore } from '../store/processes';
import type { Received } from '../store/signals';
import { peopleByGroup, shortName, unitName } from '../store/groups';
import {
  complaintsMark,
  complaintsOf,
  CRASHES,
  crashOf,
  describeComplaints,
  describeCrash,
  JOURNAL,
  summarizeComplaints,
} from '../store/journal';
import { lockedFiles } from '../store/locks';
import { describeSessions, SESSIONS, sessionsOf } from '../store/sessions';
import { describeSudo, sudoNamesOfUser, sudoPower } from '../store/sudo';
import { groupName, USER_KINDS, userKind } from '../store/rights';
import { BUS_NAMES, describeUnitState, UNITS, unitMark, unitState } from '../store/units';
import { formatPeople, formatSize } from '../ui/format';
import { memoryShare } from './people';
import { registry, type Registered } from './registry';
import { building, clamp, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// The town hall: who belongs together, and who belongs to whom. Pure TypeScript, no DOM and no
// Three.js.

const GROUPS = 'control groups';

/** What the ending of a unit says about it. */
const KINDS: ReadonlyMap<string, string> = new Map([
  ['service', 'A service: programs that systemd starts and watches.'],
  [
    'scope',
    'Programs that something else started and systemd keeps together: an app, a login or a container.',
  ],
  ['slice', 'A slice: the computer is divided between the groups in it.'],
  ['timer', 'A timer: at set times, systemd starts another unit.'],
  [
    'socket',
    'A socket: systemd listens here, and starts a service when the first program connects.',
  ],
]);

const aboutUnit = (name: string): string =>
  KINDS.get(name.slice(name.lastIndexOf('.') + 1)) ??
  'A group that a program made for its own processes.';

/** The last part of a path, as systemd names the unit: with \x2d where unitName() has a '-'. */
const unitId = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** What systemd says about a unit: its description, then its state. */
function aboutState(desk: Desk, id: string): string[] {
  const state = unitState(desk.store, id);
  const description = desk.store.text(UNITS, id, 'description');
  return [
    ...(description === null ? [] : [`${description}.`]),
    ...(state === null ? [] : [describeUnitState(state)]),
  ];
}

/** Whether a group is one of the user's own. */
const isOwn = (path: string): boolean => path.startsWith('/user.slice');

/** The tree of control groups: what runs for the user, and everything else. */
function controlGroups(
  desk: Desk,
  processes: ProcessStore,
): { readonly own: Building[]; readonly system: Building[] } {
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
    const state = unitState(store, unitId(path));
    const frozen = store.text(GROUPS, path, 'frozen') === 'yes';
    const complaints = complaintsOf(store, unitId(path));
    const mark =
      (frozen ? 'info' : state === null ? null : unitMark(state)) ?? complaintsMark(complaints);
    return building({
      id: `${GROUPS}/${path}`,
      name,
      label: `${shortName(name)}${state?.active === 'failed' ? ' failed' : ''}`,
      height: 0.04 + 0.96 * memoryShare(memory),
      shade: mark ?? (people.length === 0 ? 'quiet' : Math.sqrt(clamp(load ?? 0))),
      summary: [
        ...(frozen ? ['frozen'] : []),
        formatPeople(people.length),
        ...(memory > 0 ? [formatSize(memory)] : []),
        ...(load === null ? [] : [`${(load * 100).toFixed(load < 0.1 ? 1 : 0)}% of a processor`]),
        ...(complaints === null ? [] : [summarizeComplaints(complaints)]),
      ].join(', '),
      about:
        path === '/'
          ? 'The group that all others are in.'
          : [
              aboutUnit(name),
              ...aboutState(desk, unitId(path)),
              ...(frozen
                ? [
                    'The kernel has frozen it: its processes stand still until it is thawed. systemd does that to the sessions of users while the computer sleeps, and on systemctl freeze.',
                  ]
                : []),
              ...describeComplaints(complaints),
            ].join(' '),
      facts: [
        ...desk.take(GROUPS, path),
        ...desk.take(UNITS, unitId(path)),
        ...(path === '/' ? [] : desk.take(JOURNAL, unitId(path))),
      ],
      people,
      ...(inside.length > 0 ? { inside } : {}),
    });
  };
  if (store.items(GROUPS).length === 0) {
    return { own: [], system: [] };
  }
  // The group that all others are in is only a line in the list.
  const { inside = [], ...all } = build('/');
  const own = inside.filter(({ id }) => isOwn(id.slice(GROUPS.length + 1)));
  return { own, system: [...inside.filter((group) => !own.includes(group)), all] };
}

/** Units that systemd told about but that have no control group now: failed, or done. */
function unitsWithout(desk: Desk): Building[] {
  const { store } = desk;
  const groups = new Set(store.items(GROUPS).map(unitId));
  return store
    .items(UNITS)
    .filter((id) => !groups.has(id) && !id.endsWith('.timer'))
    .map((id) => ({ id, state: unitState(store, id) }))
    .sort((a, b) => Number(b.state?.active === 'failed') - Number(a.state?.active === 'failed'))
    .flatMap(({ id, state }) => {
      // Sockets that the City gates showed have given their facts away there.
      const facts = desk.take(UNITS, id);
      if (facts.length === 0) {
        return [];
      }
      const name = unitName(id);
      const complaints = complaintsOf(store, id);
      return building({
        id: `${UNITS}/${id}`,
        name,
        label: `${shortName(name)}${state?.active === 'failed' ? ' failed' : ''}`,
        height: 0.1,
        shade:
          (state === null ? null : unitMark(state)) ??
          complaintsMark(complaints) ??
          (state?.sub === 'exited' ? 'quiet' : 'plain'),
        summary: [
          state === null ? '' : `${state.active} (${state.sub})`,
          summarizeComplaints(complaints),
        ]
          .filter((part) => part !== '')
          .join(', '),
        about: [aboutUnit(name), ...aboutState(desk, id), ...describeComplaints(complaints)].join(
          ' ',
        ),
        facts: [...facts, ...desk.take(JOURNAL, id)],
      });
    });
}

/** What wrote to the journal and has no building of its own: programs without a unit, units that stopped. */
function journal(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(JOURNAL).flatMap((item) => {
    const facts = desk.take(JOURNAL, item);
    if (facts.length === 0) {
      return [];
    }
    const complaints = complaintsOf(store, item);
    return [
      building({
        id: `${JOURNAL}/${item}`,
        name: item,
        height:
          0.1 + 0.5 * logarithmic((complaints?.errors ?? 0) + (complaints?.warnings ?? 0), 1000),
        shade: complaintsMark(complaints) ?? 'plain',
        summary: summarizeComplaints(complaints),
        about: describeComplaints(complaints).join(' '),
        facts,
      }),
    ];
  });
}

/** Programs that crashed since the computer started, one building each. */
function crashes(desk: Desk): Building[] {
  const { store } = desk;
  return store.items(CRASHES).map((program) => {
    const crash = crashOf(store, program);
    return building({
      id: `${CRASHES}/${program}`,
      name: program.slice(program.lastIndexOf('/') + 1) || program,
      height: 0.1 + 0.5 * logarithmic(crash?.times ?? 1, 100),
      shade: 'weak',
      summary:
        crash === null
          ? ''
          : `${crash.signal}, ${crash.times === 1 ? 'once' : `${String(crash.times)} times`}`,
      about: crash === null ? '' : describeCrash(crash),
      facts: desk.take(CRASHES, program),
    });
  });
}

/** Programs that the kernel ended because memory ran out, one building each. */
function outOfMemory(victims: readonly Received[]): Building[] {
  const times = new Map<string, number>();
  for (const { command } of victims) {
    times.set(command, (times.get(command) ?? 0) + 1);
  }
  return [...times].map(([command, count]) =>
    building({
      id: `out of memory/${command}`,
      name: command,
      height: 0.1 + 0.5 * logarithmic(count, 100),
      shade: 'weak',
      summary: `ended for lack of memory${count === 1 ? '' : `, ${String(count)} times`}`,
      about:
        'Memory ran out, in the whole computer or in the control group of this program. The kernel then picks a process that uses a lot of it and ends it, so that the others can go on.',
      facts: [],
    }),
  );
}

const CLOCK = 'system clock';

/** systemd's timers, the clock they go by, and cron and at where they exist. */
function timetable(desk: Desk): Building[] {
  const { store } = desk;
  const timers = store
    .items(UNITS)
    .filter((id) => id.endsWith('.timer'))
    .map((id) => {
      const state = unitState(store, id);
      const starts = store.text(UNITS, id, 'starts');
      return building({
        id: `${UNITS}/${id}`,
        name: unitName(id),
        height: 0.15,
        shade: (state === null ? null : unitMark(state)) ?? 'plain',
        summary: store.text(UNITS, id, 'when') ?? '',
        about: [
          starts === null ? aboutUnit(id) : `A timer: at set times, systemd starts ${starts}.`,
          ...aboutState(desk, id),
          ...(store.text(UNITS, id, 'catches up') === null
            ? []
            : ['A time missed while the computer was off is caught up after the next start.']),
        ].join(' '),
        facts: desk.take(UNITS, id),
      });
    });
  const synchronized = store.text('clock', CLOCK, 'synchronized');
  const clock =
    synchronized === null
      ? []
      : [
          building({
            id: `clock/${CLOCK}`,
            name: 'The clock',
            height: 0.3,
            shade: synchronized === 'yes' ? 'good' : 'weak',
            summary: synchronized === 'yes' ? 'synchronized' : 'not synchronized',
            about:
              synchronized === 'yes'
                ? 'The kernel keeps the time, and a time server (chrony or systemd-timesyncd) keeps it right. Timers, logs and certificates go by it.'
                : 'Nobody has told the kernel the right time for a while, so it may drift. Timers, logs and certificates go by it.',
            facts: desk.take('clock', CLOCK),
          }),
        ];
  const jobs = store.items('scheduled jobs').map((item) => {
    const count = store.number('scheduled jobs', item, 'jobs');
    return building({
      id: `scheduled jobs/${item}`,
      name: item,
      height: 0.15,
      summary:
        count === null
          ? (store.text('scheduled jobs', item, 'users with a crontab') ?? '')
          : `${String(count)} ${count === 1 ? 'job' : 'jobs'}`,
      about: item.includes('/at')
        ? 'Jobs that at runs once, at a time someone chose.'
        : 'cron runs these jobs again and again, at the times they name. What they run is not shown.',
      facts: desk.take('scheduled jobs', item),
    });
  });
  return [...clock, ...timers, ...jobs];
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

/** Whether an account belongs to somebody who can log in, and not to the system. */
function isPerson({ store }: Desk, name: string): boolean {
  const uid = store.number('users', name, 'id');
  const shell = store.text('users', name, 'shell') ?? '';
  return (
    uid !== null &&
    USER_KINDS[userKind(uid)] === 'People' &&
    !/(nologin|false)$/.test(shell) &&
    !shell.startsWith('none')
  );
}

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
    const logins = describeSessions(store, uid);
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
        (sudo === null || name === 'root' ? '' : ` ${describeSudo(sudo, 'It')}`) +
        (logins === '' ? '' : ` ${logins}`),
      facts: [
        ...desk.take('users', name),
        ...sessionsOf(store, uid).flatMap((id) => desk.take(SESSIONS, id)),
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

export function townHall(
  desk: Desk,
  processes: ProcessStore,
  programs: readonly Registered[] = [],
  victims: readonly Received[] = [],
): Quarter {
  // Locks are told on the file and the process (ADR 0028); taken here, so they don't end up unsorted.
  lockedFiles(desk.store).forEach((path) => desk.take('file locks', path));
  // Told on the process that owns them (ADR 0030).
  desk.store.items(BUS_NAMES).forEach((name) => desk.take(BUS_NAMES, name));
  desk.take('sudo', ''); // "readable only by root": then nothing is said about sudo
  const { own, system } = controlGroups(desk, processes);
  const times = timetable(desk);
  const stopped = unitsWithout(desk);
  // What failed stands with the others, even if nothing of it runs.
  const failed = stopped.filter(({ id }) => unitState(desk.store, unitId(id))?.active === 'failed');
  // After the units, which take what they wrote themselves.
  const complaints = journal(desk);
  const paths = desk.store.items(GROUPS);
  const count = (among: readonly string[]): string =>
    among.length === 1 ? '1 group' : `${String(among.length)} groups`;
  const [ownPaths, systemPaths] = [paths.filter(isOwn), paths.filter((path) => !isOwn(path))];
  const accounts = users(desk, processes);
  const persons = accounts.filter(({ id }) => isPerson(desk, id.slice('users/'.length)));
  const problems =
    failed.length === 0 ? '' : `, ${String(failed.length)} failed without a process left`;
  return {
    name: 'Town hall',
    about: 'Which processes belong together, and to whom.',
    summary: `${String(paths.length)} control groups`,
    sections: [
      {
        name: 'Your apps',
        about:
          'What runs for you. systemd keeps every process in a group, and groups lie in groups; the kernel counts what each of them uses, and can limit it. The ten that use the most memory stand here as high-rises, and those that failed: the height is the memory, and the busier it is, the more floors are lit. The list has all of them.',
        summary: count(ownPaths),
        buildings: own,
      },
      {
        name: 'System services',
        about:
          'What runs for the system itself: services that systemd starts and watches. Here too, only the ten that use the most memory stand as high-rises, and those that failed. The list has all of them.',
        summary: `${count(systemPaths)}${problems}`,
        buildings: [...system, ...failed],
      },
      {
        name: 'Timetable',
        about:
          'What runs at set times: systemd’s timers, with what each starts and when it runs next, and the clock they all go by. The one that runs next is in front on the World Clock and lit. The clock in the tower is green while the time is right. cron and at only if this system has them.',
        buildings: times,
      },
      {
        name: 'Crashes',
        about:
          'Programs that crashed since the computer started, and how. The kernel ended them for something they did, such as touching memory that wasn’t theirs. Also those that it ended because memory ran out, since you opened the city.',
        buildings: [...crashes(desk), ...outOfMemory(victims)],
      },
      {
        name: 'People',
        about:
          'A house for each real person: an account that can log in and is not one of the system. Lit: runs something now. An open door in red light: may become root without a password.',
        buildings: persons,
      },
      {
        name: 'Units without processes',
        about:
          'Units that systemd knows, but that have no processes now: those that did their work at the start and ended, and sockets that systemd holds for a service that isn’t needed yet, unless the City gates show them.',
        buildings: stopped.filter((unit) => !failed.includes(unit)),
      },
      {
        name: 'Journal',
        about:
          'What wrote warnings or errors to the system journal in the last hour and is not in the lists above: programs that run in no unit of their own, and units that stopped.',
        buildings: complaints,
      },
      registry(desk, programs),
      {
        name: 'Other accounts',
        about:
          'Everyone else in whose name a process can run: root, services and users that exist only in containers.',
        buildings: accounts.filter((account) => !persons.includes(account)),
      },
      {
        name: 'Groups of users',
        about: 'What the members of a group may do together.',
        buildings: userGroups(desk, processes),
      },
    ],
  };
}
