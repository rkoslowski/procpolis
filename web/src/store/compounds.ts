import {
  containerById,
  containerOf,
  homeFolderOf,
  KIND_NAMES,
  reachOf,
  type Reach,
} from './containers';
import type { FactStore } from './facts';
import { flatpakById, flatpakOf, reachOfApp } from './flatpaks';

// Which compound a process lives in (ADR 0029): a container or a Flatpak app. Free of DOM and
// Three.js.

/** The building of the compound a process belongs to, by its control group; null if none. */
export function compoundIdOf(cgroup: string): string | null {
  const container = containerOf(cgroup);
  if (container !== null) {
    return `containers/${container}`;
  }
  const app = flatpakOf(cgroup);
  return app === null ? null : `flatpak/${app}`;
}

export interface Compound {
  /** "dev", "App". */
  readonly name: string;
  /** "distrobox dev", "Flatpak app org.example.App". */
  readonly title: string;
  readonly reach: Reach;
}

/** The compound of a process with what it reaches, if its facts are known. */
export function compoundOf(cgroup: string, facts: FactStore): Compound | null {
  const id = containerOf(cgroup);
  const container = id === null ? null : containerById(facts, id);
  if (container !== null) {
    return {
      name: container.name || container.id.slice(0, 12),
      title: `${KIND_NAMES[container.kind] ?? container.kind} ${container.name}`,
      reach: reachOf(container, homeFolderOf(facts, container.user)),
    };
  }
  const appId = flatpakOf(cgroup);
  const app = appId === null ? null : flatpakById(facts, appId);
  return app === null
    ? null
    : {
        name: app.id.replace(/^.*\./, ''),
        title: `Flatpak app ${app.id}`,
        reach: reachOfApp(app),
      };
}
