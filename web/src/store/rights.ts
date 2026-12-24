import type { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { capabilityNames } from './capabilities';
import type { FactGroup, FactStore } from './facts';

/** What a process may do, and what keeps it from doing more (schema: Rights). */
export interface Rights {
  /** Who started it, whose rights it has, whose it can take back, and whose count for files. */
  readonly uids: readonly [real: number, effective: number, saved: number, files: number];
  readonly gids: readonly [real: number, effective: number, saved: number, files: number];
  readonly groups: readonly number[];
  /** Masks: bit n is capability n. */
  readonly effective: bigint;
  readonly permitted: bigint;
  readonly inheritable: bigint;
  readonly bounding: bigint;
  readonly ambient: bigint;
  readonly noNewPrivs: boolean;
  readonly seccomp: SeccompMode;
  readonly seccompFilters: number;
  /** Untrusted text, such as an SELinux context. */
  readonly label: string;
  /** In the order of NAMESPACES. Empty if the collector may not see them. */
  readonly namespaces: readonly number[];
  /** Triples: first ID inside, first ID outside, how many. Empty if all mean the same. */
  readonly uidMap: readonly number[];
  readonly gidMap: readonly number[];
}

/** The kinds of namespaces, with what each one gives a process of its own. */
export const NAMESPACES: readonly (readonly [kind: string, about: string])[] = [
  ['cgroup', 'view of the control groups'],
  ['ipc', 'shared memory and message queues'],
  ['mnt', 'files'],
  ['net', 'network'],
  ['pid', 'process list'],
  ['time', 'clock'],
  ['user', 'users'],
  ['uts', 'host name'],
];

/** Rights of root that lead to all the others: who has one of these can become root. */
const STRONG = new Set([
  'cap_chown',
  'cap_dac_override',
  'cap_dac_read_search',
  'cap_fowner',
  'cap_setgid',
  'cap_setuid',
  'cap_sys_module',
  'cap_sys_rawio',
  'cap_sys_ptrace',
  'cap_sys_admin',
  'cap_mknod',
  'cap_setfcap',
  'cap_bpf',
]);

const strongNames = (mask: bigint): string[] =>
  capabilityNames(mask).filter((name) => STRONG.has(name));

/** Capabilities with which it could take over the system. In a container they count only there. */
export const strongRights = ({ permitted, uidMap }: Rights): string[] =>
  uidMap.length > 0 ? [] : strongNames(permitted);

/** Whether it gave up some of the rights for itself and for all that it starts. */
export const isBounded = ({ bounding }: Rights): boolean =>
  strongNames(bounding).length < STRONG.size;

/** The type in an SELinux context: the part that the rules are about. Null if it is none. */
export const domainOf = ({ label }: Rights): string | null => label.split(':')[2] ?? null;

const UNCONFINED = new Set(['container_runtime_t', 'init_t', 'kernel_t', 'spc_t']);

/** Whether an AppArmor profile limits it: "rsyslogd (enforce)". Others only complain, or it has none. */
export const hasProfile = ({ label }: Rights): boolean => label.endsWith(' (enforce)');

/** Whether SELinux has rules that keep it from something. */
export function isConfined(rights: Rights): boolean {
  const domain = domainOf(rights);
  return domain !== null && !domain.startsWith('unconfined') && !UNCONFINED.has(domain);
}

const names = new WeakMap<FactGroup, ReadonlyMap<number, string>>();

/** The names of all users or groups by their number. */
function namesIn(facts: FactStore, group: 'users' | 'groups'): ReadonlyMap<number, string> {
  const found = facts.group(group);
  if (found === undefined) {
    return new Map();
  }
  let result = names.get(found);
  if (result === undefined) {
    const byId = new Map<number, string>();
    for (const { item, key, value } of found.facts) {
      if (key === 'id' && typeof value === 'number' && !byId.has(value)) {
        byId.set(value, item);
      }
    }
    result = byId;
    names.set(found, result);
  }
  return result;
}

/** Untrusted text, or null for a user that has no name. */
export const userName = (facts: FactStore, uid: number): string | null =>
  namesIn(facts, 'users').get(uid) ?? null;
export const groupName = (facts: FactStore, gid: number): string | null =>
  namesIn(facts, 'groups').get(gid) ?? null;

/** What an ID is called inside of a user namespace, or null if it doesn't exist there. */
export function idInside(map: readonly number[], outside: number): number | null {
  for (let i = 0; i + 2 < map.length; i += 3) {
    const [inner = 0, outer = 0, count = 0] = map.slice(i, i + 3);
    if (outside >= outer && outside < outer + count) {
      return inner + (outside - outer);
    }
  }
  return null;
}

/** The ranges of a map, such as "0 is 1000, 1 to 65536 are 524288 to 589823". */
export function formatMap(map: readonly number[]): string {
  const ranges: string[] = [];
  for (let i = 0; i + 2 < map.length; i += 3) {
    const [inner = 0, outer = 0, count = 0] = map.slice(i, i + 3);
    const last = count - 1;
    ranges.push(
      count === 1
        ? `${String(inner)} is ${String(outer)}`
        : `${String(inner)} to ${String(inner + last)} are ${String(outer)} to ${String(outer + last)}`,
    );
  }
  return ranges.join(', ');
}

/** In this order, so that root gets the color of a warning. */
export const USER_KINDS = [
  'Root',
  'People',
  'Services',
  'Made up for one service',
  'Only inside containers',
] as const;

/** The ranges that systemd and the distributions agree on (systemd's UIDS-GIDS.md). */
export function userKind(uid: number): number {
  if (uid === 0) {
    return 0;
  }
  if (uid >= 0x10000) {
    return 4;
  }
  if (uid >= 61184 && uid <= 65519) {
    return 3;
  }
  return uid >= 1000 && uid < 60000 ? 1 : 2;
}
