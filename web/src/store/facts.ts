import type { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';

/** One thing that is true about the system, other than its files (ADR 0015). */
export interface Fact {
  /** What it is about: a processor, a module, a sensor. Empty if the group is about one thing. */
  readonly item: string;
  readonly key: string;
  readonly value: number | string;
  readonly unit: FactUnit;
  /** The value only grows, and how fast it does is what matters: see FactStore.rate(). */
  readonly counter: boolean;
}

/** What one reader of the collector found at one moment. */
export interface FactGroup {
  readonly name: string;
  readonly readNs: bigint;
  readonly facts: readonly Fact[];
}

/** A group, indexed, together with the reading before it. */
interface Reading {
  readonly group: FactGroup;
  readonly byItem: ReadonlyMap<string, ReadonlyMap<string, Fact>>;
  readonly before: Reading | null;
}

const NANOS_PER_SECOND = 1e9;

function index(facts: readonly Fact[]): Map<string, Map<string, Fact>> {
  const byItem = new Map<string, Map<string, Fact>>();
  for (const fact of facts) {
    const item = byItem.get(fact.item) ?? new Map<string, Fact>();
    item.set(fact.key, fact);
    byItem.set(fact.item, item);
  }
  return byItem;
}

/** Every fact the collector has sent, by group. Free of DOM and Three.js, like the other stores. */
export class FactStore {
  private readonly readings = new Map<string, Reading>();

  apply(groups: readonly FactGroup[]): void {
    for (const group of groups) {
      const before = this.readings.get(group.name);
      this.readings.set(group.name, {
        group,
        byItem: index(group.facts),
        // Only one step back, or every reading would be kept forever.
        before: before === undefined ? null : { ...before, before: null },
      });
    }
  }

  clear(): void {
    this.readings.clear();
  }

  /** The names of all groups, sorted. */
  get names(): string[] {
    return [...this.readings.keys()].sort();
  }

  group(name: string): FactGroup | undefined {
    return this.readings.get(name)?.group;
  }

  /** What a group is about, in the order of the collector. */
  items(group: string): string[] {
    return [...(this.readings.get(group)?.byItem.keys() ?? [])];
  }

  facts(group: string, item: string): Fact[] {
    return [...(this.readings.get(group)?.byItem.get(item)?.values() ?? [])];
  }

  /** The number, or null if there is none. */
  number(group: string, item: string, key: string): number | null {
    const value = this.readings.get(group)?.byItem.get(item)?.get(key)?.value;
    return typeof value === 'number' ? value : null;
  }

  /** The text, or null if there is none. */
  text(group: string, item: string, key: string): string | null {
    const value = this.readings.get(group)?.byItem.get(item)?.get(key)?.value;
    return typeof value === 'string' ? value : null;
  }

  /** How much a counter grows per second, or null if it was seen only once. */
  rate(group: string, item: string, key: string): number | null {
    const reading = this.readings.get(group);
    const now = reading?.byItem.get(item)?.get(key)?.value;
    const before = reading?.before?.byItem.get(item)?.get(key)?.value;
    if (reading?.before == null || typeof now !== 'number' || typeof before !== 'number') {
      return null;
    }
    const seconds = Number(reading.group.readNs - reading.before.group.readNs) / NANOS_PER_SECOND;
    // A counter starts again at 0 when its device is replaced.
    return seconds > 0 ? Math.max(0, now - before) / seconds : null;
  }
}
