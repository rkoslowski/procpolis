import { smoothstep } from '../layout/daytime';

// The film of the demo recording: which scenes there are, and what each picture of them shows. Pure TypeScript, no DOM.

/** Where the camera is: around a point, like a satellite. */
export interface View {
  /** How the id of a place begins, 'folder/NAME' for the largest folder of that name, or CENTER, where no place is. */
  readonly at: string;
  /** How far away the camera is. */
  readonly far: number;
  /** From where it looks, in degrees: 0 from the south, 90 from the east. */
  readonly turn: number;
  /** How high above the horizon it is, in degrees. */
  readonly tilt: number;
  /** How far above the ground the point is that it looks at. */
  readonly up?: number;
}

export interface Scene {
  readonly seconds: number;
  /** From where to where in the recording, in seconds. */
  readonly time: readonly [from: number, to: number];
  /** The time of day, in hours. 30 is six in the next morning. */
  readonly hour: readonly [from: number, to: number];
  readonly view: readonly [from: View, to: View];
  readonly text: string;
  /** How it begins. A cut stays with a thought, and in a fade time passes. */
  readonly start: 'cut' | 'fade';
  /** Shows the names of the places. */
  readonly hasNames?: boolean;
  /** Shows the title over the last seconds. */
  readonly isEnd?: boolean;
}

export const CENTER = 'center';

/** One day in the city: a calm morning, a build in the evening, a crash at night, and the next morning. */
export const SCENES: readonly Scene[] = [
  {
    seconds: 7,
    time: [1, 8],
    hour: [8.6, 9.2],
    view: [
      { at: CENTER, far: 1300, turn: -40, tilt: 21 },
      { at: CENTER, far: 420, turn: -12, tilt: 17 },
    ],
    text: 'This is a running Linux system.',
    start: 'fade',
  },
  {
    seconds: 6,
    time: [8, 14],
    hour: [11, 11.3],
    view: [
      { at: 'folder/share', far: 250, turn: -44, tilt: 27, up: 10 },
      { at: 'folder/share', far: 190, turn: -26, tilt: 23, up: 10 },
    ],
    text: 'Every house is a file. Every district is a folder.',
    start: 'cut',
    hasNames: true,
  },
  {
    seconds: 5,
    time: [16, 21],
    hour: [14, 14.2],
    view: [
      { at: 'quarter/Power station', far: 105, turn: -34, tilt: 11, up: 12 },
      { at: 'quarter/Power station', far: 85, turn: -8, tilt: 9, up: 13 },
    ],
    text: 'The processors are the power station.',
    start: 'cut',
  },
  {
    seconds: 5,
    time: [22, 27],
    hour: [16.8, 17],
    view: [
      { at: 'quarter/Reichstag', far: 80, turn: 30, tilt: 9, up: 10 },
      { at: 'quarter/Reichstag', far: 100, turn: 6, tilt: 13, up: 10 },
    ],
    text: 'The kernel is the Reichstag. Every program starts here.',
    start: 'cut',
  },
  {
    seconds: 8,
    time: [31, 63],
    hour: [18.3, 18.8],
    view: [
      { at: 'folder/.depend', far: 230, turn: -38, tilt: 33 },
      { at: 'folder/.depend', far: 150, turn: -8, tilt: 27 },
    ],
    text: 'Now a build begins. Each new file is a new house.',
    start: 'cut',
  },
  {
    seconds: 8,
    time: [48, 66],
    hour: [21.6, 21.9],
    view: [
      { at: 'quarter/Reichstag', far: 330, turn: 122, tilt: 18, up: 34 },
      { at: 'quarter/Reichstag', far: 560, turn: 98, tilt: 27, up: 20 },
    ],
    text: 'It starts thousands of programs.',
    start: 'fade',
  },
  {
    seconds: 7,
    time: [77, 84],
    hour: [22.6, 22.8],
    view: [
      { at: 'crashes/', far: 52, turn: -34, tilt: 19, up: 5 },
      { at: 'crashes/', far: 30, turn: -8, tilt: 20, up: 4 },
    ],
    text: 'Then a service crashes.',
    start: 'cut',
  },
  {
    seconds: 9,
    time: [82, 90],
    hour: [30.8, 31.8],
    view: [
      { at: CENTER, far: 330, turn: 14, tilt: 13 },
      { at: CENTER, far: 1000, turn: -20, tilt: 22 },
    ],
    text: '',
    start: 'fade',
    isEnd: true,
  },
];

/** Before each scene, the picture is covered for so long: the city there has to be drawn first. */
export const LEAD = 0.5;
/** So long the light goes out or comes back in a fade. */
const FADE = 0.6;
/** So dark is the city behind the title. */
const BEHIND_TITLE = 0.45;
/** When the words come after the picture, how long they take, and how long before the end they are gone. */
const WORDS = { after: 0.5, takes: 0.4, before: 0.3 } as const;

export interface Frame {
  readonly scene: number;
  /** Whether the scene is still being prepared. A camera leaves these pictures out. */
  readonly isCovered: boolean;
  /** How far the scene is, from 0 to 1. */
  readonly share: number;
  /** How dark it is, from 0 to 1. */
  readonly dark: number;
  /** How well the words and the title can be read, from 0 to 1. */
  readonly words: number;
  readonly title: number;
}

const between = (from: number, to: number, share: number): number => from + (to - from) * share;

/** What to show so many seconds after the start, or null when the film is over. */
export function frameAt(seconds: number, scenes: readonly Scene[] = SCENES): Frame | null {
  let from = 0;
  for (const [scene, { seconds: length, start, isEnd }] of scenes.entries()) {
    const at = seconds - from - LEAD;
    from += LEAD + length;
    if (seconds >= from) {
      continue;
    }
    const left = length - at;
    const isOut = scenes[scene + 1]?.start === 'fade' || scene === scenes.length - 1;
    const title = isEnd === true ? smoothstep(length * 0.3, length * 0.3 + 1, at) : 0;
    return {
      scene,
      isCovered: at < 0,
      share: Math.min(1, Math.max(0, at / length)),
      dark:
        at < 0
          ? 1
          : Math.max(
              title * BEHIND_TITLE,
              start === 'fade' ? 1 - smoothstep(0, FADE, at) : 0,
              isOut ? 1 - smoothstep(0, FADE, left) : 0,
            ),
      words:
        smoothstep(WORDS.after, WORDS.after + WORDS.takes, at) *
        smoothstep(WORDS.before, WORDS.before + WORDS.takes, left),
      title,
    };
  }
  return null;
}

/** The view, the hour and the time of the recording in a scene. Steady, so that a cut goes from movement to movement. */
export function stateOf(
  { view: [a, b], hour, time }: Scene,
  share: number,
): { readonly view: View; readonly hour: number; readonly time: number } {
  return {
    view: {
      at: a.at,
      // Steps of the same size look the same from near and far.
      far: a.far * (b.far / a.far) ** share,
      turn: between(a.turn, b.turn, share),
      tilt: between(a.tilt, b.tilt, share),
      up: between(a.up ?? 0, b.up ?? 0, share),
    },
    hour: between(...hour, share),
    time: between(...time, share),
  };
}

type Point = readonly [x: number, y: number, z: number];

/** Where the camera has to be to look at a point like this. */
export function eyeOf(
  { far, turn, tilt, up = 0 }: View,
  [x, y, z]: Point,
): { eye: Point; target: Point } {
  const [around, above] = [(turn * Math.PI) / 180, (tilt * Math.PI) / 180];
  return {
    eye: [
      x + far * Math.cos(above) * Math.sin(around),
      y + up + far * Math.sin(above),
      z + far * Math.cos(above) * Math.cos(around),
    ],
    target: [x, y + up, z],
  };
}
