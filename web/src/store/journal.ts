import type { FactStore } from './facts';
import type { Mark } from './security';

// What the journal says (ADR 0031): warnings and errors of the last hour, by unit, program or the
// kernel, and the programs that crashed since the start. Pure TypeScript.

export const JOURNAL = 'journal';
export const CRASHES = 'crashes';

export interface Complaints {
  errors: number;
  warnings: number;
}

/** What a unit, program or the kernel wrote to the journal in the last hour; null for nothing. */
export function complaintsOf(store: FactStore, item: string): Complaints | null {
  const errors = store.number(JOURNAL, item, 'errors');
  const warnings = store.number(JOURNAL, item, 'warnings');
  return errors === null && warnings === null
    ? null
    : { errors: errors ?? 0, warnings: warnings ?? 0 };
}

/** Red while it has errors; warnings alone don't change how it looks. */
export const complaintsMark = (complaints: Complaints | null): Mark | null =>
  complaints !== null && complaints.errors > 0 ? 'weak' : null;

const counted = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? '' : 's'}`;

/** "2 errors, 1 warning", or "" for nothing. */
export function summarizeComplaints(complaints: Complaints | null): string {
  if (complaints === null) {
    return '';
  }
  return [
    complaints.errors > 0 ? counted(complaints.errors, 'error') : '',
    complaints.warnings > 0 ? counted(complaints.warnings, 'warning') : '',
  ]
    .filter((part) => part !== '')
    .join(', ');
}

/** One sentence for the inspector; the messages themselves are among the facts. */
export function describeComplaints(complaints: Complaints | null): string[] {
  const summary = summarizeComplaints(complaints);
  return summary === ''
    ? []
    : [`In the last hour it wrote ${summary} to the journal; the last one is among the facts.`];
}

export interface Crash {
  times: number;
  signal: string;
}

/** How often a program crashed since the computer started, and how the last time ended. */
export function crashOf(store: FactStore, program: string): Crash | null {
  const times = store.number(CRASHES, program, 'times');
  return times === null
    ? null
    : { times, signal: store.text(CRASHES, program, 'signal') ?? 'a signal' };
}

export function describeCrash({ times, signal }: Crash): string {
  return `It crashed ${times === 1 ? 'once' : `${String(times)} times`} since the computer started, the last time with ${signal}. systemd-coredump kept what was in its memory (a core dump), for its developers.`;
}
