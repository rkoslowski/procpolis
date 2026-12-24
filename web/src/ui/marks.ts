import type { Part } from '../protocol/recording';

/** So many pieces of time get a mark at most. */
const COLUMNS = 160;

/** What happened during one piece of a recording. */
export interface Mark {
  /** From 0 to 1, compared with the busiest one. */
  readonly height: number;
  readonly crashes: number;
}

/** Divides a recording into pieces of equal length. */
export function marksOf(parts: readonly Part[], columns = COLUMNS): Mark[] {
  const length = parts.at(-1)?.at ?? 0;
  const events = Array<number>(columns).fill(0);
  const crashes = Array<number>(columns).fill(0);
  for (const part of parts) {
    if (part.isKeyframe || length === 0) {
      continue; // what is, not what happened
    }
    const at = Math.min(columns - 1, Math.floor((part.at / length) * columns));
    events[at] = (events[at] ?? 0) + part.events;
    crashes[at] = (crashes[at] ?? 0) + part.crashes;
  }
  // A build is a thousand times busier than the rest. Next to it, one program should still be seen.
  const most = Math.log1p(Math.max(...events));
  return events.map((count, i) => ({
    height: most === 0 ? 0 : Math.log1p(count) / most,
    crashes: crashes[i] ?? 0,
  }));
}

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 14;

/** Draws them above the time slider: grey bars, and a red one wherever a program crashed. */
export function drawMarks(svg: SVGSVGElement, marks: readonly Mark[]): void {
  svg.setAttribute('viewBox', `0 0 ${String(marks.length)} ${String(HEIGHT)}`);
  svg.replaceChildren(
    ...marks.flatMap(({ height, crashes }, i) => {
      if (height === 0 && crashes === 0) {
        return [];
      }
      const bar = document.createElementNS(SVG, 'rect');
      const high = crashes > 0 ? HEIGHT : Math.max(1, height * HEIGHT * 0.8);
      bar.setAttribute('x', String(i));
      bar.setAttribute('y', String(HEIGHT - high));
      bar.setAttribute('width', '0.8');
      bar.setAttribute('height', String(high));
      bar.classList.toggle('crash', crashes > 0);
      return [bar];
    }),
  );
}
