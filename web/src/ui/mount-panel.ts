import { displayName } from '../sanitize/name';
import { mountTree, type Mount } from '../store/mounts';

/** Every mounted filesystem, indented below the one it stands on. */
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
      return item;
    }),
  );
}
