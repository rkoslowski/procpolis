import { describeMachines } from '../store/machines';
import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { displayName } from '../sanitize/name';
import type { FactStore } from '../store/facts';
import type { FsStore } from '../store/fs-store';
import { sandboxId, systemNamespaces, unitName } from '../store/groups';
import { findSharedMemory } from '../store/life';
import { holdersOf, lockedFiles } from '../store/locks';
import type { Process, ProcessStore } from '../store/processes';
import { bpfKind, inputsOf, watchedBy } from '../store/held';
import {
  displaysOf,
  netlinkTopics,
  pipePartners,
  trafficOf,
  type SocketStore,
} from '../store/sockets';
import { busNamesOf } from '../store/units';
import { personSpot } from '../layout/people';
import { inspectActivity } from './activity';
import type { ListItem } from './entity-list';
import { formatCount, formatDuration, formatSize } from './format';
import { inspectRights } from './rights';

// Processes in words. Everything returned here is safe to display.

const MAX_COMMAND = 1000;
/** A desktop program can load hundreds. */
const MAX_LIBRARIES = 100;
/** A browser has a hundred pieces of shared memory, and as many locks and pipes. */
const MAX_SHARED = 8;
/** The kernel cuts off the names of programs here, but not those of its own threads. */
const KERNEL_NAME_LENGTH = 15;

const STATES: ReadonlyMap<string, string> = new Map([
  ['R', 'running, or waiting for a processor'],
  ['S', 'waiting for something to happen'],
  ['D', 'waiting for a device, and can’t be interrupted'],
  ['T', 'stopped'],
  ['t', 'stopped by a debugger'],
  ['I', 'idle'],
  ['Z', 'zombie: it has ended, but its parent hasn’t asked how'],
  ['X', 'ending'],
  ['P', 'parked'],
]);

const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The name of a process. One that the kernel cut off is completed from its program. */
export function processName({ name, exe }: Process): string {
  const program = lastPart(exe);
  const isCut = name.length === KERNEL_NAME_LENGTH && program.startsWith(name);
  return displayName(isCut ? program : name, 60);
}

/** The arguments as one would type them. */
function formatCommand(command: string): string {
  const words = command.replace(/\0+$/, '').split('\0');
  // Some programs write a text of their own here, which is then one long word.
  const quoted =
    words.length === 1
      ? words
      : words.map((word) => (/^[\w@%+=:,./~-]+$/.test(word) ? word : `'${word}'`));
  return displayName(quoted.join(' '), MAX_COMMAND);
}

export function formatLoad(load: number | null): string {
  if (load === null) {
    return 'load not known yet';
  }
  const percent = load * 100;
  const digits = { maximumFractionDigits: percent < 10 ? 1 : 0 };
  return `${percent.toLocaleString('en', digits)}% of a processor`;
}

/** Its load and its memory, or that it has none. */
export function summarize(process: Process, processes: ProcessStore): string {
  const memory = processes.usage(process.id)?.memory ?? 0;
  const load = formatLoad(processes.load(process.id));
  return process.flags & ProcessFlags.KernelThread
    ? `${load}, kernel thread`
    : `${load}, ${formatSize(memory)}`;
}

const listItem = (process: Process, processes: ProcessStore, role = ''): ListItem<string> => ({
  id: personSpot(process.id),
  name: role + processName(process),
  detail: summarize(process, processes),
});

/** The busiest of some processes, then the largest. */
export function busiest(
  ids: Iterable<number>,
  processes: ProcessStore,
  limit: number,
): ListItem<string>[] {
  return [...ids]
    .flatMap((id) => processes.byId.get(id) ?? [])
    .map((process) => ({
      process,
      load: processes.load(process.id) ?? 0,
      memory: processes.usage(process.id)?.memory ?? 0,
    }))
    .sort((a, b) => b.load - a.load || b.memory - a.memory || a.process.id - b.process.id)
    .slice(0, limit)
    .map(({ process }) => listItem(process, processes));
}

/** The processes that have loaded a file as a library, the busiest first. */
export const libraryUsers = (
  file: number,
  processes: ProcessStore,
  limit: number,
): ListItem<string>[] =>
  busiest(processes.usersOf(file), processes, limit).map((item) => ({
    ...item,
    name: `Used by: ${item.name}`,
  }));

/** Where to go from a process: the building of its program, its parent and its children. */
export function relatives(
  process: Process,
  processes: ProcessStore,
  files: FsStore,
  facts: FactStore,
): ListItem<number | string>[] {
  const result: ListItem<number | string>[] = [];
  const home = files.indexOf(process.program);
  if (home !== undefined) {
    result.push({
      id: process.program,
      name: `Program: ${displayName(files.names[home] ?? '', 60)}`,
      detail: displayName(files.pathOf(home), 200),
    });
  }
  const parent = processes.byId.get(process.parent);
  if (parent !== undefined) {
    result.push(listItem(parent, processes, 'Started by: '));
  }
  if (facts.facts('control groups', process.cgroup).length > 0) {
    result.push({
      id: `control groups/${process.cgroup}`,
      name: `Control group: ${displayName(unitName(process.cgroup), 60)}`,
      detail: displayName(process.cgroup, 200),
    });
  }
  const sandbox = sandboxId(process, systemNamespaces(processes));
  if (sandbox !== null) {
    result.push({ id: sandbox, name: 'Its sandbox', detail: 'in the town hall' });
  }
  const tracer = processes.byId.get(process.tracer);
  if (tracer !== undefined) {
    result.push(listItem(tracer, processes, 'Watched by: '));
  }
  for (const child of processes.childrenOf(process.id)) {
    result.push(listItem(child, processes, 'Child: '));
  }
  // Who it shares memory and pipes with, the largest and busiest first (ADR 0028: no places of their own).
  const sharing = new Map<number, string>();
  for (const { name, size, people } of findSharedMemory(processes).sort(
    (a, b) => b.size - a.size,
  )) {
    for (const other of people.includes(process.id) ? people : []) {
      if (other !== process.id && !sharing.has(other)) {
        sharing.set(
          other,
          `${formatSize(size)} of memory${name === '' ? '' : ` (${displayName(name, 40)})`}`,
        );
      }
    }
  }
  for (const [other, what] of [...sharing].slice(0, MAX_SHARED)) {
    const partner = processes.byId.get(other);
    if (partner !== undefined) {
      result.push({ ...listItem(partner, processes, 'Shares memory with: '), detail: what });
    }
  }
  const pipes = [...pipePartners(process.id, processes)].sort((a, b) => b[1] - a[1]);
  for (const [other, count] of pipes.slice(0, MAX_SHARED)) {
    const partner = processes.byId.get(other);
    if (partner !== undefined) {
      result.push({
        ...listItem(partner, processes, 'Pipe to: '),
        detail: count === 1 ? '1 pipe' : `${formatCount(count)} pipes`,
      });
    }
  }
  for (const id of process.libraries.slice(0, MAX_LIBRARIES)) {
    const row = files.indexOf(id);
    if (row !== undefined) {
      result.push({
        id,
        name: `Library: ${displayName(files.names[row] ?? '', 60)}`,
        detail: displayName(files.pathOf(row), 200),
      });
    }
  }
  const locks = lockedFiles(facts).filter((path) =>
    holdersOf(path, facts, processes).includes(process.id),
  );
  for (const path of locks.slice(0, MAX_SHARED)) {
    const file = files.find(path);
    if (file !== undefined) {
      result.push({
        id: file,
        name: `Lock: ${displayName(lastPart(path), 60)}`,
        detail: displayName(path, 200),
      });
    }
  }
  return result;
}

/** What is special about a process, in plain words. */
function remark({ flags, program, exe }: Process): string | null {
  if (flags & ProcessFlags.KernelThread) {
    return 'A thread of the kernel itself. It has no program and no memory of its own.';
  }
  if (flags & ProcessFlags.Hidden) {
    return 'It belongs to another user, so the kernel hides its program and its folders from the collector.';
  }
  return program === 0 && exe !== ''
    ? 'Its program has no building here. It is in a container, or in a folder that the city doesn’t show.'
    : null;
}

/** Netlink protocols in plain words, by what the sensor calls them. */
const TOPICS: ReadonlyMap<string, string> = new Map([
  ['route', 'network interfaces, addresses and routes'],
  ['audit', 'security events (audit)'],
  ['uevent', 'devices that come and go'],
  ['generic', 'other parts of the kernel, such as Wi-Fi'],
  ['netfilter', 'the firewall'],
  ['sock_diag', 'the sockets of the system'],
  ['selinux', 'changes of SELinux'],
  ['connector', 'processes that start and end'],
  ['ipsec', 'encrypted networks (IPsec)'],
]);

/** By sched(7). Null for the normal case, which needs no line. */
const POLICIES: readonly string[] = [
  'normal',
  'real-time (FIFO): it runs before all normal ones, until it stops by itself',
  'real-time (round robin): it runs before all normal ones, and takes turns with its equals',
  'batch: for long work, so it is woken up less eagerly',
  '',
  'idle: it only runs when nobody else wants to',
  'deadline: it is promised its share of time within each period',
  'left to an eBPF program (sched_ext)',
];

/** How the scheduler treats a process. Null if nothing about it is special. */
export function describeSchedule({ policy, nice, realtimePriority }: Process): string | null {
  const parts = [
    policy === 0 ? '' : (POLICIES[policy] ?? `policy ${String(policy)}`),
    realtimePriority === 0 ? '' : `priority ${String(realtimePriority)} of 99`,
    nice === 0
      ? ''
      : nice > 0
        ? `it lets others go first (nice ${String(nice)} of 19)`
        : `it goes before others (nice ${String(nice)}, the least is -20)`,
  ].filter((part) => part !== '');
  return parts.length === 0 ? null : parts.join('; ');
}

/** Everything known about a process, as label and text. */
export function inspectProcess(
  process: Process,
  processes: ProcessStore,
  facts: FactStore,
  sockets: SocketStore,
  now = 0,
): [string, string][] {
  const { id, pid, command, exe, cwd, root, started } = process;
  const usage = processes.usage(id);
  const result: [string, string][] = [['Process ID', String(pid)]];
  const texts: [string, string][] = [
    ['Program', displayName(exe, 400)],
    ['Command', formatCommand(command)],
    ['Folder', displayName(cwd, 400)],
    // Only worth a line if it is locked into a part of the files.
    ['Root folder', root === '/' ? '' : displayName(root, 400)],
  ];
  result.push(...texts.filter(([, text]) => text !== ''));
  if (usage !== undefined) {
    const { user, system, memory, threads, state } = usage;
    result.push(
      ['State', STATES.get(state) ?? displayName(state)],
      ['Load', formatLoad(processes.load(id))],
      [
        'Processor time',
        `${formatDuration(user + system)} (${formatDuration(user)} in the program, ${formatDuration(system)} in the kernel)`,
      ],
    );
    if (!(process.flags & ProcessFlags.KernelThread)) {
      result.push(['Memory', formatSize(memory)], ['Threads', formatCount(threads)]);
    }
  }
  const schedule = describeSchedule(process);
  if (schedule !== null) {
    result.push(['Scheduling', schedule]);
  }
  result.push(...inspectActivity(process, processes));
  if (process.libraries.length > 0) {
    result.push(['Shared libraries', `${formatCount(process.libraries.length)} in the city`]);
  }
  if (process.writableCode > 0) {
    result.push([
      'Memory it can write and run',
      process.writableCode === 1 ? '1 region' : `${formatCount(process.writableCode)} regions`,
    ]);
  }
  const displays = displaysOf(id, sockets, processes);
  if (displays.length > 0) {
    result.push(['Windows', `on the display, through ${displays.join(' and ')}`]);
  }
  const activity = processes.activity(id);
  const traffic = trafficOf(activity, sockets, now);
  if (traffic !== null) {
    result.push([
      'Network (TCP)',
      `sends ${formatSize(traffic.sent)} and receives ${formatSize(traffic.received)} per second (${formatSize(traffic.sentInAll)} and ${formatSize(traffic.receivedInAll)} over the connections it has now)`,
    ]);
  }
  const topics = netlinkTopics(activity, sockets).map((topic) => TOPICS.get(topic) ?? topic);
  if (topics.length > 0) {
    result.push([
      'Talks to the kernel about',
      `${topics.map((topic) => displayName(topic, 80)).join(', ')} (netlink)`,
    ]);
  }
  const inputs = inputsOf(activity, facts).map(
    ({ name, kind }) => displayName(name, 80) + (kind === '' ? '' : ` (${kind})`),
  );
  if (inputs.length > 0) {
    result.push(['Reads input from', inputs.join(', ')]);
  }
  const watching = watchedBy(activity, facts).map((name) => displayName(name, 80));
  if (watching.length > 0) {
    result.push(['Camera and microphone', `it has ${watching.join(', ')} open`]);
  }
  const programs = activity?.bpfPrograms ?? [];
  if (programs.length > 0 || (activity?.bpfMaps ?? 0) > 0) {
    const kinds = [...new Set(programs.map(({ kind }) => bpfKind(kind)))];
    const maps = activity?.bpfMaps ?? 0;
    result.push([
      'eBPF',
      [
        programs.length === 0
          ? ''
          : `${programs.length === 1 ? '1 program' : `${formatCount(programs.length)} programs`}: ${kinds.join('; ')}`,
        maps === 0 ? '' : maps === 1 ? '1 map' : `${formatCount(maps)} maps`,
      ]
        .filter((part) => part !== '')
        .join('. '),
    ]);
  }
  const names = busNamesOf(facts, pid);
  if (names.length > 0) {
    // Other programs find it by these names, and the bus lets only it own them.
    result.push([
      'Names on the system bus',
      names.map((name) => displayName(name, 200)).join(', '),
    ]);
  }
  if ((activity?.virtualMachines ?? 0) > 0) {
    result.push([
      'Runs',
      describeMachines({
        machines: activity?.virtualMachines ?? 0,
        processors: activity?.virtualProcessors ?? 0,
      }),
    ]);
  }
  const uptime = facts.number('load', '', 'uptime');
  if (uptime !== null) {
    result.push(['Running for', formatDuration(Math.max(0, Math.floor(uptime - started)))]);
  }
  const note = remark(process);
  if (note !== null) {
    result.push(['Note', note]);
  }
  result.push(...inspectRights(process, processes, facts, displays));
  return result;
}
