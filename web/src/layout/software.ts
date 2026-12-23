import { compoundIdOf } from '../store/compounds';
import { reachOfApp } from '../store/flatpaks';
import {
  installed,
  INSTALLED,
  installedId,
  runningApps,
  runtimeOf,
  softwareFolders,
  type Installed,
} from '../store/installed';
import type { ProcessStore } from '../store/processes';
import type { FactStore } from '../store/facts';
import { formatSize } from '../ui/format';
import { count, describeSpace, heightOf, sizeOf, storages, totalOf } from './disk-space';
import { building, type Building, type Desk, type Quarter } from './quarter';

// What is installed apart from the system (ADR 0034): a building per Flatpak app and runtime,
// as high as the disk space it uses. Those that run also have a compound in the container terminal, and lead to it. Pure TypeScript, no DOM and no Three.js.

/** The processes of every compound, and which buildings of this quarter they light up. */
interface Running {
  /** Processes by the item of an installed app. */
  readonly apps: ReadonlyMap<string, readonly number[]>;
  /** The compound of an installed app that runs. */
  readonly compounds: ReadonlyMap<string, string>;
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
  return { apps, compounds };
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

export function softwareQuarter(desk: Desk, processes: ProcessStore): Quarter {
  const { store } = desk;
  const all = installed(store);
  const folders = softwareFolders(store).filter(({ holds }) => holds === 'Flatpak');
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
  const unused = of('runtime').filter(({ item }) => !users.has(item));
  const freed = unused.reduce((sum, { space }) => sum + (space.alone ?? 0), 0);
  return {
    name: 'Apps',
    about:
      'What is installed apart from the system: Flatpak apps with the runtimes they need. The higher a tower, the more disk space its app takes. What runs has lights on, and is a parcel at the container terminal as well.',
    summary: `${sizeOf(totalOf(folders))}: ${count(apps.length, 'Flatpak app')}, ${count(runtimes.length, 'runtime')}`,
    sections: [
      {
        name: 'Installed apps',
        ...(unused.length > 0 && {
          label: `${count(unused.length, 'unused runtime')}${freed > 0 ? `, ${formatSize(freed)}` : ''}`,
        }),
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
        buildings: storages(desk, folders, ({ user }) =>
          all.filter((one) => (one.user ?? 0) === user).map(({ space }) => space),
        ),
      },
    ],
  };
}
