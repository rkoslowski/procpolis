import type { ProcessStore } from '../store/processes';
import {
  exitCodeOf,
  signalOf,
  type ProcessExit,
  type Program,
  type ProgramStore,
} from '../store/programs';
import type { ListItem } from './entity-list';
import { formatCount, formatDuration } from './format';
import { personSpot } from '../layout/people';
import { processName, summarize } from './process';

// How programs start and end, in words. Everything returned here is safe to display.

/** Those that end programs in practice (signal(7)). */
const SIGNALS: ReadonlyMap<number, string> = new Map([
  [1, 'its terminal was closed (SIGHUP)'],
  [2, 'Ctrl+C (SIGINT)'],
  [3, 'Ctrl+\\ (SIGQUIT)'],
  [4, 'an instruction that the processor doesn’t know (SIGILL)'],
  [5, 'a trap (SIGTRAP)'],
  [6, 'it gave up by itself (SIGABRT)'],
  [7, 'memory that can’t be read (SIGBUS)'],
  [8, 'an impossible calculation (SIGFPE)'],
  [9, 'it was killed (SIGKILL)'],
  [11, 'a crash: it used memory that isn’t its own (SIGSEGV)'],
  [13, 'nobody read what it wrote (SIGPIPE)'],
  [14, 'an alarm (SIGALRM)'],
  [15, 'it was asked to end (SIGTERM)'],
  [31, 'a system call that it may not use (SIGSYS)'],
]);

/** Such as "after 0.3 s, with code 1". */
export function formatExit({ status, lasted }: ProcessExit): string {
  const signal = signalOf(status);
  const time =
    lasted < 1 ? `${(lasted * 1000).toFixed(lasted < 0.01 ? 1 : 0)} ms` : formatDuration(lasted);
  if (signal !== 0) {
    return `after ${time}, by a signal: ${SIGNALS.get(signal) ?? `number ${String(signal)}`}`;
  }
  const code = exitCodeOf(status);
  return `after ${time}, ${code === 0 ? 'all went well' : `with error code ${String(code)}`}`;
}

/** What has been seen of a program since the page was opened. */
export function inspectProgram(program: Program): [string, string][] {
  const { starts, ends, failures, lastExit } = program;
  return [
    ['Started', `${formatCount(starts)} × since you opened the city`],
    [
      'Ended',
      `${formatCount(ends)} ×${failures === 0 ? '' : `, ${formatCount(failures)} of them with an error`}`,
    ],
    ...(lastExit === null ? [] : [['Last end', formatExit(lastExit)] as [string, string]]),
  ];
}

/** The process that started it last, if it is still there. */
export function startedBy({ lastParent }: Program, processes: ProcessStore): ListItem<string>[] {
  const parent = processes.byId.get(lastParent);
  return parent === undefined
    ? []
    : [
        {
          id: personSpot(parent.id),
          name: `Started by: ${processName(parent)}`,
          detail: summarize(parent, processes),
        },
      ];
}

/** One line for the list of inhabitants: what it doesn't show. */
export function describeStarts(programs: ProgramStore, watched: number | null): string {
  if (watched === null) {
    return '';
  }
  if (watched !== 1) {
    return 'Who lives shorter than half a second isn’t seen. The sensor needs more rights for that.';
  }
  const lost = programs.lost === 0 ? '' : `, ${formatCount(programs.lost)} more not shown`;
  return `Programs started since you opened the city: ${formatCount(programs.starts)}${lost}`;
}
