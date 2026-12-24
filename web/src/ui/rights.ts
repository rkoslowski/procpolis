import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { displayName } from '../sanitize/name';
import { capabilityNames } from '../store/capabilities';
import type { FactStore } from '../store/facts';
import { checkProcess, STANDINGS } from '../store/process-check';
import type { Process, ProcessStore } from '../store/processes';
import type { Display } from '../store/sockets';
import { ownNamespaces, systemNamespaces } from '../store/groups';
import { formatMap, groupName, idInside, NAMESPACES, userName, type Rights } from '../store/rights';
import { isSelinuxLabel } from '../store/xattrs';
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

function formatNamespaces(process: Process, processes: ProcessStore): string {
  if (process.rights?.namespaces.length === 0) {
    return 'hidden from the collector';
  }
  const own = ownNamespaces(process, systemNamespaces(processes));
  return own.length === 0
    ? 'nothing: it sees the system as it is'
    : own
        .map((kind) => `${NAMESPACES[kind]?.[1] ?? ''} (${NAMESPACES[kind]?.[0] ?? ''})`)
        .join(', ');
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
  displays: readonly Display[] = [],
): [string, string][] {
  const activity = processes.activity(process.id);
  const { standing, reasons } = checkProcess(process, facts, { activity, displays });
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
    result.push([
      isSelinuxLabel(rights.label) ? 'SELinux' : 'AppArmor',
      displayName(rights.label, 200),
    ]);
  }
  result.push(['Has its own', formatNamespaces(process, processes)]);
  if (rights.uidMap.length > 0) {
    result.push(['Users in there', formatMap(rights.uidMap)]);
  }
  if (rights.gidMap.length > 0) {
    result.push(['Groups in there', formatMap(rights.gidMap)]);
  }
  return result;
}
