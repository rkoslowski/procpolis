import type { FactStore } from './facts';

// Compounds (track R2, ADR 0029): Podman containers, toolboxes and distroboxes, from the facts
// "containers". The collector reports what each container was told to be; what that means for the
// host is judged here. Free of DOM and Three.js.

export const CONTAINERS = 'containers';

export interface HostFolder {
  readonly source: string;
  readonly destination: string;
  readonly readOnly: boolean;
}

export interface Container {
  /** As in the control group libpod-<id>.scope. */
  readonly id: string;
  readonly name: string;
  /** "container", "toolbox" or "distrobox". */
  readonly kind: string;
  readonly image: string;
  /** Who started it. */
  readonly user: number | null;
  readonly privileged: boolean;
  /** Namespaces of its own; null if its files couldn't be read. */
  readonly own: readonly string[] | null;
  /** Namespaces of another container that it joins, as in a pod. */
  readonly joined: readonly string[];
  /** "pasta", "slirp4netns", "bridge", "none", "the host's" or "another container's"; '' unknown. */
  readonly network: string;
  /** What pasta forwards from the host: "tcp 8080:80". */
  readonly ports: string;
  /** The image's layers below its own, and their size; null if unknown. */
  readonly layers: number | null;
  readonly imageSize: number | null;
  /** A Quadlet: the systemd unit that runs it, and the file it was declared in; '' if not. */
  readonly unit: string;
  readonly declaredIn: string;
  /** The host user that "root" inside is; null without a user namespace, where root is root. */
  readonly rootIs: number | null;
  readonly seccomp: boolean;
  readonly hostFolders: readonly HostFolder[];
}

/** The container a process runs in, from its control group; null if none. */
export function containerOf(cgroup: string): string | null {
  // libpod-conmon-<id>.scope holds the watcher, which runs outside the container. A Quadlet runs
  // with --cgroups=split: the container is libpod-payload-<id> inside its service.
  const match = /\/libpod-(?:payload-)?([0-9a-f]+)(\.scope)?(\/|$)/.exec(cgroup);
  return match === null || (match[2] === undefined && !match[0].includes('payload'))
    ? null
    : (match[1] ?? null);
}

/** Lines of "source → destination", " (read-only)" at the end if so. */
export function parseFolders(text: string): HostFolder[] {
  return text.split('\n').flatMap((line) => {
    const arrow = line.indexOf(' → ');
    if (arrow < 0) {
      return [];
    }
    const readOnly = line.endsWith(' (read-only)');
    const destination = line.slice(arrow + 3, readOnly ? -' (read-only)'.length : undefined);
    return [{ source: line.slice(0, arrow), destination, readOnly }];
  });
}

export function containerById(store: FactStore, id: string): Container | null {
  if (store.facts(CONTAINERS, id).length === 0) {
    return null;
  }
  const text = (key: string) => store.text(CONTAINERS, id, key) ?? '';
  const own = store.text(CONTAINERS, id, 'own namespaces');
  return {
    id,
    name: text('name'),
    kind: text('kind') || 'container',
    image: text('image'),
    user: store.number(CONTAINERS, id, 'user'),
    privileged: text('privileged') === 'yes',
    own: own === null ? null : own === 'none' ? [] : own.split(', '),
    joined: text('joined namespaces') === '' ? [] : text('joined namespaces').split(', '),
    network: text('network'),
    ports: text('ports from the host'),
    layers: store.number(CONTAINERS, id, 'image layers'),
    imageSize: store.number(CONTAINERS, id, 'image size'),
    unit: text('unit'),
    declaredIn: text('declared in'),
    rootIs: store.number(CONTAINERS, id, 'root is host user'),
    seccomp: text('seccomp') === 'yes',
    hostFolders: parseFolders(text('host folders')),
  };
}

export function containers(store: FactStore): Container[] {
  return store.items(CONTAINERS).flatMap((id) => containerById(store, id) ?? []);
}

/** The home folder of a user, from the facts "users". */
export function homeFolderOf(store: FactStore, uid: number | null): string | null {
  const name = store.items('users').find((item) => store.number('users', item, 'id') === uid);
  return name === undefined ? null : store.text('users', name, 'home');
}

const isBelow = (path: string, folder: string) =>
  path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/** How a container reaches the host. `escapes`: ways out of it; `shares`: what it uses of the host. */
export interface Reach {
  readonly escapes: readonly string[];
  readonly shares: readonly string[];
}

export function reachOf(container: Container, home: string | null): Reach {
  const escapes: string[] = [];
  const shares: string[] = [];
  if (container.privileged) {
    escapes.push('it is privileged: it has every right, every device of the host and no filters');
  }
  // Rootless containers may join a user namespace that exists, and then name no mapping: only one
  // that root started can have root of the host inside.
  const rootless = container.user !== 0;
  if (!rootless && container.own !== null && (container.rootIs ?? 0) === 0) {
    escapes.push('root in it is root of the host');
  }
  for (const { source, destination, readOnly } of container.hostFolders) {
    const how = readOnly ? 'can read' : 'can change';
    if (source === '/') {
      (readOnly ? shares : escapes).push(
        `it ${how} the host’s whole file system, at ${destination}`,
      );
    } else if (home !== null && isBelow(home, source)) {
      // The home holds what starts at login (.bashrc, autostart): changed in there, run out here.
      (readOnly ? shares : escapes).push(`it ${how} the home folder of the person who started it`);
    } else if (/^\/run\/user\/\d+\/?$/.test(source)) {
      shares.push('it reaches the desktop session: its display, sound and message bus');
    }
  }
  if (container.own !== null) {
    const { own, joined } = container;
    if (!own.includes('network')) {
      shares.push(
        joined.includes('network')
          ? 'it shares its network with another container, as in a pod'
          : 'it uses the host’s network',
      );
    }
    if (!own.includes('pid')) {
      shares.push(
        joined.includes('pid')
          ? 'it sees the processes of another container'
          : 'it sees every process of the host',
      );
    }
    if (!container.seccomp && !container.privileged) {
      shares.push('no seccomp filter limits its system calls');
    }
  }
  return { escapes, shares };
}

/** Who runs it, if systemd does (a Quadlet), in a sentence; '' if not. */
export function describeUnit({ unit, declaredIn }: Container): string {
  return unit === ''
    ? ''
    : `Declared as a Quadlet in ${declaredIn}: systemd runs it as the service ${unit}, starts it at boot or login if asked to, and restarts it when it fails.`;
}

/** How a container's files are made, in a sentence; '' if unknown. */
export function describeLayers(
  { layers, imageSize }: Container,
  size: (bytes: number) => string,
): string {
  if (layers === null) {
    return '';
  }
  return `Its files: ${layers === 1 ? '1 layer' : `${String(layers)} layers`} of the image (${size(imageSize ?? 0)}), read-only and shared with every container of that image, and on top a layer of its own, which takes what it changes and goes when the container is removed.`;
}

/** How a container reaches the network, in a sentence; '' if unknown. */
export function describeNetwork({ network, ports }: Container): string {
  const forwarded = ports === '' ? '' : ` Ports from the host: ${ports}.`;
  switch (network) {
    case 'pasta':
    case 'slirp4netns':
      return `Its network: ${network}, a program of the person who started it, carries its traffic, so it reaches what they reach and nothing on the host sees it as a machine of its own.${forwarded}`;
    case 'bridge':
      return 'Its network: a namespace of its own, joined to the host by a virtual cable and a bridge that Podman made (look for podman0 in the City gates).';
    case 'none':
      return 'It has no network.';
    default:
      return '';
  }
}

export const KIND_NAMES: Readonly<Record<string, string>> = {
  container: 'Podman container',
  toolbox: 'toolbox',
  distrobox: 'distrobox',
};
