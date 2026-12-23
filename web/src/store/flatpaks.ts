import type { Reach } from './containers';
import type { FactStore } from './facts';

// Flatpak apps as compounds (track R2, ADR 0029), from the facts "flatpak apps": what each running
// app was allowed, read from its /.flatpak-info. Judged here. Free of DOM and Three.js.

export const FLATPAK_APPS = 'flatpak apps';

export interface FlatpakApp {
  /** "org.example.App". */
  readonly id: string;
  readonly runtime: string;
  readonly user: number | null;
  readonly shared: readonly string[];
  readonly sockets: readonly string[];
  readonly devices: readonly string[];
  readonly files: readonly string[];
  readonly sessionBus: readonly string[];
  readonly systemBus: readonly string[];
}

/** The app a process belongs to, from its control group "app-flatpak-<app>-<number>.scope". */
export function flatpakOf(cgroup: string): string | null {
  const app = /\/app-flatpak-([^/]+)-\d+\.scope(\/|$)/.exec(cgroup)?.[1];
  return app === undefined ? null : app.replaceAll('\\x2d', '-');
}

export function flatpakById(store: FactStore, id: string): FlatpakApp | null {
  return store.facts(FLATPAK_APPS, id).length === 0
    ? null
    : readFlatpak(store, FLATPAK_APPS, id, id);
}

/** An app with its permissions, from the facts about a running or an installed one. */
export function readFlatpak(store: FactStore, group: string, item: string, id: string): FlatpakApp {
  const list = (key: string) => {
    const text = store.text(group, item, key) ?? '';
    return text === '' ? [] : text.split(', ');
  };
  return {
    id,
    runtime: store.text(group, item, 'runtime') ?? '',
    user: store.number(group, item, 'user'),
    shared: list('shared'),
    sockets: list('sockets'),
    devices: list('devices'),
    files: list('files'),
    sessionBus: list('session bus'),
    systemBus: list('system bus'),
  };
}

export function flatpakApps(store: FactStore): FlatpakApp[] {
  return store.items(FLATPAK_APPS).flatMap((id) => flatpakById(store, id) ?? []);
}

/** What an app may reach beyond its sandbox: ways out, and what it shares with the person. */
export function reachOfApp(app: FlatpakApp): Reach {
  const escapes: string[] = [];
  const shares: string[] = [];
  // "home", "host", "~/x:ro", "xdg-download:create": a name, and how, after a colon.
  const files = app.files.map((entry) => {
    const [place = '', how = 'rw'] = entry.split(':');
    return { place, writable: how !== 'ro' };
  });
  const may = (place: string) => files.find((file) => file.place === place);
  const host = may('host');
  if (host?.writable === true) {
    escapes.push('it can change every file of the person who started it, outside its sandbox too');
  }
  if (may('host-etc')?.writable === true) {
    escapes.push('it can change the host’s settings in /etc');
  }
  const home = may('home') ?? may('~');
  if (home?.writable === true) {
    // .bashrc and autostart are in the home: changed by the app, run outside of it at the next login.
    escapes.push('it can change the home folder, and with it what runs at the next login');
  } else if (home !== undefined || host !== undefined) {
    shares.push('it can read the home folder');
  }
  if (app.sessionBus.includes('org.freedesktop.Flatpak')) {
    escapes.push('it may ask Flatpak to start any program outside its sandbox');
  }
  if (app.sockets.includes('session-bus')) {
    escapes.push('it talks to the whole session bus unfiltered, to Flatpak’s own service as well');
  }
  if (app.shared.includes('network')) {
    shares.push('it uses the network');
  }
  if (app.devices.includes('all')) {
    shares.push('it can use every device: cameras, USB sticks and the rest');
  }
  if (app.sockets.includes('x11')) {
    shares.push(
      'it shows windows through X11, where it can read what is typed into other X11 programs',
    );
  }
  if (app.sockets.includes('ssh-auth')) {
    shares.push('it can use the SSH keys held by the agent');
  }
  if (app.sessionBus.includes('org.freedesktop.secrets')) {
    shares.push('it can ask for the passwords kept in the keyring');
  }
  if (app.sockets.includes('system-bus')) {
    shares.push('it talks to the whole system bus');
  }
  return { escapes, shares };
}
