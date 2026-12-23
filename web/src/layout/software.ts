import { compoundIdOf } from '../store/compounds';
import { CONTAINERS } from '../store/containers';
import { reachOfApp } from '../store/flatpaks';
import {
  CONTAINER_IMAGES,
  containerImages,
  imageId,
  imageOfContainer,
  installed,
  INSTALLED,
  installedId,
  runningApps,
  runtimeOf,
  SOFTWARE_FOLDERS,
  softwareFolders,
  type ContainerImage,
  type Installed,
  type SoftwareFolder,
  type Space,
} from '../store/installed';
import type { ProcessStore } from '../store/processes';
import type { FactStore } from '../store/facts';
import { formatSize } from '../ui/format';
import { building, logarithmic, type Building, type Desk, type Quarter } from './quarter';

// What is installed apart from the system (ADR 0034): a building per Flatpak app, runtime and
// container image, as high as the disk space it uses. Those that run also have a compound, and lead to
// it. Pure TypeScript, no DOM and no Three.js.

const MEGABYTE = 1e6;
/** What a height of 1 means: 10 GB. A tenth of that is a quarter of the way down, and so on. */
const LARGEST = 1e4;
const COUNTING = 'being counted';

const heightOf = (bytes: number | null): number =>
  bytes === null ? 0.04 : 0.04 + 0.96 * logarithmic(bytes / MEGABYTE, LARGEST);

const sizeOf = (bytes: number | null): string => (bytes === null ? COUNTING : formatSize(bytes));

const count = (n: number, one: string, more = `${one}s`): string =>
  `${String(n)} ${n === 1 ? one : more}`;

/** What of its space is shared, in a sentence. */
function describeSpace({ all, alone }: Space, others: string): string {
  if (all === null || alone === null) {
    return 'Its disk space is still being counted.';
  }
  return all === alone
    ? `It uses ${formatSize(all)}, and nothing of that is shared.`
    : `It uses ${formatSize(all)}. Only ${formatSize(alone)} of that is its own, which is what removing it would free: ${others} use the rest too.`;
}

/** The processes of every compound, and which buildings of this quarter they light up. */
interface Running {
  /** Processes by the item of an installed app. */
  readonly apps: ReadonlyMap<string, readonly number[]>;
  /** The compound of an installed app that runs. */
  readonly compounds: ReadonlyMap<string, string>;
  /** Processes and compounds by the item of an image. */
  readonly images: ReadonlyMap<string, { readonly people: number[]; readonly links: string[] }>;
}

function whatRuns(store: FactStore, processes: ProcessStore, all: readonly Installed[]): Running {
  const members = new Map<string, number[]>();
  for (const { id, cgroup } of processes.byId.values()) {
    const compound = compoundIdOf(cgroup);
    if (compound !== null) {
      members.set(compound, [...(members.get(compound) ?? []), id]);
    }
  }
  const apps = new Map<string, readonly number[]>();
  const compounds = new Map<string, string>();
  for (const [id, item] of runningApps(store, all)) {
    apps.set(item, members.get(`flatpak/${id}`) ?? []);
    compounds.set(item, `flatpak/${id}`);
  }
  const images = new Map<string, { people: number[]; links: string[] }>();
  for (const container of store.items(CONTAINERS)) {
    const item = imageOfContainer(store, container);
    if (item !== null) {
      const from = images.get(item) ?? { people: [], links: [] };
      from.people.push(...(members.get(`containers/${container}`) ?? []));
      from.links.push(`containers/${container}`);
      images.set(item, from);
    }
  }
  return { apps, compounds, images };
}

const KINDS: Readonly<Record<string, string>> = {
  app: 'A Flatpak app. Its height is the disk space it uses, together with its add-ons, such as translations.',
  runtime:
    'A runtime: the libraries that Flatpak apps are built on. It is installed once, however many apps need it, so it doesn’t have to be in each of them.',
  'add-on':
    'An add-on, such as a codec, a driver or a theme, that belongs to no single app or runtime here. Several may use it.',
};

/** What an app may do outside its sandbox, as it was installed. */
function describePermissions(app: Installed): string {
  const { escapes, shares } = reachOfApp(app);
  const all = [...escapes, ...shares];
  return all.length === 0
    ? ' It asks for nothing outside its sandbox that would matter here.'
    : ` What it may do outside its sandbox, before anything that you changed: ${all.join('; ')}.`;
}

function app(desk: Desk, one: Installed, all: readonly Installed[], running: Running): Building {
  const people = running.apps.get(one.item) ?? [];
  const compound = running.compounds.get(one.item);
  const runtime = runtimeOf(all, one);
  return building({
    id: installedId(one.item),
    name: one.name || one.id,
    height: heightOf(one.space.all),
    summary: [sizeOf(one.space.all), one.version, compound === undefined ? '' : 'running']
      .filter(Boolean)
      .join(', '),
    about: `${KINDS.app ?? ''} ${describeSpace(one.space, 'other apps and runtimes')}${describePermissions(one)}`,
    facts: desk.take(INSTALLED, one.item),
    people,
    links: [
      ...(compound === undefined ? [] : [compound]),
      ...(runtime === null ? [] : [installedId(runtime.item)]),
    ],
  });
}

function runtime(desk: Desk, one: Installed, users: readonly Installed[], run: Running): Building {
  const isUsed = users.length > 0;
  return building({
    id: installedId(one.item),
    name: `${one.id} ${one.branch}`,
    height: heightOf(one.space.all),
    shade: isUsed ? 'plain' : 'quiet',
    summary: `${sizeOf(one.space.all)}, ${isUsed ? `for ${count(users.length, 'app')}` : 'no app is built on it'}`,
    about: `${KINDS.runtime ?? ''} ${describeSpace(one.space, 'apps and other runtimes')}${
      isUsed
        ? ''
        : ' No installed app is built on it. `flatpak uninstall --unused` lists what can go.'
    }`,
    facts: desk.take(INSTALLED, one.item),
    // Whoever runs one of its apps runs its libraries.
    people: users.flatMap(({ item }) => run.apps.get(item) ?? []),
    links: users.map(({ item }) => installedId(item)),
  });
}

function addOn(desk: Desk, one: Installed): Building {
  return building({
    id: installedId(one.item),
    name: `${one.id} ${one.branch}`,
    height: heightOf(one.space.all),
    summary: sizeOf(one.space.all),
    about: `${KINDS['add-on'] ?? ''}${
      one.madeFor === ''
        ? ''
        : ` It was made for ${one.madeFor.replace(/^[^/]*\//, '')}, which is not installed.`
    } ${describeSpace(one.space, 'apps and runtimes')}`,
    facts: desk.take(INSTALLED, one.item),
  });
}

function image(desk: Desk, one: ContainerImage, running: Running): Building {
  const { people = [], links = [] } = running.images.get(one.item) ?? {};
  const [name] = one.names;
  const isUsed = one.containers.length > 0;
  return building({
    id: imageId(one.item),
    // "registry.example.org/group/name:tag": the end says what it is.
    name:
      name === undefined ? `without a name (${one.id.slice(0, 12)})` : name.replace(/^.*\//, ''),
    height: heightOf(one.space.all),
    shade: name === undefined ? 'quiet' : 'plain',
    summary: [
      sizeOf(one.space.all),
      count(one.layers, 'layer'),
      isUsed ? count(one.containers.length, 'container') : '',
    ]
      .filter(Boolean)
      .join(', '),
    about: [
      'A container image: the files that a container starts with. It is made of layers, each with what one step of its making changed, and images that begin with the same steps share those layers.',
      describeSpace(one.space, 'other images'),
      name === undefined
        ? `It has no name: a newer image took it, or it was only a step on the way to another one.${isUsed ? '' : ' `podman image prune` offers to remove such images.'}`
        : '',
      isUsed ? 'Containers made from it are listed below, whether they run or not.' : '',
    ]
      .filter(Boolean)
      .join(' '),
    facts: desk.take(CONTAINER_IMAGES, one.item),
    people,
    links,
  });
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

export function softwareQuarter(desk: Desk, processes: ProcessStore): Quarter {
  const { store } = desk;
  const all = installed(store);
  const images = containerImages(store);
  const folders = softwareFolders(store);
  const running = whatRuns(store, processes, all);
  const users = new Map<string, Installed[]>();
  for (const one of all.filter(({ kind }) => kind === 'app')) {
    const needs = runtimeOf(all, one)?.item;
    if (needs !== undefined) {
      users.set(needs, [...(users.get(needs) ?? []), one]);
    }
  }
  const of = (kind: string) => all.filter((one) => one.kind === kind);
  const apps = of('app').map((one) => app(desk, one, all, running));
  const runtimes = of('runtime').map((one) =>
    runtime(desk, one, users.get(one.item) ?? [], running),
  );
  // Everything once, as it is on the disk: the sum of all heights would be more.
  const readable = folders.filter(({ isReadable }) => isReadable);
  const total = readable.some((one) => one.all === null)
    ? null
    : readable.reduce((sum, one) => sum + (one.all ?? 0), 0);
  const storages = (holds: SoftwareFolder['holds']): Building[] =>
    folders
      .filter((one) => one.holds === holds)
      .map((one) =>
        folder(
          desk,
          one,
          (holds === 'Flatpak' ? all : images)
            .filter(({ user }) => (user ?? 0) === one.user)
            .map(({ space }) => space),
        ),
      );
  return {
    name: 'Software',
    about:
      'What is installed apart from the system: Flatpak apps with the runtimes they need, and container images. The higher, the more disk space. What runs has lights on, and a compound as well.',
    summary: `${sizeOf(total)}: ${count(apps.length, 'Flatpak app')}, ${count(runtimes.length, 'runtime')}, ${count(images.length, 'container image')}`,
    sections: [
      {
        name: 'Apps',
        about:
          'Flatpak apps, whether they run or not. Read from the folders in which Flatpak installs them, for the system and for each user.',
        buildings: apps,
      },
      {
        name: 'Runtimes',
        about:
          'The libraries that Flatpak apps are built on. An app names the one that it needs, and several apps share it.',
        buildings: runtimes,
      },
      {
        name: 'Add-ons',
        about:
          'Add-ons that belong to no single app or runtime here, such as themes. All others are part of what they extend.',
        buildings: of('add-on').map((one) => addOn(desk, one)),
      },
      {
        name: 'Repositories',
        about: 'Where Flatpak keeps the files of all apps and runtimes, each of them once.',
        buildings: storages('Flatpak'),
      },
      {
        name: 'Container images',
        about:
          'The images from which Podman, toolbox and distrobox make containers. Those of Docker are not read.',
        buildings: images.map((one) => image(desk, one, running)),
      },
      {
        name: 'Image storage',
        about: 'Where Podman keeps the layers of all images, each of them once.',
        buildings: storages('images'),
      },
    ],
  };
}
