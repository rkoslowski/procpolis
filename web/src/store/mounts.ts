/** One mounted filesystem. Display the texts only through sanitize/. */
export interface Mount {
  readonly id: number;
  readonly parent: number;
  /** Where it is mounted. */
  readonly point: string;
  /** The directory of the filesystem that is visible there. */
  readonly root: string;
  readonly fsType: string;
  readonly source: string;
  readonly options: string;
  /** This view of the filesystem, or all of it, is read-only. */
  readonly readOnly: boolean;
  /** The filesystem itself is, as an image is. */
  readonly fsReadOnly: boolean;
  /** Size in bytes. 0 if it has none, or if it is unknown. */
  readonly total: number;
  readonly free: number;
  /** What is left for users: `free` without the part that is reserved for root. */
  readonly available: number;
}

/** Whether both tables have the same filesystems in the same places. Free space may differ. */
export function samePlaces(a: readonly Mount[], b: readonly Mount[]): boolean {
  const place = (mount: Mount) =>
    JSON.stringify([mount.id, mount.point, mount.fsType, mount.fsReadOnly]);
  return a.length === b.length && a.every((mount, i) => place(mount) === place(b[i] ?? mount));
}

/** The mount that the absolute path `path` lies on. */
export function mountAt(mounts: readonly Mount[], path: string): Mount | undefined {
  let best: Mount | undefined;
  for (const mount of mounts) {
    const prefix = mount.point === '/' ? '/' : `${mount.point}/`;
    const contains = path === mount.point || path.startsWith(prefix);
    // >=, because a later mount on the same point hides the earlier one.
    if (contains && (best === undefined || mount.point.length >= best.point.length)) {
      best = mount;
    }
  }
  return best;
}

/** The mounts as a tree in reading order: each one is followed by those that stand on it. */
export function mountTree(mounts: readonly Mount[]): { mount: Mount; depth: number }[] {
  const ids = new Set(mounts.map((mount) => mount.id));
  const children = new Map<number, Mount[]>();
  const tops: Mount[] = [];
  for (const mount of mounts) {
    if (!ids.has(mount.parent) || mount.parent === mount.id) {
      tops.push(mount);
    } else {
      children.set(mount.parent, [...(children.get(mount.parent) ?? []), mount]);
    }
  }
  const order = (a: Mount, b: Mount) => (a.point < b.point ? -1 : a.point > b.point ? 1 : 0);
  // A stack, with the next one to visit on top. Mounts in a loop are never reached.
  const open = tops
    .sort(order)
    .reverse()
    .map((mount) => ({ mount, depth: 0 }));
  const result: { mount: Mount; depth: number }[] = [];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    result.push(next);
    const { depth } = next;
    const inner = (children.get(next.mount.id) ?? []).sort(order).reverse();
    open.push(...inner.map((mount) => ({ mount, depth: depth + 1 })));
  }
  return result;
}
