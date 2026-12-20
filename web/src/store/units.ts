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
