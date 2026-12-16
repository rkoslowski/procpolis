import { displayName } from '../sanitize/name';
import { mountTree, type Mount } from '../store/mounts';
import { formatUsage } from './format';

/** Every mounted filesystem, indented below the one it stands on, with its free space. */
export function showMounts(title: HTMLElement, list: HTMLElement, mounts: readonly Mount[]): void {
  title.textContent = `Mounts (${String(mounts.length)})`;
  list.replaceChildren(
    ...mountTree(mounts).map(({ mount, depth }) => {
      const point = document.createElement('span');
      point.textContent = displayName(mount.point, 120);
      const detail = document.createElement('small');
      const from = mount.root === '/' ? mount.source : `${mount.source}[${mount.root}]`;
      const access = mount.readOnly ? ' · read-only' : '';
      detail.textContent = `${displayName(mount.fsType)}${access} · ${displayName(from, 120)}`;
      const item = document.createElement('li');
      item.style.paddingLeft = `${String(Math.min(depth, 12) * 12)}px`;
      item.title = displayName(mount.options, 200);
      item.append(point, detail);
      const usage = formatUsage(mount.total, mount.free, mount.available);
      if (usage !== null) {
        const space = document.createElement('small');
        space.textContent = usage;
        item.append(space);
      }
      return item;
    }),
  );
}
