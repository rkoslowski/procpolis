import type { Fact, FactStore } from '../store/facts';
import type { Mark } from '../store/security';

// What a quarter consists of, and tools to plan one (ADR 0016). Pure TypeScript, no DOM and no
// Three.js.

/** A state that has a meaning, or how hot or busy something is, from 0 to 1. */
export type Shade = Mark | 'quiet' | 'plain' | number;

export interface Building {
  /** The same for the same thing at every reading. */
  readonly id: string;
  /** Untrusted text, like all texts of facts: sanitize before display. */
  readonly name: string;
  /** What is written over it in the city, if not its name. Untrusted text, too. */
  readonly label?: string;
  /** From 0 to 1. Shows an amount. */
  readonly height: number;
  /** From 0 to 1. Shows a share, such as how full or busy it is. Null if it has none. */
  readonly level: number | null;
  /** From 0 to 1: how much moves through it. Without it, nothing is known to. */
  readonly pace?: number;
  readonly shade: Shade;
  /** The most important value, for lists. */
  readonly summary: string;
  /** One or two sentences for people who don't know the thing. */
  readonly about: string;
  readonly facts: readonly GroupedFact[];
  /** IDs of the processes that belong to it. */
  readonly people?: readonly number[];
  /**
   * Other buildings that it belongs to, by their IDs. One direction is enough: their cards lead back. Those that are
   * not in the city are left out.
   */
  readonly links?: readonly string[];
  /** Makes it a ground with other buildings on it. */
  readonly inside?: readonly Building[];
}

export interface GroupedFact extends Fact {
  readonly group: string;
}

/** Buildings that belong together. */
export interface Section {
  readonly name: string;
  /** What is written over it in the city, if not its name. Untrusted text. */
  readonly label?: string;
  readonly about?: string;
  /** By default, how many buildings it has. */
  readonly summary?: string;
  readonly buildings: readonly Building[];
  /** How much ground it gets. By default, as much as it has buildings. */
  readonly weight?: number;
}

export interface Quarter {
  readonly name: string;
  readonly about: string;
  readonly summary: string;
  readonly sections: readonly Section[];
}

export const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** 0 for 0, 1 for `most`, and every factor of ten is the same step. */
export const logarithmic = (value: number, most: number): number =>
  clamp(Math.log10(1 + Math.max(0, value)) / Math.log10(1 + most));

export const percent = (share: number): string => `${(share * 100).toFixed(0)}%`;

export const perSecond = (rate: number | null): string =>
  rate === null
    ? '…'
    : `${rate.toLocaleString('en', { maximumFractionDigits: rate < 10 ? 1 : 0 })}/s`;

/** Hands out facts and remembers which ones are taken. */
export class Desk {
  private readonly taken = new Set<Fact>();

  constructor(readonly store: FactStore) {}

  /** The facts about an item, or only those with the given keys. */
  take(group: string, item: string, keys?: readonly string[]): GroupedFact[] {
    const facts = this.store
      .facts(group, item)
      .filter((fact) => !this.taken.has(fact) && (keys?.includes(fact.key) ?? true));
    facts.forEach((fact) => this.taken.add(fact));
    return facts.map((fact) => ({ ...fact, group }));
  }

  number(group: string, item: string, key: string): number {
    return this.store.number(group, item, key) ?? 0;
  }

  /** What nobody took, by group and item. */
  rest(): { group: string; item: string; facts: GroupedFact[] }[] {
    return this.store.names.flatMap((group) =>
      this.store
        .items(group)
        .map((item) => ({ group, item, facts: this.take(group, item) }))
        .filter(({ facts }) => facts.length > 0),
    );
  }
}

type Draft = Omit<Building, 'level' | 'about' | 'shade'> & Partial<Building>;

export const building = (draft: Draft): Building => ({
  level: null,
  about: '',
  shade: 'plain',
  ...draft,
});
