import { describe, expect, it } from 'vitest';

import { compoundIdOf, compoundOf } from './compounds';
import { FactStore } from './facts';
import { flatpakById, flatpakOf, reachOfApp, type FlatpakApp } from './flatpaks';
import { facts } from './testing';

const plain: FlatpakApp = {
  id: 'org.example.App',
  runtime: '',
  user: 1000,
  shared: [],
  sockets: ['wayland', 'fallback-x11'],
  devices: ['dri'],
  files: ['xdg-download'],
  sessionBus: [],
  systemBus: [],
};

it('finds the app of a process in its control group', () => {
  expect(flatpakOf('/user.slice/app.slice/app-flatpak-org.example.App-123.scope')).toBe(
    'org.example.App',
  );
  expect(flatpakOf('/app.slice/app-flatpak-org.example.my\\x2dapp-1.scope/sub')).toBe(
    'org.example.my-app',
  );
  expect(flatpakOf('/app.slice/flatpak-session-helper.service')).toBeNull();
  expect(compoundIdOf('/app.slice/app-flatpak-org.example.App-1.scope')).toBe(
    'flatpak/org.example.App',
  );
  expect(compoundIdOf('/machine.slice/libpod-ab12.scope/container')).toBe('containers/ab12');
  expect(compoundIdOf('/system.slice/sshd.service')).toBeNull();
});

it('turns the facts into an app', () => {
  const store = new FactStore();
  store.apply([
    facts('flatpak apps', {
      'org.example.App': {
        runtime: 'org.freedesktop.Platform 26.08',
        user: 1000,
        files: 'home, /media',
      },
    }),
  ]);
  expect(flatpakById(store, 'org.example.App')).toEqual({
    ...plain,
    runtime: 'org.freedesktop.Platform 26.08',
    sockets: [],
    devices: [],
    files: ['home', '/media'],
  });
  expect(flatpakById(store, 'org.example.Gone')).toBeNull();
  const { title, reach } =
    compoundOf('/app.slice/app-flatpak-org.example.App-1.scope', store) ?? {};
  expect(title).toBe('Flatpak app org.example.App');
  expect(reach?.escapes.join()).toContain('home folder');
});

describe('what an app may reach', () => {
  it('is nothing for an app that keeps to its sandbox', () => {
    expect(reachOfApp(plain)).toEqual({ escapes: [], shares: [] });
  });

  it.each<[string, Partial<FlatpakApp>]>([
    ['every file', { files: ['host'] }],
    ['/etc', { files: ['host-etc'] }],
    ['next login', { files: ['home'] }],
    ['next login', { files: ['~:create'] }],
    ['start any program', { sessionBus: ['org.freedesktop.Flatpak'] }],
    ['unfiltered', { sockets: ['session-bus'] }],
  ])('includes a way out: %s', (words, values) => {
    const { escapes } = reachOfApp({ ...plain, ...values });
    expect(escapes).toHaveLength(1);
    expect(escapes.join()).toContain(words);
  });

  it('includes what it shares, which is no way out by itself', () => {
    const { escapes, shares } = reachOfApp({
      ...plain,
      shared: ['network', 'ipc'],
      sockets: ['x11', 'ssh-auth', 'system-bus'],
      devices: ['all'],
      files: ['home:ro'],
      sessionBus: ['org.freedesktop.secrets'],
    });
    expect(escapes).toEqual([]);
    expect(shares).toHaveLength(7);
    for (const words of [
      'read the home',
      'network',
      'every device',
      'X11',
      'SSH',
      'keyring',
      'system bus',
    ]) {
      expect(shares.join()).toContain(words);
    }
  });
});
