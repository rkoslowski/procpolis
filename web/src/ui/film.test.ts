import { describe, expect, it } from 'vitest';

import { eyeOf, frameAt, LEAD, SCENES, stateOf, type Scene, type View } from './film';

const near: View = { at: 'center', far: 100, turn: 0, tilt: 0 };
const scene = (values: Partial<Scene>): Scene => ({
  seconds: 4,
  time: [10, 18],
  hour: [8, 9],
  view: [near, { ...near, far: 400, turn: 90, up: 10 }],
  text: 'words',
  start: 'cut',
  ...values,
});

describe('the film', () => {
  const scenes = [scene({}), scene({ start: 'fade' }), scene({ start: 'fade', isEnd: true })];

  it('prepares each scene behind a cover', () => {
    expect(frameAt(0, scenes)).toMatchObject({ scene: 0, isCovered: true, dark: 1, words: 0 });
    expect(frameAt(LEAD, scenes)).toMatchObject({ scene: 0, isCovered: false, share: 0, dark: 0 });
    expect(frameAt(LEAD + 2, scenes)).toMatchObject({ share: 0.5, dark: 0, words: 1, title: 0 });
    expect(frameAt(LEAD + 4, scenes)).toMatchObject({ scene: 1, isCovered: true });
  });

  it('goes dark between scenes only where time passes', () => {
    expect(frameAt(LEAD + 3.99, scenes)?.dark).toBeGreaterThan(0.9);
    expect(frameAt(2 * LEAD + 4.01, scenes)?.dark).toBeGreaterThan(0.9);
    expect(frameAt(LEAD + 3.99, [scene({}), scene({}), scene({})])?.dark).toBe(0);
  });

  it('ends with the title, and then is over', () => {
    expect(frameAt(3 * LEAD + 8 + 3, scenes)).toMatchObject({ scene: 2, title: 1 });
    expect(frameAt(3 * (LEAD + 4), scenes)).toBeNull();
  });

  it('moves the camera, the sun and the recording at a steady pace', () => {
    const { view, hour, time } = stateOf(scene({}), 0.5);
    expect(view).toEqual({ at: 'center', far: 200, turn: 45, tilt: 0, up: 5 });
    expect([hour, time]).toEqual([8.5, 14]);
  });

  it('looks from the south at 0 degrees, and from the east at 90', () => {
    expect(eyeOf(near, [1, 2, 3]).eye).toEqual([1, 2, 103]);
    const { eye, target } = eyeOf({ ...near, turn: 90, up: 5 }, [0, 0, 0]);
    expect(eye.map(Math.round)).toEqual([100, 5, 0]);
    expect(target).toEqual([0, 5, 0]);
  });

  it('goes forward through the day', () => {
    const hours = SCENES.flatMap(({ hour }) => hour);
    expect(hours).toEqual(hours.toSorted((a, b) => a - b));
    expect(SCENES.reduce((sum, { seconds }) => sum + seconds, 0)).toBeLessThan(60);
  });
});
