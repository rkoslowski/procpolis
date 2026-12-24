import type { Process, ProcessStore } from './processes';
import { NAMESPACES } from './rights';

// How processes belong together: by control group and by namespaces. Free of DOM and Three.js.

/** The last part of a path of control groups: what systemd calls the unit. Untrusted text. */
export function unitName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  // systemd writes characters that would mean something else as \x2d.
  return name.replace(/\\x([0-9a-f]{2})/g, (_, code: string) =>
    String.fromCharCode(parseInt(code, 16)),
  );
}

/**
 * A short name for a unit that people recognize: "firefox" for "app-gnome-org.mozilla.firefox-4711.scope". systemd and
 * the desktops agree on how such names are made. Untrusted text.
 */
export function shortName(unit: string): string {
  const name = unit.replace(/\.(service|scope|slice|socket|mount)$/, '');
  const app =
    /^app-(?:(?:gnome|kde|flatpak|dbus|niri|cosmic)-)?(.+?)(?:-\d+|@[^@]*)?$/.exec(name)?.[1] ??
    name;
  const container = /^libpod-(?:conmon-)?([0-9a-f]{12})/.exec(app)?.[1];
  if (container !== undefined) {
    return `container ${container}`;
  }
  const own = app.replace(/@$/, '').replace(/^dbus-:[\d.]+-/, '');
  // "org.gnome.Nautilus" is a domain turned around, and its end is the name of the app.
  return /^[a-z][\w-]*(\.[\w-]+){2,}(@.*)?$/i.test(own)
    ? (own.split('@')[0]?.split('.').at(-1) ?? own)
    : own;
}

/** The processes in each control group, without those in groups below it. */
export function peopleByGroup(processes: ProcessStore): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (const { id, cgroup } of processes.byId.values()) {
    if (cgroup !== '') {
      const people = result.get(cgroup) ?? [];
      people.push(id);
      result.set(cgroup, people);
    }
  }
  return result;
}

/**
 * The namespaces of the system itself: those of the first process. Without the right to look at that
 * one, it is the namespace of each kind that most processes live in.
 */
export function systemNamespaces(processes: ProcessStore): readonly (number | undefined)[] {
  const known = [...processes.byId.values()].flatMap(({ pid, rights }) =>
    rights === null || rights.namespaces.length === 0 ? [] : [{ pid, ids: rights.namespaces }],
  );
  const first = known.find(({ pid }) => pid === 1);
  return NAMESPACES.map((_, kind) => {
    const counts = new Map<number, number>();
    for (const { ids } of first === undefined ? known : [first]) {
      const id = ids[kind] ?? 0;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  });
}

/** Which kinds of namespaces a process doesn't share with the system, as places in NAMESPACES. */
export const ownNamespaces = (
  { rights }: Process,
  system: readonly (number | undefined)[],
): number[] =>
  (rights?.namespaces ?? []).flatMap((id, kind) => (id === system[kind] ? [] : [kind]));

/** Processes that see the same part of the system, which is not all of it. */
export interface Sandbox {
  readonly id: string;
  /** Places in NAMESPACES. */
  readonly own: readonly number[];
  /** The one that has run longest comes first. */
  readonly people: readonly Process[];
}

/** The same for all that share every namespace. Null for who lives in the system itself. */
export function sandboxId(
  process: Process,
  system: readonly (number | undefined)[],
): string | null {
  return ownNamespaces(process, system).length === 0
    ? null
    : `sandboxes/${process.rights?.namespaces.join('-') ?? ''}`;
}

/** `skip`: who has a better place, such as the processes of a container. */
export function findSandboxes(
  processes: ProcessStore,
  skip: (process: Process) => boolean = () => false,
): Sandbox[] {
  const system = systemNamespaces(processes);
  const byId = new Map<string, Process[]>();
  for (const process of processes.byId.values()) {
    const id = skip(process) ? null : sandboxId(process, system);
    if (id !== null) {
      byId.set(id, [...(byId.get(id) ?? []), process]);
    }
  }
  return [...byId].flatMap(([id, people]) => {
    people.sort((a, b) => a.started - b.started || a.id - b.id);
    const [oldest] = people;
    return oldest === undefined ? [] : [{ id, own: ownNamespaces(oldest, system), people }];
  });
}
