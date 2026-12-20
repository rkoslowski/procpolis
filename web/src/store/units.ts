import type { FactStore } from './facts';
import type { Mark } from './security';

// systemd's units, from the system bus (ADR 0030). Free of DOM and Three.js.

export const UNITS = 'units';

export interface UnitState {
  /** active, inactive, failed, activating, deactivating, reloading */
  readonly active: string;
  /** What the kind of unit says: running, exited, dead, ... */
  readonly sub: string;
  /** What systemd is about to do with it, or ''. */
  readonly job: string;
}

/** The state of a unit by its name, as systemd writes it (with \x2d), if systemd told it. */
export function unitState(store: FactStore, name: string): UnitState | null {
  const active = store.text(UNITS, name, 'state');
  return active === null
    ? null
    : {
        active,
        sub: store.text(UNITS, name, 'sub state') ?? '',
        job: store.text(UNITS, name, 'job') ?? '',
      };
}

const CHANGING = new Set(['activating', 'deactivating', 'reloading']);

/** Red when it failed, blue while systemd changes it. */
export function unitMark({ active, job }: UnitState): Mark | null {
  return active === 'failed' ? 'weak' : job !== '' || CHANGING.has(active) ? 'info' : null;
}

/** One sentence. */
export function describeUnitState({ active, sub, job }: UnitState): string {
  if (active === 'failed') {
    return 'It failed: it ended with an error, or never started.';
  }
  if (job !== '') {
    return `systemd is about to ${job.replace(/-/g, ' ')} it.`;
  }
  if (active === 'activating') {
    return 'It is starting.';
  }
  if (active === 'deactivating') {
    return 'It is stopping.';
  }
  if (active === 'reloading') {
    return 'It is reading its settings again.';
  }
  if (sub === 'exited') {
    return 'It did its work and ended; systemd still counts it as active.';
  }
  return sub === 'running' ? 'It is running.' : `It is ${active} (${sub}).`;
}

/** The unit of the service that a control group belongs to: the deepest part ending in .service. */
export function serviceOf(cgroup: string): string | null {
  const parts = cgroup.split('/').filter((part) => part.endsWith('.service'));
  return parts.at(-1) ?? null;
}

export interface Lock {
  readonly service: string;
  readonly on: readonly string[];
  readonly off: readonly string[];
}

const list = (text: string | null): string[] =>
  text === null || text === '' ? [] : text.split(', ');

/** Which of systemd's protections are on for the service of a control group, if known. */
export function lockOf(store: FactStore, cgroup: string): Lock | null {
  const service = serviceOf(cgroup);
  if (service === null || store.text(UNITS, service, 'runs as') === null) {
    return null;
  }
  return {
    service,
    on: list(store.text(UNITS, service, 'protected')),
    off: list(store.text(UNITS, service, 'unprotected')),
  };
}

export const LOCK_LEVELS = [
  'Well locked in',
  'Partly locked in',
  'Hardly locked in',
  'Not a service of the system',
] as const;

/** An index into LOCK_LEVELS: well with two thirds of the protections, partly with one third. */
export function lockLevel(lock: Lock | null): number {
  if (lock === null) {
    return 3;
  }
  const share = lock.on.length / Math.max(1, lock.on.length + lock.off.length);
  return share >= 2 / 3 ? 0 : share >= 1 / 3 ? 1 : 2;
}

/** One sentence for the safety check. */
export function describeLock(lock: Lock): string {
  const all = lock.on.length + lock.off.length;
  return `systemd locks in its service ${lock.service} with ${String(lock.on.length)} of ${String(all)} protections${
    lock.off.length > 0 && lock.off.length <= 5 ? `; not: ${lock.off.join(', ')}` : ''
  }.`;
}

/** What a socket unit listens on: "Stream", "/run/cups/cups.sock" or "Stream", "[::]:22". */
function listensOf(store: FactStore, unit: string): { kind: string; address: string }[] {
  const text = store.text(UNITS, unit, 'listens on') ?? '';
  return text === ''
    ? []
    : text.split('; ').map((part) => {
        const space = part.indexOf(' ');
        return { kind: part.slice(0, space), address: part.slice(space + 1) };
      });
}

/** The socket unit that listens on a Unix socket of this path, if systemd made it. */
export function unitOfPath(store: FactStore, path: string): string | null {
  return (
    store
      .items(UNITS)
      .find((unit) => listensOf(store, unit).some(({ address }) => address === path)) ?? null
  );
}

/** The socket unit that listens on this port, TCP for Stream and UDP for Datagram. */
export function unitOfPort(store: FactStore, tcp: boolean, port: number): string | null {
  const kind = tcp ? 'Stream' : 'Datagram';
  const ends = `:${String(port)}`;
  return (
    store
      .items(UNITS)
      .find((unit) =>
        listensOf(store, unit).some(
          (listen) =>
            listen.kind === kind &&
            (listen.address.endsWith(ends) || listen.address === String(port)),
        ),
      ) ?? null
  );
}

/** One sentence: who made a socket, and what it starts. */
export function describeActivation(store: FactStore, unit: string): string {
  const starts = store.text(UNITS, unit, 'starts') ?? '';
  if (starts === '') {
    return `systemd made it for ${unit}.`;
  }
  const running = unitState(store, starts.split(', ')[0] ?? '')?.active === 'active';
  return running
    ? `systemd made it (${unit}) and handed it to ${starts}, which runs.`
    : `systemd holds it (${unit}) and starts ${starts} when the first program connects.`;
}

export const BUS_NAMES = 'bus names';

/** The names a process owns on the system bus, such as org.freedesktop.NetworkManager. */
export function busNamesOf(store: FactStore, pid: number): string[] {
  return store
    .items(BUS_NAMES)
    .filter((name) => store.number(BUS_NAMES, name, 'process') === pid)
    .sort();
}
