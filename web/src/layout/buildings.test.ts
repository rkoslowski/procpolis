import { describe, expect, it } from 'vitest';

import { CONTENT_CATEGORIES } from '../store/content';
import { FsStore } from '../store/fs-store';
import { columns, dir, file } from '../store/testing';
import { Building, buildingOf, STAGES, stageOf } from './buildings';
import { buildingHeight } from './treemap';

describe('buildings', () => {
  it('grows from a shed to a tower', () => {
    const sizes = [0, 2 * 1024, 8 * 1024, 48 * 1024, 10 * 1024 * 1024, 2 ** 40];
    expect(sizes.map((size) => stageOf(buildingHeight(size)))).toEqual([0, 1, 2, 3, 4, 4]);
    expect(stageOf(buildingHeight(2 * 1024 - 1))).toBe(0);
    expect(stageOf(buildingHeight(9 * 1024 * 1024))).toBe(3); // no tower yet
    expect(STAGES).toBe(5);
  });

  it('has a building for every kind of file', () => {
    const store = new FsStore();
    store.applyCreates(
      columns([
        dir(1, 0),
        file(2, 1, 1, 'notes.txt'),
        file(3, 1, 1, 'libz.so.1'),
        file(4, 1, 1, 'main.rs'),
        file(5, 1, 1, 'what-is-this'),
      ]),
    );
    const buildings = [1, 2, 3, 4, 5].map((id) => buildingOf(store, store.indexOf(id) ?? 0));
    expect(buildings).toEqual([
      Building.Folder,
      Building.Text,
      Building.Library,
      Building.Source,
      Building.Unknown,
    ]);
    // buildingOf() takes the number of the category as that of the building.
    expect(Building.Unknown).toBe(CONTENT_CATEGORIES.length);
  });
});
