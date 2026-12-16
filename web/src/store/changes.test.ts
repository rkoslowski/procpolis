import { describe, expect, it } from 'vitest';

import { ChangeLog } from './changes';
import { FsStore } from './fs-store';
import { columns, dir, file, type Item } from './testing';

function setUp(...items: Item[]) {
  const store = new FsStore();
  store.applyCreates(columns(items));
  const log = new ChangeLog(3);
  const frame = (changed: Item[], deleted: number[] = []) => {
    log.apply(
      store,
      changed.length > 0 ? columns(changed) : null,
      deleted.length > 0 ? Uint32Array.from(deleted) : null,
      0,
    );
    return log.recent.map(({ kind, path }) => `${kind} ${path}`);
  };
  return { store, frame };
}

describe('ChangeLog', () => {
  it('applies the frame and says what happened', () => {
    const { store, frame } = setUp(dir(1, 0, '/r'), dir(2, 1, 'd'), file(3, 1, 1, 'a'));
    expect(frame([file(4, 1, 1, 'b')])).toEqual(['new /r/b']);
    expect(frame([file(3, 1, 2, 'a')])).toEqual(['changed /r/a', 'new /r/b']);
    expect(frame([file(4, 2, 1, 'c')])).toEqual(['moved /r/d/c', 'changed /r/a']);
    expect(frame([], [3])).toEqual(['deleted /r/a', 'moved /r/d/c']);
    expect(store.size).toBe(3);
  });

  it('calls a file that was replaced by another one changed', () => {
    const { frame } = setUp(dir(1, 0, '/r'), file(2, 1, 1, 'config'), file(3, 1, 1, 'config.tmp'));
    expect(frame([file(3, 1, 1, 'config')], [2])).toEqual(['changed /r/config']);
  });

  it('mentions a folder once, not everything in it', () => {
    const { frame } = setUp(dir(1, 0, '/r'));
    const tree = [dir(2, 1, 'd'), dir(3, 2, 'e'), file(4, 3, 1, 'f')];
    expect(frame(tree)).toEqual(['new /r/d']);
    expect(frame([], [4, 3, 2])).toEqual(['deleted /r/d']);
  });

  it('forgets what was inside a folder once that is deleted', () => {
    const { frame } = setUp(dir(1, 0, '/r'), dir(2, 1, 'd'), file(3, 1, 1, 'd2'));
    expect(frame([file(3, 1, 2, 'd2'), file(4, 2, 1, 'f')])).toHaveLength(2);
    expect(frame([], [4])).toEqual(['deleted /r/d/f', 'changed /r/d2']);
    expect(frame([], [2])).toEqual(['deleted /r/d', 'changed /r/d2']);
  });

  it('ignores that a folder has another time or size', () => {
    const { frame } = setUp(dir(1, 0, '/r'));
    expect(frame([{ ...dir(1, 0, '/r'), size: 5 }])).toEqual([]);
  });

  it('keeps only the latest few', () => {
    const { frame } = setUp(dir(1, 0, '/r'));
    const names = frame([2, 3, 4, 5].map((id) => file(id, 1)));
    expect(names).toEqual(['new /r/f5', 'new /r/f4', 'new /r/f3']);
  });
});
