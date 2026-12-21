import type { FactStore } from './facts';

// Devices that came and went in the last ten minutes, as the sensor noticed. Pure TypeScript.

export const HOTPLUG = 'hotplug';

export interface Hotplug {
  /** "group/device", which is also the id of its building. */
  readonly id: string;
  readonly vanished: boolean;
  /** In seconds since the Unix epoch. */
  readonly at: number;
}

export function hotplugs(store: FactStore): Hotplug[] {
  return store.items(HOTPLUG).flatMap((id) => {
    const vanishedAt = store.number(HOTPLUG, id, 'vanished at');
    const at = vanishedAt ?? store.number(HOTPLUG, id, 'appeared at');
    return at === null ? [] : [{ id, vanished: vanishedAt !== null, at }];
  });
}
