import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { displayName } from '../sanitize/name';
import { capabilityNames } from '../store/capabilities';
import type { FactStore } from '../store/facts';
import { checkProcess, STANDINGS } from '../store/process-check';
import type { Process, ProcessStore } from '../store/processes';
import { groupName, idInside, NAMESPACES, userName, type Rights } from '../store/rights';
import { formatCount } from './format';

// What a process may do, in words. Everything returned here is safe to display.

/** A user or a group: its name, if it has one, and its number. */
export const formatId = (id: number, name: string | null): string =>
  name === null ? String(id) : `${displayName(name, 60)} (${String(id)})`;

function formatUser(uid: number, { uidMap }: Rights, facts: FactStore): string {
  const inside = idInside(uidMap, uid);
  const there = inside === null || inside === uid ? '' : `, called ${String(inside)} in there`;
  return formatId(uid, userName(facts, uid)) + there;
}

/** A set of capabilities. A long one is easier to read as what it lacks. */
function formatCapabilities(mask: bigint, all: bigint): string {
  const names = capabilityNames(mask);
  const missing = capabilityNames(all & ~mask);
  if (names.length === 0) {
    return 'none';
  }
  if (missing.length === 0) {
    return `all ${String(names.length)}`;
  }
  return missing.length < names.length
    ? `all except ${missing.join(', ')}`
    : `${names.join(', ')} (${String(names.length)} of ${String(names.length + missing.length)})`;
}

/** Every capability that this kernel has: some process has them all. */
function knownCapabilities(processes: ProcessStore): bigint {
  let all = 0n;
  for (const { rights } of processes.byId.values()) {
    all |= rights?.bounding ?? 0n;
  }
  return all;
}

/**
 * The namespaces of the system itself: those of the first process. Without the right to look at that
 * one, it is the namespace of each kind that most processes live in.
 */
function systemNamespaces(processes: ProcessStore): (number | undefined)[] {
  const known = [...processes.byId.values()].filter(
    ({ rights }) => rights !== null && rights.namespaces.length > 0,
  );
  const first = known.find(({ pid }) => pid === 1);
  return NAMESPACES.map((_, kind) => {
    const counts = new Map<number, number>();
    for (const { rights } of first === undefined ? known : [first]) {
      const id = rights?.namespaces[kind] ?? 0;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  });
}

function formatNamespaces({ namespaces }: Rights, processes: ProcessStore): string {
  if (namespaces.length === 0) {
    return 'hidden from the collector';
  }
  const shared = systemNamespaces(processes);
  const own = NAMESPACES.filter((_, kind) => namespaces[kind] !== shared[kind]);
  return own.length === 0
    ? 'nothing: it sees the system as it is'
    : own.map(([kind, about]) => `${about} (${kind})`).join(', ');
}

/** The ranges of a map, such as "0 is 1000, 1 to 65536 are 524288 to 589823". */
function formatMap(map: readonly number[]): string {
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

function formatSeccomp({ seccomp, seccompFilters }: Rights): string {
  if (seccomp === SeccompMode.None) {
    return 'all allowed';
  }
  if (seccomp === SeccompMode.Strict) {
    return 'only read, write and exit';
  }
  const filters = seccompFilters === 1 ? '1 filter' : `${formatCount(seccompFilters)} filters`;
  return `${filters} decide about each one (seccomp)`;
}

/** What a process may do and how that is judged, as label and text. */
export function inspectRights(
  process: Process,
  processes: ProcessStore,
  facts: FactStore,
): [string, string][] {
  const { standing, reasons } = checkProcess(process, facts);
  const result: [string, string][] = [];
  if (!(process.flags & ProcessFlags.KernelThread)) {
    result.push(['Safety', [`${STANDINGS[standing]}.`, ...reasons].join(' ')]);
  }
  const { rights } = process;
  if (rights === null) {
    return result;
  }
  const [real, effective] = rights.uids;
  result.push(['User', formatUser(effective, rights, facts)]);
  if (real !== effective) {
    result.push(['Started by', formatUser(real, rights, facts)]);
  }
  const groups = [...new Set([rights.gids[1], ...rights.groups])];
  result.push(['Groups', groups.map((gid) => formatId(gid, groupName(facts, gid))).join(', ')]);

  const all = knownCapabilities(processes);
  const set = (mask: bigint) => formatCapabilities(mask, all);
  result.push(['Capabilities', set(rights.effective)]);
  const dormant = rights.permitted & ~rights.effective;
  const further: [string, bigint][] = [
    ['Can switch on', dormant],
    ['Can pass on', rights.inheritable],
    ['Always passes on', rights.ambient],
  ];
  result.push(
    ...further.flatMap(([label, mask]): [string, string][] =>
      mask === 0n ? [] : [[label, set(mask)]],
    ),
  );
  if (rights.bounding !== all) {
    result.push(['Never more than', set(rights.bounding)]);
  }
  result.push(
    ['New rights', rights.noNewPrivs ? 'can’t gain any (no_new_privs)' : 'possible, with setuid'],
    ['System calls', formatSeccomp(rights)],
  );
  if (rights.label !== '') {
    result.push(['SELinux', displayName(rights.label, 200)]);
  }
  result.push(['Has its own', formatNamespaces(rights, processes)]);
  if (rights.uidMap.length > 0) {
    result.push(['Users in there', formatMap(rights.uidMap)]);
  }
  if (rights.gidMap.length > 0) {
    result.push(['Groups in there', formatMap(rights.gidMap)]);
  }
  return result;
}
