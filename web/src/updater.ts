import { CityLayout } from './layout/districts';
import type { Work } from './layout/work';
import type { City, Drawn } from './scene/city';
import type { FsStore } from './store/fs-store';

/** Small updates may take this share of the time, so that a busy system doesn't stop the picture. */
const UPDATE_SHARE = 0.25;
/** So long is a piece of the work on a new city, per picture: while there is a city to look at, and before that. */
const SLICE_MS = 8;
const FIRST_SLICE_MS = 24;

/** What a step has brought into the city. */
export interface News {
  /** The rows that changed since the last time. */
  readonly rows: readonly number[];
  /** Whether nothing was there before. */
  readonly isFirst: boolean;
}

/**
 * Keeps the city like the store. Small changes go straight into it. After large ones, a new city is made next to
 * the one that is shown, a slice of the work with every picture, and replaces it when it is ready.
 */
export class Updater {
  private plan = new CityLayout();
  private work: Work<Drawn> | null = null;
  /** What changed before the work on a new city began. */
  private rows: readonly number[] = [];
  private isUntidy = false;
  private due = 0;

  /** Whether houses stay where they are, even if that leaves some files without one. For recordings (ADR 0040). */
  isSteady = false;

  constructor(
    private readonly store: FsStore,
    private readonly city: Pick<City, 'prepare' | 'moveIn' | 'remember' | 'update'>,
  ) {}

  /** The plan of the city that is shown. */
  get layout(): CityLayout {
    return this.plan;
  }

  /** Forgets everything, because the store starts over. */
  reset(): void {
    this.plan = new CityLayout();
    this.work = null;
    this.rows = [];
    this.isUntidy = false;
    this.due = 0;
  }

  /** Makes a new city, even if nothing else changes. */
  tidy(): void {
    this.isUntidy = true;
  }

  /** Comes before every picture. Returns what is new in the city, or null. `isQuiet`: nothing rises or sinks. */
  step(now: number, isQuiet = false): News | null {
    const { store, city } = this;
    if (this.work === null) {
      if (now < this.due) {
        return null;
      }
      const touched = store.takeTouched();
      if (touched.length === 0 && !this.isUntidy) {
        return null;
      }
      if (!this.isUntidy && !this.plan.needsNew(store, touched)) {
        const start = performance.now();
        if (!isQuiet) {
          city.remember(touched);
        }
        city.update(store, this.plan.update(store, touched, true, this.isSteady), touched);
        this.isUntidy = this.plan.isCrowded;
        this.due = now + (performance.now() - start) / UPDATE_SHARE;
        return { rows: touched, isFirst: false };
      }
      this.isUntidy = false;
      this.rows = touched;
      this.work = this.build();
    }
    const end = performance.now() + (this.plan.side === 0 ? FIRST_SLICE_MS : SLICE_MS);
    do {
      const { done, value } = this.work.next();
      if (done === true) {
        const isFirst = this.plan.side === 0;
        this.work = null;
        this.plan = value.layout;
        city.moveIn(value, store);
        return { rows: this.rows, isFirst };
      }
    } while (performance.now() < end);
    return null;
  }

  private *build(): Work<Drawn> {
    return yield* this.city.prepare(yield* CityLayout.build(this.store), this.store);
  }
}
