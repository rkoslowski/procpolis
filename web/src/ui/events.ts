import { displayName } from '../sanitize/name';
import type { FileAccess } from '../store/accesses';
import type { FsStore } from '../store/fs-store';
import type { ProcessStore } from '../store/processes';
import { SignalCause, type Received } from '../store/signals';
import { formatCount, formatDuration } from './format';
import { processName } from './process';

// Signals and the use of files in words (ADR 0032). Everything returned here is safe to display.

/** What a signal means, by signal(7). */
const SIGNALS: ReadonlyMap<number, string> = new Map([
  [1, 'SIGHUP: its terminal is gone, or read your settings again'],
  [2, 'SIGINT: stop, as with Ctrl+C'],
  [3, 'SIGQUIT: stop and leave a core dump'],
  [4, 'SIGILL: an instruction that the processor doesn’t know'],
  [5, 'SIGTRAP: for a debugger'],
  [6, 'SIGABRT: give up'],
  [7, 'SIGBUS: memory that can’t be read'],
  [8, 'SIGFPE: an impossible calculation'],
  [9, 'SIGKILL: end at once'],
  [10, 'SIGUSR1: means whatever the program wants'],
  [11, 'SIGSEGV: it used memory that isn’t its own'],
  [12, 'SIGUSR2: means whatever the program wants'],
  [13, 'SIGPIPE: nobody reads what it writes'],
  [14, 'SIGALRM: an alarm'],
  [15, 'SIGTERM: please end'],
  [18, 'SIGCONT: go on'],
  [19, 'SIGSTOP: stand still'],
  [20, 'SIGTSTP: stand still, as with Ctrl+Z'],
  [21, 'SIGTTIN: only the program in front may read the terminal'],
  [22, 'SIGTTOU: only the program in front may write to the terminal'],
  [24, 'SIGXCPU: it used more processor time than it may'],
  [28, 'SIGWINCH: its terminal has another size'],
  [31, 'SIGSYS: a system call that it may not use'],
]);

function describeSignal({ number, cause, senderCommand, senderPid, at }: Received, now: number) {
  const what = SIGNALS.get(number) ?? `signal ${String(number)}`;
  const from =
    cause === SignalCause.Process
      ? `from ${displayName(senderCommand, 40)} (${String(senderPid)})`
      : cause === SignalCause.Kernel
        ? 'from the kernel'
        : 'from the kernel, because memory ran out';
  return `${what}, ${from}, ${formatDuration(Math.max(0, Math.floor(now - at)))} ago`;
}

/** The last signals that a process got. */
export const inspectSignals = (signals: readonly Received[], now: number): [string, string][] =>
  signals.map((signal, i) => [i === 0 ? 'Last signals' : '', describeSignal(signal, now)]);

/** What to say about a program that the kernel ended because memory ran out. */
export function describeVictims(victims: readonly Received[], now: number): string {
  const last = victims[0];
  return last === undefined
    ? ''
    : `${victims.length === 1 ? 'Once' : `${formatCount(victims.length)} times`} since you opened the city, the last time ${formatDuration(Math.max(0, Math.floor(now - last.at)))} ago. When memory runs out, the kernel picks a process that uses a lot of it and ends it, so that the others can go on.`;
}

/** At most this many names in one line. */
const MAX_NAMES = 8;

function sentence(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const more = unique.length - MAX_NAMES;
  return unique.slice(0, MAX_NAMES).join(', ') + (more > 0 ? ` and ${formatCount(more)} more` : '');
}

/** Which files a process uses right now, or which processes a file. */
function inspectAccesses(
  accesses: readonly FileAccess[],
  labels: { read: string; written: string },
  nameOf: (access: FileAccess) => string,
): [string, string][] {
  return [false, true].flatMap((written): [string, string][] => {
    const names = accesses.filter((access) => access.written === written).map(nameOf);
    return names.length === 0 ? [] : [[written ? labels.written : labels.read, sentence(names)]];
  });
}

export const inspectFilesInUse = (
  accesses: readonly FileAccess[],
  store: FsStore,
): [string, string][] =>
  inspectAccesses(
    accesses,
    { read: 'Reads right now', written: 'Writes right now' },
    ({ file }) => {
      const row = store.indexOf(file);
      return row === undefined ? 'a file that is gone' : displayName(store.pathOf(row), 200);
    },
  );

export const inspectUsers = (
  accesses: readonly FileAccess[],
  processes: ProcessStore,
): [string, string][] =>
  inspectAccesses(accesses, { read: 'Read right now by', written: 'Written right now by' }, (a) => {
    const process = processes.byId.get(a.process);
    return process === undefined ? 'a process that is gone' : processName(process);
  });
