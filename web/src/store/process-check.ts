import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { compoundOf } from './compounds';
import type { FactStore } from './facts';
import { inputsOf, isDesktop } from './held';
import type { Activity, Process } from './processes';
import type { Display } from './sockets';
import { domainOf, hasProfile, isBounded, isConfined, strongRights, type Rights } from './rights';
import { describeLock, lockLevel, lockOf } from './units';

// What each process could do to the system, and what keeps it from doing so. Like in security.ts,
// the collector only reports, and the judgment is made here. Free of DOM and Three.js.

/** In this order, so that each gets a fitting color in the city. */
export const STANDINGS = [
  'Worth a look',
  'Powerful, but limited',
  'Ordinary rights',
  'In a sandbox',
  'Can’t be judged',
] as const;

export const Standing = { Weak: 0, Powerful: 1, Ordinary: 2, Sandboxed: 3, Unknown: 4 } as const;
export type Standing = (typeof Standing)[keyof typeof Standing];

export interface Verdict {
  readonly standing: Standing;
  /** Why, in plain words. The worst comes first. */
  readonly reasons: readonly string[];
}

const ANYONE_WRITES = ['/tmp/', '/var/tmp/', '/dev/shm/'];

/** What limits a process that has the rights of root. */
function limits(rights: Rights, selinux: boolean): string[] {
  return [
    rights.seccomp === SeccompMode.None ? '' : 'a filter for system calls',
    selinux && isConfined(rights) ? 'its rules in SELinux' : '',
    hasProfile(rights) ? 'its profile in AppArmor' : '',
    isBounded(rights) ? 'rights that it gave up for good' : '',
  ].filter((limit) => limit !== '');
}

/** Things about its program that should not be. */
function suspicions({ exe, flags, tracer }: Process): string[] {
  const result: string[] = [];
  if (exe.startsWith('/memfd:')) {
    result.push(
      'Its program was never a file, only memory. Some container tools do that on purpose, but so does malware that wants to leave no trace.',
    );
  } else if (flags & ProcessFlags.ProgramDeleted) {
    result.push(
      'The file of its program was deleted or replaced after it started. After an update, the old version with its holes goes on until it is started again.',
    );
  }
  if (ANYONE_WRITES.some((folder) => exe.startsWith(folder))) {
    result.push('Its program is in a folder that everyone can write to.');
  }
  if (tracer !== 0) {
    result.push('Another process watches it and can change everything in it, as a debugger does.');
  }
  return result;
}

/** Why the compound of a process doesn't keep it apart from the host; null if it does, or none. */
function leakyCompound(process: Process, facts: FactStore): string | null {
  const compound = compoundOf(process.cgroup, facts);
  const escape = compound?.reach.escapes[0];
  return compound === null || escape === undefined
    ? null
    : `It runs in the ${compound.title}, which doesn’t keep it apart from the host: ${escape}.`;
}

/** What else is known about a process: its activity, and the displays it uses (see displaysOf). */
export interface Seen {
  readonly activity?: Activity | undefined;
  readonly displays?: readonly Display[];
}

/** Judges one process. */
export function checkProcess(
  process: Process,
  facts: FactStore,
  { activity, displays = [] }: Seen = {},
): Verdict {
  const { flags, rights } = process;
  if (flags & ProcessFlags.KernelThread) {
    return { standing: Standing.Unknown, reasons: ['It is a part of the kernel.'] };
  }
  const weak = suspicions(process);
  const keyboards = inputsOf(activity, facts).filter(({ kind }) => kind === 'keyboard');
  if (keyboards.length > 0 && !isDesktop(process)) {
    weak.push(
      'It reads a keyboard directly, so it sees everything typed, passwords too. Normally only the desktop does that; tools that remap keys do it as well.',
    );
  }
  if (rights === null) {
    weak.push('Its rights could not be read.');
    return { standing: weak.length > 1 ? Standing.Weak : Standing.Unknown, reasons: weak };
  }
  const selinux = facts.text('security', 'SELinux', 'value') === 'enforcing';
  const strong = strongRights(rights);
  const isPowerful = rights.uids[1] === 0 || strong.length > 0;
  const notes: string[] = [];
  const lock = lockOf(facts, process.cgroup);
  if (isPowerful) {
    const held = [
      ...limits(rights, selinux),
      ...(lock !== null && lockLevel(lock) === 0 ? ['the protections of systemd'] : []),
    ];
    const power =
      rights.uids[1] === 0
        ? 'It has the rights of root'
        : `It is as good as root (${strong[0] ?? ''})`;
    if (held.length === 0) {
      weak.push(`${power}, and nothing limits it.`);
    } else {
      notes.push(`${power}. What limits it: ${held.join(', ')}.`);
    }
  }
  if (selinux && domainOf(rights) === 'unconfined_service_t') {
    weak.push('It is a service for which SELinux has no rules.');
  }
  if (rights.uids[0] !== rights.uids[1]) {
    notes.push('It has the rights of another user than the one who started it (setuid).');
  }
  if (displays.includes('X11')) {
    // A risk for the other X11 programs as much as for this one, so a note and not a weakness.
    notes.push(
      'It shows its windows through X11 (XWayland), which keeps no program apart from another: every X11 program can read what is typed into the others and see their windows.',
    );
  }
  if (process.writableCode > 0) {
    notes.push(
      'It has memory that it can both write and run. Programs that compile while they run, such as those with JavaScript, Lua or .NET, do that; in others, it helps an attacker to bring in code.',
    );
  }
  if (lock !== null) {
    notes.push(describeLock(lock));
  }
  const leaky = leakyCompound(process, facts);
  if (leaky !== null) {
    notes.push(leaky);
  }
  const isSandboxed =
    leaky === null &&
    (rights.uidMap.length > 0 || (rights.seccomp !== SeccompMode.None && rights.noNewPrivs));
  if (isSandboxed) {
    notes.push(
      rights.uidMap.length > 0
        ? 'It is in a container or sandbox with a list of users of its own. Capabilities that it has count only in there.'
        : 'It can only use chosen system calls, and can’t gain any rights.',
    );
  }
  const reasons = [...weak, ...notes];
  if (weak.length > 0) {
    return { standing: Standing.Weak, reasons };
  }
  if (isPowerful) {
    return { standing: Standing.Powerful, reasons };
  }
  if (flags & ProcessFlags.Hidden) {
    // Its rights are known, but not what it runs. So it can't be called harmless.
    return {
      standing: Standing.Unknown,
      reasons: [...reasons, 'The kernel hides its program from the collector.'],
    };
  }
  return isSandboxed
    ? { standing: Standing.Sandboxed, reasons }
    : {
        standing: Standing.Ordinary,
        reasons: [...reasons, 'It may do what its user may do, and nothing else limits it.'],
      };
}
