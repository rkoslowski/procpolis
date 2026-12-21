import { OpenKind } from '../protocol/generated/procpolis/proto/open-kind.js';
import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { displayName } from '../sanitize/name';
import { isLeftBehind, terminalName } from '../store/life';
import type { Activity, Process, ProcessStore } from '../store/processes';
import { formatCount, formatDuration, formatSize } from './format';

// What a process does and has open, in words. Everything returned here is safe to display.

const HIDDEN = 'hidden from the collector';

/** One, and many. In the order of OpenKind. */
const OPEN_KINDS: readonly (readonly [string, string])[] = [
  ['file', 'files'],
  ['device', 'devices'],
  ['socket', 'sockets'],
  ['pipe', 'pipes'],
  ['counter to wake others (eventfd)', 'counters to wake others (eventfd)'],
  ['list of things to wait for (epoll)', 'lists of things to wait for (epoll)'],
  ['timer', 'timers'],
  ['signal reader', 'signal readers'],
  ['handle of a process (pidfd)', 'handles of processes (pidfd)'],
  ['watch on files (inotify)', 'watches on files (inotify)'],
  ['work queue of the kernel (io_uring)', 'work queues of the kernel (io_uring)'],
  ['piece of memory (memfd)', 'pieces of memory (memfd)'],
  ['other', 'others'],
];

export function formatOpen(open: readonly number[]): string {
  if (open.length === 0) {
    return HIDDEN;
  }
  const other: number = OpenKind.Other;
  const parts = open.flatMap((count, kind) => {
    const [one, many] = OPEN_KINDS[kind] ?? ['other', 'others'];
    return count === 0
      ? []
      : [{ kind, text: `${formatCount(count)} ${count === 1 ? one : many}`, count }];
  });
  // The most first, and what nobody knows last.
  parts.sort((a, b) => Number(a.kind === other) - Number(b.kind === other) || b.count - a.count);
  return parts.length === 0 ? 'nothing' : parts.map(({ text }) => text).join(', ');
}

/** The names of threads, each once and with how many have it. */
export function formatThreads(names: string): string {
  const counts = new Map<string, number>();
  for (const name of names.split('\0').slice(0, -1)) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => displayName(name, 30) + (count > 1 ? ` ×${String(count)}` : ''))
    .join(', ');
}

function formatDisk({ id, read, written }: Activity, processes: ProcessStore): string {
  if (read === null || written === null) {
    return HIDDEN;
  }
  const pace = processes.pace(id);
  const total = `${formatSize(read)} read and ${formatSize(written)} written in total`;
  return pace === undefined
    ? total
    : `reads ${formatSize(pace.read)} and writes ${formatSize(pace.written)} per second (${total})`;
}

const perSecond = (count: number): string =>
  count.toLocaleString('en', { maximumFractionDigits: count < 10 ? 1 : 0 });

/** How much it uses the GPU: now, in all, and its memory there. */
function formatGpu({ id, gpuTime, gpuMemory }: Activity, processes: ProcessStore): string {
  const pace = processes.pace(id);
  return [
    pace === undefined ? '' : `${(pace.gpu * 100).toFixed(0)}% busy now, `,
    `${formatDuration(Math.round(gpuTime))} of work in all`,
    gpuMemory > 0 ? `, ${formatSize(gpuMemory)} of graphics memory` : '',
  ].join('');
}

/** What the memory of a process is made of. */
function formatMemory(activity: Activity): string {
  const { ownMemory, fileMemory, sharedMemory, stack, code, libraryCode } = activity;
  return [
    `${formatSize(ownMemory)} of its own, ${formatSize(fileMemory)} from files, ${formatSize(sharedMemory)} shared`,
    `its stack has ${formatSize(stack)}, its code ${formatSize(code)}, that of its libraries ${formatSize(libraryCode)}`,
  ].join('; ');
}

/** How often it touched memory that wasn't there yet. */
function formatFaults({ id, minorFaults, majorFaults }: Activity, processes: ProcessStore): string {
  const pace = processes.pace(id);
  return [
    pace === undefined ? '' : `${perSecond(pace.minorFaults + pace.majorFaults)} per second; `,
    `${formatCount(minorFaults)} that only needed an entry in its map of memory, ${formatCount(majorFaults)} that had to wait for a disk`,
  ].join('');
}

/** Whom the kernel ends first when memory runs out. */
function formatOom({ oomScore }: Activity, processes: ProcessStore): string {
  if (oomScore === 0) {
    return 'never ended';
  }
  const scores = [...processes.byId.keys()].flatMap((id) => processes.activity(id)?.oomScore ?? []);
  const before = scores.filter((score) => score > oomScore).length;
  return `${before === 1 ? '1 other' : `${formatCount(before)} others`} would be ended first (score ${String(oomScore)})`;
}

/** What a process does and has open, as label and text. */
export function inspectActivity(process: Process, processes: ProcessStore): [string, string][] {
  const { id, pid, flags, processors, session, terminal } = process;
  if (flags & ProcessFlags.KernelThread) {
    return [];
  }
  const result: [string, string][] = [];
  const activity = processes.activity(id);
  if (activity !== undefined) {
    const pace = processes.pace(id);
    const threads = formatThreads(activity.threadNames);
    result.push(
      ...(threads === '' ? [] : [['Names of threads', threads] satisfies [string, string]]),
      ['Open', formatOpen(activity.open)],
      ['Disks', formatDisk(activity, processes)],
      ...(activity.ownMemory + activity.fileMemory > 0
        ? [['Its memory', formatMemory(activity)] satisfies [string, string]]
        : []),
      ...(activity.minorFaults > 0
        ? [['Page faults', formatFaults(activity, processes)] satisfies [string, string]]
        : []),
      [
        'Processors',
        `last on ${String(activity.processor)}` +
          (processors === '' ? '' : `, may use ${displayName(processors, 100)}`),
      ],
    );
    if (pace !== undefined) {
      result.push([
        'Its first thread',
        `stopped to wait ${perSecond(pace.yielded)} times per second, was interrupted ${perSecond(pace.preempted)} times, and was ready but had to wait for a processor ${(pace.waited * 100).toFixed(1)}% of the time`,
      ]);
    }
    if (activity.gpuTime > 0 || activity.gpuMemory > 0) {
      result.push(['GPU', formatGpu(activity, processes)]);
    }
    result.push(['If memory runs out', formatOom(activity, processes)]);
  }
  const name = terminalName(terminal);
  if (name !== null) {
    result.push(['Terminal', name]);
  }
  if (session !== 0 && session !== pid) {
    result.push([
      'Session',
      isLeftBehind(process, processes)
        ? `begun by process ${String(session)}, which has ended. This one was left behind.`
        : `begun by process ${String(session)}`,
    ]);
  }
  return result;
}
