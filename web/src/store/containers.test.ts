import { describe, expect, it } from 'vitest';

import {
  containerById,
  describeLayers,
  describeNetwork,
  describeUnit,
  containerOf,
  containers,
  homeFolderOf,
  parseFolders,
  reachOf,
  type Container,
} from './containers';
import { FactStore } from './facts';
import { facts } from './testing';

const ID = 'ab12';

const box: Container = {
  id: ID,
  name: 'box',
  kind: 'container',
  image: '',
  user: 1000,
  privileged: false,
  own: ['cgroup', 'ipc', 'mount', 'network', 'pid', 'user', 'uts'],
  joined: [],
  network: 'pasta',
  ports: '',
  layers: null,
  imageSize: null,
  unit: '',
  declaredIn: '',
  rootIs: 1,
  seccomp: true,
  hostFolders: [],
};

it('finds the container of a process in its control group', () => {
  expect(containerOf('/user.slice/user@1000.service/user.slice/libpod-ab12.scope/container')).toBe(
    ID,
  );
  expect(containerOf('/machine.slice/libpod-ab12.scope')).toBe(ID);
  expect(containerOf('/machine.slice/libpod-conmon-ab12.scope')).toBeNull(); // the watcher
  expect(containerOf('/system.slice/web.service/libpod-payload-ab12')).toBe(ID); // a Quadlet
  expect(containerOf('/system.slice/web.service/libpod-payload-ab12/init.scope')).toBe(ID);
  expect(containerOf('/system.slice/web.service/supervisor')).toBeNull();
  expect(containerOf('/system.slice/libpod-ab12')).toBeNull();
  expect(containerOf('/app.slice/app-flatpak-org.example.App-1.scope')).toBeNull();
  expect(containerOf('')).toBeNull();
});

it('reads the host folders, and nothing from lines it doesn’t understand', () => {
  expect(parseFolders('/ → /run/host/\n/etc/hosts → /etc/hosts (read-only)\nnonsense\n')).toEqual([
    { source: '/', destination: '/run/host/', readOnly: false },
    { source: '/etc/hosts', destination: '/etc/hosts', readOnly: true },
  ]);
  expect(parseFolders('')).toEqual([]);
});

it('turns the facts into containers', () => {
  const store = new FactStore();
  store.apply([
    facts('containers', {
      [ID]: {
        name: 'web',
        user: 1000,
        image: 'demo:1',
        kind: 'distrobox',
        privileged: 'yes',
        'own namespaces': 'mount, user',
        'root is host user': 1,
        seccomp: 'no',
        'host folders': '/home/demo → /home/demo\n',
      },
      cd34: { name: 'theirs', user: 0, kind: 'container' }, // its files couldn't be read
    }),
    facts('users', { demo: { id: 1000, home: '/home/demo' } }),
  ]);
  expect(containerById(store, ID)).toEqual({
    id: ID,
    name: 'web',
    kind: 'distrobox',
    image: 'demo:1',
    user: 1000,
    privileged: true,
    own: ['mount', 'user'],
    joined: [],
    network: '',
    ports: '',
    layers: null,
    imageSize: null,
    unit: '',
    declaredIn: '',
    rootIs: 1,
    seccomp: false,
    hostFolders: [{ source: '/home/demo', destination: '/home/demo', readOnly: false }],
  });
  expect(containers(store).map(({ own }) => own)).toEqual([['mount', 'user'], null]);
  expect(homeFolderOf(store, 1000)).toBe('/home/demo');
  expect(homeFolderOf(store, 7)).toBeNull();
});

it('says how a container reaches the network', () => {
  expect(describeNetwork({ ...box, ports: 'tcp 8080:80' })).toContain(
    'pasta, a program of the person',
  );
  expect(describeNetwork({ ...box, ports: 'tcp 8080:80' })).toContain(
    'Ports from the host: tcp 8080:80.',
  );
  expect(describeNetwork({ ...box, network: 'bridge' })).toContain('podman0');
  expect(describeNetwork({ ...box, network: 'none' })).toBe('It has no network.');
  expect(describeNetwork({ ...box, network: 'the host’s' })).toBe(''); // said with what it shares
});

it('says how a container’s files are made', () => {
  const size = (bytes: number) => `${String(bytes)} B`;
  expect(describeLayers({ ...box, layers: 3, imageSize: 1200 }, size)).toContain(
    '3 layers of the image (1200 B)',
  );
  expect(describeLayers(box, size)).toBe('');
});

it('says when systemd runs a container', () => {
  const quadlet = {
    ...box,
    unit: 'web.service',
    declaredIn: '/etc/containers/systemd/web.container',
  };
  expect(describeUnit(quadlet)).toContain(
    'Quadlet in /etc/containers/systemd/web.container: systemd runs it as the service web.service',
  );
  expect(describeUnit(box)).toBe('');
});

it('knows a pod from the host', () => {
  const pod = { ...box, own: ['mount', 'user'], joined: ['network', 'pid'] };
  expect(reachOf(pod, null).shares).toEqual([
    'it shares its network with another container, as in a pod',
    'it sees the processes of another container',
  ]);
});

describe('what a container can reach', () => {
  it('is nothing for a container that keeps to itself', () => {
    expect(reachOf(box, '/home/demo')).toEqual({ escapes: [], shares: [] });
  });

  it('includes the ways out of it', () => {
    const { escapes } = reachOf(
      {
        ...box,
        privileged: true,
        hostFolders: [
          { source: '/', destination: '/run/host', readOnly: false },
          { source: '/home', destination: '/home', readOnly: false },
        ],
      },
      '/home/demo',
    );
    expect(escapes).toHaveLength(3);
    expect(escapes.join()).toContain('privileged');
    expect(escapes.join()).toContain('whole file system');
    expect(escapes.join()).toContain('home folder');
  });

  it('knows that root is root only where root started it', () => {
    const rootful = { ...box, user: 0, own: ['mount', 'pid'], rootIs: null };
    expect(reachOf(rootful, null).escapes.join()).toContain('root of the host');
    expect(reachOf({ ...rootful, user: 1000 }, null).escapes).toEqual([]);
    expect(reachOf({ ...rootful, rootIs: 100000 }, null).escapes).toEqual([]);
  });

  it('includes what it shares, which is no way out by itself', () => {
    const { escapes, shares } = reachOf(
      {
        ...box,
        own: ['mount', 'user'],
        seccomp: false,
        hostFolders: [
          { source: '/', destination: '/run/host', readOnly: true },
          { source: '/run/user/1000', destination: '/run/user/1000', readOnly: false },
          { source: '/srv/data', destination: '/data', readOnly: false },
        ],
      },
      '/home/demo',
    );
    expect(escapes).toEqual([]);
    expect(shares).toHaveLength(5);
    expect(shares.join()).toContain('can read the host’s whole file system');
    expect(shares.join()).toContain('desktop session');
    expect(shares.join()).toContain('network');
    expect(shares.join()).toContain('every process');
    expect(shares.join()).toContain('seccomp');
  });
});
