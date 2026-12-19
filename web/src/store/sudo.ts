import type { FactStore } from './facts';

// Who may become root with sudo, from the facts "sudo" (the rules as sudoers names them: "alice",
// "%wheel", "#1000", "%#10", "ALL"). Free of DOM and Three.js.

export interface SudoPower {
  /** Everything, as root. */
  readonly everything: boolean;
  /** Without being asked for a password, for one of the rules that allow everything. */
  readonly noPassword: boolean;
  /** The rules that apply, as sudoers names them. */
  readonly via: readonly string[];
}

/** The rule for each of `names`, combined. Null if none applies. */
export function sudoPower(store: FactStore, names: readonly string[]): SudoPower | null {
  const via = names.filter((name) => store.text('sudo', name, 'may') !== null);
  if (via.length === 0) {
    return null;
  }
  const everything = via.filter((name) => store.text('sudo', name, 'password') !== null);
  return {
    everything: everything.length > 0,
    noPassword: everything.some((name) => store.text('sudo', name, 'password') === 'not asked'),
    via,
  };
}

/** The names under which sudoers can mean a user. */
export function sudoNamesOfUser(
  store: FactStore,
  name: string,
  uid: number,
  gid: number | null,
): string[] {
  const groups = store.items('groups').filter((group) => {
    const id = store.number('groups', group, 'id');
    const members = (store.text('groups', group, 'members') ?? '').split(',');
    return id === gid || members.includes(name);
  });
  return [
    name,
    `#${String(uid)}`,
    'ALL',
    ...groups.flatMap((group) => [
      `%${group}`,
      `%#${String(store.number('groups', group, 'id') ?? '')}`,
    ]),
  ];
}

/** In words, for the about text of a user or a group. */
export function describeSudo({ everything, noPassword, via }: SudoPower, who: string): string {
  const rule =
    via.length === 1 ? `the rule for ${via[0] ?? ''}` : `the rules for ${via.join(', ')}`;
  return everything
    ? `${who} may become root with sudo (${rule}), ${noPassword ? 'without being asked for a password' : 'after giving a password'}.`
    : `${who} may run some commands with sudo (${rule}).`;
}
