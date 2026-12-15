import type { CityLayout } from '../layout/treemap';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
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
import { formatCount, formatSize, formatTime } from './format';

const MAX_PATH = 400;

/** What is special about an entity, in plain words. */
function remarks(mode: number, attrs: number, isDir: boolean): string[] {
  const result: string[] = [];
  if (attrs & FsAttrs.Unreadable) {
    result.push('You may not look inside, so its contents are unknown.');
  }
  if (attrs & FsAttrs.MountPoint) {
    result.push('Another filesystem is mounted here. The city does not include it.');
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

/** All facts about one row, as label and text. The texts are safe to display. */
export function inspect(
  store: FsStore,
  layout: CityLayout,
  mounts: readonly Mount[],
  row: number,
): [string, string][] {
  const mode = store.modes[row] ?? 0;
  const isDir = store.kinds[row] === EntityKind.Dir;
  const path = store.pathOf(row);
  const facts: [string, string][] = [
    ['Path', displayName(path, MAX_PATH)],
    ['Type', typeName(mode)],
  ];
  if (isDir) {
    facts.push(['Contains', `${formatCount(layout.entries[row] ?? 0)} files and folders`]);
  } else {
    facts.push(
      ['Size', formatSize(store.sizes[row] ?? 0)],
      ['On disk', formatSize(store.allocated[row] ?? 0)],
    );
  }
  facts.push(
    ['Permissions', `${permissions(mode)} (${(mode & 0o7777).toString(8).padStart(4, '0')})`],
    ['Owner', `user ${String(store.uids[row])}, group ${String(store.gids[row])}`],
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
  }
  for (const remark of remarks(mode, store.attrs[row] ?? 0, isDir)) {
    facts.push(['Note', remark]);
  }
  return facts;
}

/** The panel with everything known about the selected building. */
export class Inspector {
  private shown = '';

  constructor(
    private readonly panel: HTMLElement,
    private readonly title: HTMLElement,
    private readonly facts: HTMLElement,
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
    this.title.textContent = title;
    this.facts.replaceChildren(
      ...facts.flatMap(([label, text]) => {
        const term = document.createElement('dt');
        term.textContent = label;
        const value = document.createElement('dd');
        value.textContent = text;
        return [term, value];
      }),
    );
  }
}
