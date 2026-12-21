import { HOTPLUG, hotplugs } from '../store/hotplug';
import { building, type Building, type Desk, type GroupedFact } from './quarter';

// Devices that came and went (track R4). Pure TypeScript, no DOM and no Three.js.

/** Since when a device is there, if it came while the sensor watched. */
export const cameAndWent = (desk: Desk, group: string, item: string): GroupedFact[] =>
  desk.take(HOTPLUG, `${group}/${item}`);

/** What is left of the devices of a group that were removed: flat, gray buildings. */
export function vanished(desk: Desk, group: string): Building[] {
  const { store } = desk;
  const there = new Set(store.items(group));
  return hotplugs(store)
    .filter(({ id, vanished: gone }) => gone && id.startsWith(`${group}/`))
    .map(({ id }) => ({ id, item: id.slice(group.length + 1) }))
    .filter(({ item }) => !there.has(item))
    .map(({ id, item }) =>
      building({
        id,
        name: store.text(HOTPLUG, id, 'name') ?? item,
        height: 0.02,
        shade: 'quiet',
        summary: 'removed',
        about: 'This device was here until a moment ago. It was unplugged, or switched off.',
        facts: desk.take(HOTPLUG, id),
      }),
    );
}
