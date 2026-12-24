import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { contentCategory } from '../store/content';
import type { FsStore } from '../store/fs-store';
import { buildingHeight } from './treemap';

// Which building a file gets (ADR 0033, docs/visual-design.md): its shape says what the file is, its
// size how big it is. Free of DOM and Three.js; scene/kit/ builds what is named here.

/** In the order of CONTENT_CATEGORIES, then what isn't known, then folders. */
export const Building = {
  Program: 0,
  Library: 1,
  Source: 2,
  Text: 3,
  Media: 4,
  Archive: 5,
  Special: 6,
  Unknown: 7,
  Folder: 8,
  /** Free ground in a folder: not a file, but it has trees on it. */
  Park: 9,
  /** The trees along a street. */
  Avenue: 10,
} as const;
export type Building = (typeof Building)[keyof typeof Building];

/** From a shed to a tower. */
export const STAGES = 5;
/** Files from this size on are in the next stage, in bytes. */
const STAGE_SIZES = [2 * 1024, 8 * 1024, 48 * 1024, 10 * 1024 * 1024];
const STAGE_HEIGHTS = STAGE_SIZES.map(buildingHeight);

/** The stage of a building of this height, 0 to STAGES - 1. */
export function stageOf(height: number): number {
  const next = STAGE_HEIGHTS.findIndex((limit) => height < limit);
  return next === -1 ? STAGES - 1 : next;
}

export function buildingOf(store: FsStore, row: number): Building {
  if (store.kinds[row] === EntityKind.Dir) {
    return Building.Folder;
  }
  const category = contentCategory(store, row);
  return category === -1 ? Building.Unknown : (category as Building);
}
