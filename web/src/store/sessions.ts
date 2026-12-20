import type { FactStore } from './facts';

// Logins, as logind keeps them (ADR 0030). Free of DOM and Three.js.

export const SESSIONS = 'sessions';

/** The sessions of one user, by their ID. */
export function sessionsOf(store: FactStore, uid: number): string[] {
  return store.items(SESSIONS).filter((id) => store.number(SESSIONS, id, 'user ID') === uid);
}

const DESKTOPS: Readonly<Record<string, string>> = { wayland: 'Wayland', x11: 'X11', mir: 'Mir' };

/** A few words for one session: "a desktop (Wayland) on seat0", "a terminal from 192.0.2.7". */
export function describeSession(store: FactStore, id: string): string {
  const text = (key: string) => store.text(SESSIONS, id, key) ?? '';
  const from = text('from');
  const seat = text('seat') === '' ? '' : ` on ${text('seat')}`;
  const desktop = DESKTOPS[text('kind')];
  if (text('class') === 'manager') {
    return 'its own systemd, which runs its services';
  }
  if (from !== '') {
    return `a ${desktop === undefined ? 'terminal' : `desktop (${desktop})`} from ${from}, through ${text('logged in through') || 'an unknown service'}`;
  }
  if (desktop !== undefined) {
    return `a desktop (${desktop})${seat}`;
  }
  return text('kind') === 'tty'
    ? `a text console${seat}`
    : `a session of the kind ${text('class')}`;
}

/** One sentence about the logins of a user, or '' if there are none. */
export function describeSessions(store: FactStore, uid: number): string {
  const parts = sessionsOf(store, uid).map((id) => describeSession(store, id));
  return parts.length === 0 ? '' : `Logged in: ${parts.join('; ')}.`;
}
