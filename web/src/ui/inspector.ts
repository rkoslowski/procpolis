import type { CityLayout } from '../layout/districts';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import { displayName } from '../sanitize/name';
import { capabilityNames, type Capabilities } from '../store/capabilities';
import { describeHardening, describeProgram } from '../store/content';
import type { FactStore } from '../store/facts';
import { crashOf, describeCrash } from '../store/journal';
import type { FsStore } from '../store/fs-store';
import { isSparse } from '../store/lens';
import {
  fileType,
  FileType,
  permissions,
  SETGID,
  SETUID,
  STICKY,
  typeName,
  WRITE_BY_OTHERS,
} from '../store/mode';
import { mountAt, type Mount } from '../store/mounts';
import { groupName, userName } from '../store/rights';
import { describeAcl } from '../store/xattrs';
import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';
import { formatCount, formatSize, formatTime, formatUsage } from './format';
import { formatId } from './rights';

const MAX_PATH = 400;

/** What is special about an entity, in plain words. */
function remarks(mode: number, attrs: number, isDir: boolean, onImage: boolean): string[] {
  const result: string[] = [];
  if (attrs & FsAttrs.Unreadable) {
    result.push('You may not look inside, so its contents are unknown.');
  }
  if (attrs & FsAttrs.MountPoint) {
    result.push('Another filesystem is mounted here. The city does not include it.');
  }
  if (attrs & FsAttrs.Immutable) {
    result.push(
      onImage
        ? 'Immutable: it is part of a read-only filesystem, which nobody can change.'
        : 'Immutable (chattr +i): nobody can change or delete it, not even root.',
    );
  }
  if (attrs & FsAttrs.AppendOnly) {
    result.push('Append-only (chattr +a): it can grow, but what is in it stays.');
  }
  if (attrs & FsAttrs.BrokenLink) {
    result.push(
      'Broken link: its target did not exist when the collector last looked at the link.',
    );
  }
  if (mode & SETUID && !isDir) {
    result.push('setuid: runs with the rights of its owner, whoever starts it.');
  }
  if (mode & SETGID) {
    result.push(
      isDir
        ? 'setgid: new files in it get its group.'
        : 'setgid: runs with the rights of its group, whoever starts it.',
    );
  }
  if (mode & STICKY && isDir) {
    result.push('Sticky: only the owner of a file may delete it here.');
  }
  if (mode & WRITE_BY_OTHERS && fileType(mode) !== FileType.Symlink) {
    result.push('Every user on this system may write to it.');
  }
  return result;
}

function describeCapabilities(granted: Capabilities): [string, string][] {
  const facts: [string, string][] = [];
  const permitted = capabilityNames(granted.permitted).join(', ');
  if (permitted !== '') {
    const mode = granted.effective ? 'active from the start' : 'the program has to switch them on';
    facts.push(['Capabilities', `${permitted} (${mode})`]);
  }
  const inheritable = capabilityNames(granted.inheritable).join(', ');
  if (inheritable !== '') {
    facts.push(['Inheritable', `${inheritable} (only if whoever starts it has them too)`]);
  }
  if (granted.rootUid !== 0) {
    facts.push([
      'Note',
      `Counts only in containers whose root is user ${String(granted.rootUid)}.`,
    ]);
  }
  return facts;
}

/** All facts about one row, as label and text. The texts are safe to display. */
export function inspect(
  store: FsStore,
  layout: CityLayout,
  mounts: readonly Mount[],
  known: FactStore,
  row: number,
): [string, string][] {
  const mode = store.modes[row] ?? 0;
  const uid = store.uids[row] ?? 0;
  const gid = store.gids[row] ?? 0;
  const isDir = store.kinds[row] === EntityKind.Dir;
  const path = store.pathOf(row);
  const facts: [string, string][] = [
    ['Path', displayName(path, MAX_PATH)],
    ['Type', typeName(mode)],
  ];
  const content = describeProgram(store.programs.get(row));
  if (content !== null) {
    facts.push(['Content', content]);
  }
  const hardening = describeHardening(store.programs.get(row));
  if (hardening !== null) {
    facts.push(['Hardening', hardening]);
  }
  const target = store.targets.get(row);
  if (target !== undefined) {
    facts.push(['Points to', displayName(target, MAX_PATH)]);
  }
  if (isDir) {
    facts.push(['Contains', `${formatCount(layout.entries[row] ?? 0)} files and folders`]);
  } else {
    facts.push(
      ['Size', formatSize(store.sizes[row] ?? 0)],
      ['On disk', formatSize(store.allocated[row] ?? 0)],
    );
    const others = layout.houseOf(row).length - 1;
    if (others > 0) {
      const files = others === 1 ? 'another file' : `${String(others)} other files`;
      facts.push(['House', `shared with ${files} of this kind and size`]);
    }
  }
  facts.push(
    ['Permissions', `${permissions(mode)} (${(mode & 0o7777).toString(8).padStart(4, '0')})`],
    ['Owner', formatId(uid, userName(known, uid))],
    ['Group', formatId(gid, groupName(known, gid))],
    ['Modified', formatTime((store.mtimes[row] ?? 0) * 1000)],
    ['Inode', String(store.inodes[row])],
  );
  if (!isDir) {
    facts.push(['Names', `${formatCount(store.links[row] ?? 0)} (hard links)`]);
  }
  const mount = mountAt(mounts, path);
  if (mount !== undefined) {
    const access = mount.readOnly ? ', read-only' : '';
    facts.push([
      'Filesystem',
      `${displayName(mount.fsType)} on ${displayName(mount.point)}${access}`,
    ]);
    const usage = formatUsage(mount.total, mount.free, mount.available);
    if (usage !== null) {
      facts.push(['Disk space', usage]);
    }
  }
  const crash = crashOf(known, path);
  if (crash !== null) {
    facts.push(['Crashed', describeCrash(crash)]);
  }
  for (const { key, value } of known.facts('file locks', path)) {
    if (key !== 'kind') {
      const what = key === 'waiting' ? 'Waiting for a lock' : `L${key.slice(1)}`;
      facts.push([what, `process ${displayName(String(value), 200)}`]);
    }
  }
  const granted = store.capabilities.get(row);
  if (granted !== undefined) {
    facts.push(...describeCapabilities(granted));
  }
  const label = store.labelOf(row);
  if (label !== '') {
    facts.push(['SELinux label', displayName(label, MAX_PATH)]);
  }
  const acl = store.acls.get(row);
  const nameOf = (tag: AclTag, id: number) =>
    formatId(id, tag === AclTag.User ? userName(known, id) : groupName(known, id));
  if (acl !== undefined && acl.access.length > 0) {
    facts.push(['ACL', describeAcl(acl.access, nameOf)]);
  }
  if (acl !== undefined && acl.defaults.length > 0) {
    facts.push(['ACL for new files', describeAcl(acl.defaults, nameOf)]);
  }
  const xattrs = store.xattrs.get(row);
  if (xattrs !== undefined) {
    facts.push(['Other attributes', xattrs.map((name) => displayName(name, 200)).join(', ')]);
  }
  for (const remark of remarks(mode, store.attrs[row] ?? 0, isDir, mount?.fsReadOnly ?? false)) {
    facts.push(['Note', remark]);
  }
  if (isSparse(store, row)) {
    const holes = (store.sizes[row] ?? 0) - (store.allocated[row] ?? 0);
    facts.push(['Note', `Sparse: ${formatSize(holes)} of it are holes, which take no space.`]);
  }
  return facts;
}

/** Facts that come first and need no label, by what they answer. The first one that is there counts. */
const NOW = ['Now', 'Size', 'Contains', 'Load'];
const ABOUT = ['What', 'Path', 'Program'];
/** Never hidden among the others. */
const WARNINGS = new Set(['Note', 'Crashed', 'Ended for lack of memory', 'Waiting for a lock']);
/** So many facts are shown at once. */
const FEW = 5;

export interface Card {
  /** The most important value. */
  readonly now: string;
  /** What it is, or where. */
  readonly about: string;
  readonly few: readonly [string, string][];
  /** Only shown when somebody asks for them. */
  readonly others: readonly [string, string][];
}

/** Sorts facts by how much they matter, so that a card starts with little text. */
export function arrange(facts: readonly [string, string][]): Card {
  const first = (labels: readonly string[]) =>
    labels.flatMap((label) => facts.filter(([name]) => name === label).slice(0, 1))[0];
  const [now, about] = [first(NOW), first(ABOUT)];
  const rest = facts.filter((fact) => fact !== now && fact !== about);
  const warnings = rest.filter(([label]) => WARNINGS.has(label));
  const others = rest.filter(([label]) => !WARNINGS.has(label));
  // A button for a single line would be as long as the line.
  const few = others.length <= FEW + 1 ? others.length : FEW;
  return {
    now: now?.[1] ?? '',
    about: about?.[1] ?? '',
    few: [...warnings, ...others.slice(0, few)],
    others: others.slice(few),
  };
}

function showFacts(list: HTMLElement, facts: readonly [string, string][]): void {
  list.replaceChildren(
    ...facts.flatMap(([label, text]) => {
      const term = document.createElement('dt');
      term.textContent = label;
      const value = document.createElement('dd');
      value.textContent = text;
      return [term, value];
    }),
  );
}

/** The card with everything known about the selected building. */
export class Inspector {
  private shown = '';

  constructor(
    private readonly panel: HTMLElement,
    private readonly parts: {
      readonly title: HTMLElement;
      readonly now: HTMLElement;
      readonly about: HTMLElement;
      readonly few: HTMLElement;
      readonly more: HTMLDetailsElement;
      readonly moreTitle: HTMLElement;
      readonly others: HTMLElement;
    },
  ) {}

  hide(): void {
    this.panel.hidden = true;
  }

  show(title: string, facts: readonly [string, string][]): void {
    this.panel.hidden = false;
    const key = JSON.stringify([title, facts]);
    if (key === this.shown) {
      return; // leaves alone what the user may be selecting to copy
    }
    this.shown = key;
    const card = arrange(facts);
    const { parts } = this;
    parts.title.textContent = title;
    parts.now.textContent = card.now;
    parts.about.textContent = card.about;
    showFacts(parts.few, card.few);
    parts.more.hidden = card.others.length === 0;
    parts.moreTitle.textContent = `${String(card.others.length)} more facts`;
    showFacts(parts.others, card.others);
  }
}
