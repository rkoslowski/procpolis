import { CONTAINERS } from './containers';
import type { FactStore } from './facts';
import { FLATPAK_APPS, readFlatpak, type FlatpakApp } from './flatpaks';

// What Flatpak and Podman keep on the disk (ADR 0034): apps, runtimes and container images, and how
// much space each of them takes. The collector counts; who belongs together is found out here. Free
// of DOM and Three.js.

export const INSTALLED = 'installed apps';
export const CONTAINER_IMAGES = 'container images';
export const SOFTWARE_FOLDERS = 'software folders';

/** The building of an app, a runtime or an image, by its item in the facts. */
export const installedId = (item: string): string => `${INSTALLED}/${item}`;
export const imageId = (item: string): string => `${CONTAINER_IMAGES}/${item}`;

/** Bytes on the disk; null while they are being counted. */
export interface Space {
  /** Everything it uses, shared or not. */
  readonly all: number | null;
  /** What nothing else uses. */
  readonly alone: number | null;
}

/** Something installed with Flatpak, with what it is allowed to do. */
export interface Installed extends FlatpakApp {
  readonly item: string;
  /** "app", "runtime", or "add-on" for one that is not counted with what it extends. */
  readonly kind: string;
  /** What an add-on says it extends, such as "runtime/org.example.Platform/x86_64/1"; '' if nothing. */
  readonly madeFor: string;
  readonly name: string;
  readonly version: string;
  readonly branch: string;
  readonly space: Space;
}

export interface ContainerImage {
  readonly item: string;
  readonly id: string;
  /** Empty if a newer image took its name, or if it never had one. */
  readonly names: readonly string[];
  readonly user: number | null;
  readonly layers: number;
  /** The names of all containers made from it, running or not. */
  readonly containers: readonly string[];
  readonly space: Space;
}

/** A folder in which Flatpak or Podman keeps everything of one user, or of the system. */
export interface SoftwareFolder {
  readonly path: string;
  readonly holds: 'Flatpak' | 'images';
  readonly user: number;
  readonly isReadable: boolean;
  /** Every file once; null while it is being counted. */
  readonly all: number | null;
  /** What belongs to no installed app: Flatpak's own records and what is left of older versions. */
  readonly inNoApp: number | null;
  readonly notCounted: number;
}

const listOf = (text: string | null): string[] =>
  text === null || text === '' ? [] : text.split(', ');

const spaceOf = (store: FactStore, group: string, item: string): Space => ({
  all: store.number(group, item, 'disk space'),
  alone: store.number(group, item, 'only this'),
});

export function installed(store: FactStore): Installed[] {
  return store.items(INSTALLED).map((item) => {
    const text = (key: string) => store.text(INSTALLED, item, key) ?? '';
    return {
      ...readFlatpak(store, INSTALLED, item, text('id')),
      item,
      kind: text('kind'),
      madeFor: text('made for'),
      name: text('name'),
      version: text('version'),
      branch: text('branch'),
      space: spaceOf(store, INSTALLED, item),
    };
  });
}

export function containerImages(store: FactStore): ContainerImage[] {
  return store.items(CONTAINER_IMAGES).map((item) => ({
    item,
    id: store.text(CONTAINER_IMAGES, item, 'id') ?? '',
    names: listOf(store.text(CONTAINER_IMAGES, item, 'names')),
    user: store.number(CONTAINER_IMAGES, item, 'user'),
    layers: store.number(CONTAINER_IMAGES, item, 'layers') ?? 0,
    containers: listOf(store.text(CONTAINER_IMAGES, item, 'containers')),
    space: spaceOf(store, CONTAINER_IMAGES, item),
  }));
}

export function softwareFolders(store: FactStore): SoftwareFolder[] {
  return store.items(SOFTWARE_FOLDERS).map((path) => ({
    path,
    holds: store.text(SOFTWARE_FOLDERS, path, 'kind') === 'Flatpak' ? 'Flatpak' : 'images',
    user: store.number(SOFTWARE_FOLDERS, path, 'user') ?? 0,
    isReadable: store.text(SOFTWARE_FOLDERS, path, 'readable') !== 'no',
    all: store.number(SOFTWARE_FOLDERS, path, 'disk space'),
    inNoApp: store.number(SOFTWARE_FOLDERS, path, 'in no app'),
    notCounted: store.number(SOFTWARE_FOLDERS, path, 'folders not counted') ?? 0,
  }));
}

/** The one that somebody gets who asks for it: their own before that of the system, as in Flatpak. */
function nearest(found: readonly Installed[], user: number | null): Installed | null {
  return (
    found.find((one) => one.user === user) ?? found.find((one) => (one.user ?? 0) === 0) ?? null
  );
}

/** What a running app was started from; null if it isn't known. */
export function installedAppOf(
  all: readonly Installed[],
  id: string,
  user: number | null,
): Installed | null {
  return nearest(
    all.filter((one) => one.kind === 'app' && one.id === id),
    user,
  );
}

/** The runtime that an installed app needs; null if it isn't known. */
export function runtimeOf(all: readonly Installed[], app: Installed): Installed | null {
  return nearest(
    all.filter((one) => one.kind === 'runtime' && `${one.id} ${one.branch}` === app.runtime),
    app.user,
  );
}

/** The image that a running container was made from, as an item of the facts; null if unknown. */
export function imageOfContainer(store: FactStore, container: string): string | null {
  const id = store.text(CONTAINERS, container, 'image ID');
  if (id === null) {
    return null;
  }
  const user = store.number(CONTAINERS, container, 'user') ?? 0;
  const item = user === 0 ? id : `${String(user)}:${id}`;
  return store.facts(CONTAINER_IMAGES, item).length > 0 ? item : null;
}

/** The running apps, each with what it was started from. */
export function runningApps(store: FactStore, all: readonly Installed[]): Map<string, string> {
  return new Map(
    store.items(FLATPAK_APPS).flatMap((id) => {
      const found = installedAppOf(all, id, store.number(FLATPAK_APPS, id, 'user'));
      return found === null ? [] : [[id, found.item] as const];
    }),
  );
}
