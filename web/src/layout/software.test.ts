import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { ProcessStore } from '../store/processes';
import { facts, process } from '../store/testing';
import { neighbors } from '../ui/places';
import { planQuarters } from './civic';
import { placeQuarters } from './civic-layout';
import type { Building } from './quarter';

const APP = 'app/org.example.Notes/x86_64/stable';
const RUNTIME = 'runtime/org.example.Platform/x86_64/1';
const OLD = 'runtime/org.example.Platform/x86_64/0';

function example(): FactStore {
  const store = new FactStore();
  store.apply([
    facts('installed apps', {
      [APP]: {
        ...{ id: 'org.example.Notes', kind: 'app', name: 'Notes', version: '3.2', user: 0 },
        ...{ runtime: 'org.example.Platform 1', shared: 'network' },
        ...{ 'disk space': 3e8, 'only this': 1e8 },
      },
      // The same app once more, for one user, and not counted yet.
      [`1000:${APP}`]: {
        ...{ id: 'org.example.Notes', kind: 'app', name: 'Notes', user: 1000 },
        runtime: 'org.example.Platform 1',
      },
      [RUNTIME]: {
        ...{ id: 'org.example.Platform', kind: 'runtime', branch: '1', user: 0 },
        ...{ 'disk space': 1e9, 'only this': 1e9 },
      },
      [OLD]: { id: 'org.example.Platform', kind: 'runtime', branch: '0', user: 0 },
      'runtime/org.gone.Codec/x86_64/2': {
        ...{ id: 'org.gone.Codec', kind: 'add-on', branch: '2' },
        'made for': 'app/org.gone.App/x86_64/2',
      },
    }),
    facts('container images', {
      '1000:a1': {
        ...{ id: 'a1', names: 'example.org/group/web:1, web:latest', user: 1000, layers: 3 },
        ...{ containers: 'web, old', 'disk space': 2e8, 'only this': 5e7 },
      },
      '1000:b2': { id: 'b2', user: 1000, layers: 1, 'disk space': 1e8, 'only this': 0 },
    }),
    facts('software folders', {
      '/var/lib/flatpak': { kind: 'Flatpak', user: 0, 'disk space': 1.2e9, 'in no app': 1e8 },
      '/var/lib/containers/storage': { kind: 'container images', user: 0, readable: 'no' },
      '/home/me/storage': {
        ...{ kind: 'container images', user: 1000, 'disk space': 2.5e8 },
        'folders not counted': 2,
      },
    }),
    facts('users', { me: { id: 1000 } }),
    facts('flatpak apps', { 'org.example.Notes': { user: 0 } }),
    facts('containers', {
      c1: { kind: 'container', name: 'web', user: 1000, 'image ID': 'a1' },
      c2: { kind: 'container', name: 'other', user: 0, 'image ID': 'a1' },
    }),
  ]);
  return store;
}

function people(): ProcessStore {
  const store = new ProcessStore();
  store.apply(
    [
      process(7, { cgroup: '/user.slice/app-flatpak-org.example.Notes-1.scope' }),
      process(8, { cgroup: '/user.slice/libpod-c1.scope' }),
    ],
    null,
    null,
    [],
  );
  return store;
}

const planOf = (store: FactStore) => planQuarters(store, new Map(), people());
const quarterIn = (store: FactStore, name: string) =>
  planOf(store).find((quarter) => quarter.name === name);
const software = (store: FactStore) => quarterIn(store, 'Apps');
/** Everything in this quarter and at the container terminal. */
const all = (store: FactStore): Map<string, Building> =>
  new Map(
    [software(store), quarterIn(store, 'Container terminal')]
      .flatMap((quarter) => quarter?.sections ?? [])
      .flatMap(({ buildings }) => buildings.map((b) => [b.id, b])),
  );

describe('the quarter Apps', () => {
  it('has a building for everything that is installed, as high as the disk space it uses', () => {
    const quarter = software(example());
    expect(quarter?.sections.map(({ name, buildings }) => [name, buildings.length])).toEqual([
      ['Installed apps', 2],
      ['Runtimes', 2],
      ['Add-ons', 1],
      ['Repositories', 1],
    ]);
    const terminal = quarterIn(example(), 'Container terminal');
    expect(terminal?.sections.map(({ name, buildings }) => [name, buildings.length])).toEqual([
      ['Containers', 2],
      ['Flatpak apps', 1],
      ['Container images', 2],
      ['Image storage', 2],
    ]);
    expect(terminal?.summary).toBe('2 containers, 1 running Flatpak app, 2 images');
    const buildings = all(example());
    const height = (id: string) => buildings.get(id)?.height ?? 0;
    expect(height(`installed apps/${RUNTIME}`)).toBeGreaterThan(height(`installed apps/${APP}`));
    expect(height('container images/1000:a1')).toBeLessThan(height(`installed apps/${APP}`));
  });

  it('counts everything once in the total', () => {
    // What the folders take, not the sum of what is in them.
    expect(software(example())?.summary).toBe('1.1 GiB: 2 Flatpak apps, 2 runtimes');
    const [mine] = (quarterIn(example(), 'Container terminal')?.sections ?? []).flatMap(
      ({ name, buildings }) => (name === 'Image storage' ? buildings : []),
    );
    expect(mine?.name).toBe('Image storage of me'); // the largest first
    expect(mine?.label).toBe('238.4 MiB of images');
  });

  it('says that it is still counting', () => {
    const store = example();
    store.apply([facts('software folders', { '/var/lib/flatpak': { kind: 'Flatpak', user: 0 } })]);
    expect(software(store)?.summary).toMatch(/^being counted: /);
    expect(all(store).get(`installed apps/1000:${APP}`)?.summary).toBe('being counted');
  });

  it('has lights on where something runs, and in the runtime below it', () => {
    const buildings = all(example());
    const lit = [...buildings.values()].filter(
      ({ id, people: who = [] }) => who.length > 0 && !/^(containers|flatpak)\//.test(id),
    );
    expect(lit.map(({ id, people: who }) => [id, who])).toEqual([
      [`installed apps/${APP}`, [7]],
      [`installed apps/${RUNTIME}`, [7]],
      ['container images/1000:a1', [8]],
    ]);
  });

  it('says on its label how much could go', () => {
    const label = (store: FactStore) =>
      software(store)?.sections.find(({ name }) => name === 'Installed apps')?.label;
    expect(label(example())).toBe('1 unused runtime'); // nobody has counted yet
    const runtime = { id: 'org.example.Platform', kind: 'runtime', branch: '0', user: 0 };
    const app = { id: 'org.example.Notes', kind: 'app', name: 'Notes' };
    const store = new FactStore();
    store.apply([facts('installed apps', { [APP]: app, [OLD]: { ...runtime, 'only this': 5e8 } })]);
    expect(label(store)).toBe('1 unused runtime, 476.8 MiB');
  });

  it('says what nobody needs', () => {
    const buildings = all(example());
    expect(buildings.get(`installed apps/${OLD}`)?.shade).toBe('quiet');
    expect(buildings.get(`installed apps/${OLD}`)?.about).toContain('flatpak uninstall --unused');
    expect(buildings.get(`installed apps/${RUNTIME}`)?.shade).toBe('plain');
    expect(buildings.get('container images/1000:b2')?.name).toBe('without a name (b2)');
    expect(buildings.get('container images/1000:b2')?.about).toContain('podman image prune');
    expect(buildings.get('container images/1000:a1')?.name).toBe('web:1');
  });

  it('says what an add-on was made for, and doesn’t call it unneeded', () => {
    const codec = all(example()).get('installed apps/runtime/org.gone.Codec/x86_64/2');
    expect(codec?.shade).toBe('plain');
    expect(codec?.about).toContain('made for org.gone.App/x86_64/2, which is not installed');
  });

  it('says what could not be read or counted', () => {
    const buildings = all(example());
    const system = buildings.get('software folders//var/lib/containers/storage');
    expect(system?.summary).toBe('readable only by root');
    const mine = buildings.get('software folders//home/me/storage');
    expect(mine?.name).toBe('Image storage of me');
    expect(mine?.about).toContain('2 folders could not be entered');
    expect(mine?.about).toContain('Added up one by one');
  });

  it('leads from what runs to what it was started from, and back', () => {
    const plan = placeQuarters(planOf(example()));
    const from = (id: string): (string | null)[] => {
      const place = plan.places.find((one) => one.id === id);
      return place === undefined ? [] : neighbors(plan, place).map((item) => item.id);
    };
    expect(from(`installed apps/${APP}`)).toContain('flatpak/org.example.Notes');
    expect(from(`installed apps/${APP}`)).toContain(`installed apps/${RUNTIME}`);
    expect(from(`installed apps/${RUNTIME}`)).toContain(`installed apps/${APP}`);
    expect(from('flatpak/org.example.Notes')).toContain(`installed apps/${APP}`);
    expect(from('container images/1000:a1')).toContain('containers/c1');
    expect(from('containers/c1')).toContain('container images/1000:a1');
    // Root has images of its own: the same ID there is not this one.
    expect(from('containers/c2')).not.toContain('container images/1000:a1');
  });

  it('is not there without anything installed', () => {
    expect(software(new FactStore())).toBeUndefined();
  });
});
