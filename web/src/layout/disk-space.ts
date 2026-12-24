import { SOFTWARE_FOLDERS, type SoftwareFolder, type Space } from '../store/installed';
import type { FactStore } from '../store/facts';
import { formatSize } from '../ui/format';
import { building, logarithmic, type Building, type Desk } from './quarter';

// What installed apps and container images say about the disk space they use (ADR 0034). Pure TypeScript, no DOM and no
// Three.js.

const MEGABYTE = 1e6;
/** What a height of 1 means: 10 GB. A tenth of that is a quarter of the way down, and so on. */
const LARGEST = 1e4;
export const COUNTING = 'being counted';

export const heightOf = (bytes: number | null): number =>
  bytes === null ? 0.04 : 0.04 + 0.96 * logarithmic(bytes / MEGABYTE, LARGEST);

export const sizeOf = (bytes: number | null): string =>
  bytes === null ? COUNTING : formatSize(bytes);

export const count = (n: number, one: string, more = `${one}s`): string =>
  `${String(n)} ${n === 1 ? one : more}`;

/** What of its space is shared, in a sentence. */
export function describeSpace({ all, alone }: Space, others: string): string {
  if (all === null || alone === null) {
    return 'Its disk space is still being counted.';
  }
  return all === alone
    ? `It uses ${formatSize(all)}, and nothing of that is shared.`
    : `It uses ${formatSize(all)}. Only ${formatSize(alone)} of that is its own, which is what removing it would free: ${others} use the rest too.`;
}

/** Whose folder it is. */
function ownerOf(store: FactStore, { user }: SoftwareFolder): string {
  const name = store.items('users').find((item) => store.number('users', item, 'id') === user);
  return user === 0 ? 'the system' : (name ?? `user ${String(user)}`);
}

/** The folder itself: what is in it apart from the things that have a building. */
function folder(desk: Desk, one: SoftwareFolder, spaces: readonly Space[]): Building {
  const isFlatpak = one.holds === 'Flatpak';
  const sum = spaces.reduce((all, space) => all + (space.all ?? 0), 0);
  const shown = isFlatpak ? one.inNoApp : one.all;
  return building({
    id: `${SOFTWARE_FOLDERS}/${one.path}`,
    name: `${isFlatpak ? 'Flatpak’s repository' : 'Image storage'} of ${ownerOf(desk.store, one)}`,
    height: heightOf(one.isReadable ? shown : null),
    shade: one.isReadable ? 'plain' : 'quiet',
    summary: !one.isReadable
      ? 'readable only by root'
      : shown === null || one.all === null
        ? COUNTING
        : isFlatpak
          ? `${formatSize(shown)} in no app, ${formatSize(one.all)} in all`
          : `${formatSize(one.all)} in all`,
    about: [
      isFlatpak
        ? 'Where Flatpak keeps the files of all its apps. An app is only a folder of further names (hard links) for these files, so nothing is there twice. The height is what belongs to no installed app: Flatpak’s own records, and what is left of older versions.'
        : 'Where Podman keeps all layers, each of them once. The height is the space of all images together.',
      one.isReadable ? '' : 'Its images belong to root, and the collector runs without its rights.',
      one.all === null || sum <= one.all
        ? ''
        : `Added up one by one, what is in it would take ${formatSize(sum)}.`,
      one.notCounted === 0
        ? ''
        : `${count(one.notCounted, 'folder')} could not be entered without the rights of root, so the real sizes are a little larger.`,
    ]
      .filter(Boolean)
      .join(' '),
    facts: desk.take(SOFTWARE_FOLDERS, one.path),
  });
}

/** All folders of one kind, the largest first. */
export function storages(
  desk: Desk,
  folders: readonly SoftwareFolder[],
  spacesOf: (one: SoftwareFolder) => readonly Space[],
): Building[] {
  return [...folders]
    .sort((a, b) => (b.all ?? 0) - (a.all ?? 0))
    .map((one) => folder(desk, one, spacesOf(one)));
}

/** Everything once, as it is on the disk: the sum of what is in the folders would be more. Null while it is counted. */
export function totalOf(folders: readonly SoftwareFolder[]): number | null {
  const readable = folders.filter(({ isReadable }) => isReadable);
  return readable.some(({ all }) => all === null)
    ? null
    : readable.reduce((sum, { all }) => sum + (all ?? 0), 0);
}
