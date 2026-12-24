import type { CivicPlan } from '../layout/civic-layout';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
import type { ProcessStore } from '../store/processes';
import type { ListItem } from './entity-list';
import { describePlace } from './places';
import { busiest, processName } from './process';

// Finds places, programs and files by a part of their name. Pure TypeScript, no DOM.

const MAX_PLACES = 6;
const MAX_PROGRAMS = 6;
const MAX_FILES = 24;

/** How well a name fits, lower is better: the same, then those that start with it, then the shortest. Null: not at all. */
function fit(name: string, wanted: string): number | null {
  const at = name.toLowerCase().indexOf(wanted);
  if (at < 0) {
    return null;
  }
  const rank = name.length === wanted.length ? 0 : at === 0 ? 1 : 2;
  return rank * 10_000 + name.length;
}

/** Keeps the best few of any number of things. The first one wins if two fit equally well. */
class Best<T> {
  private readonly found: { readonly score: number; readonly thing: T }[] = [];

  constructor(private readonly limit: number) {}

  add(score: number, thing: T): void {
    if (this.found.length === this.limit && score >= (this.found.at(-1)?.score ?? 0)) {
      return;
    }
    const after = this.found.findIndex((other) => other.score > score);
    this.found.splice(after < 0 ? this.found.length : after, 0, { score, thing });
    this.found.length = Math.min(this.found.length, this.limit);
  }

  get list(): T[] {
    return this.found.map(({ thing }) => thing);
  }
}

function findPlaces({ places }: CivicPlan, wanted: string): ListItem<string>[] {
  const best = new Best<ListItem<string>>(MAX_PLACES);
  for (const place of places) {
    const { name, summary, where } = describePlace(place);
    const score = fit(name, wanted);
    if (score !== null) {
      // A landmark comes before what stands in it.
      const isStation = place.section === null;
      const detail = summary === '' || isStation ? summary || where : `${summary}, ${where}`;
      best.add(isStation ? score - 10_000 : score, { id: place.id, name, detail, kind: 'place' });
    }
  }
  return best.list;
}

/** Programs, each name once: a browser has dozens of processes. */
function findPrograms(processes: ProcessStore, wanted: string): ListItem<string>[] {
  const members = new Map<string, number[]>();
  for (const process of processes.byId.values()) {
    const name = processName(process);
    if (fit(name, wanted) !== null) {
      members.set(name, [...(members.get(name) ?? []), process.id]);
    }
  }
  const best = new Best<readonly [string, number[]]>(MAX_PROGRAMS);
  for (const [name, ids] of members) {
    best.add(fit(name, wanted) ?? 0, [name, ids]);
  }
  return best.list.flatMap(([, ids]) =>
    busiest(ids, processes, 1).map((item) => ({
      ...item,
      detail:
        ids.length === 1
          ? `Running, ${item.detail}`
          : `Running ${String(ids.length)} times, the busiest: ${item.detail}`,
      kind: 'program' as const,
    })),
  );
}

/** Files and folders. With a slash in it, what is typed is a part of the path. */
function findFiles(store: FsStore, wanted: string): ListItem[] {
  const last = wanted.slice(wanted.lastIndexOf('/') + 1);
  const isPath = last !== wanted;
  const best = new Best<number>(MAX_FILES);
  for (let row = 1; row < store.rowCount; row++) {
    const name = store.names[row] ?? '';
    // The row of a deleted file waits for a new one.
    const score = store.kinds[row] === EntityKind.Unknown ? null : fit(name, last);
    if (score !== null && (!isPath || store.pathOf(row).toLowerCase().includes(wanted))) {
      best.add(score, row);
    }
  }
  return best.list.map((row) => ({
    id: store.ids[row] ?? null,
    name: displayName(store.names[row] ?? '', 80),
    detail: displayName(store.pathOf(row), 200),
    kind: 'file',
  }));
}

/** Everything with this name: places first, then programs, then files. */
export function find(
  text: string,
  plan: CivicPlan,
  processes: ProcessStore,
  store: FsStore,
): ListItem<number | string>[] {
  const wanted = text.trim().toLowerCase();
  return wanted === ''
    ? []
    : [
        ...findPlaces(plan, wanted),
        ...findPrograms(processes, wanted),
        ...findFiles(store, wanted),
      ];
}
