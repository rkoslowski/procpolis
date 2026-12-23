import { MAX_ROADS, ROAD_COLORS } from '../scene/roads';
import { ROAD_KINDS, type Road, type RoadKind } from '../layout/roads';
import { formatCount, formatSize } from './format';

const NAMES: Readonly<Record<RoadKind, string>> = {
  network: 'Network',
  program: 'Other programs here',
};

export interface RoadLine {
  readonly kind: RoadKind;
  readonly text: string;
}

/** One line for each kind of road that there is. */
export function describeRoads(roads: readonly Road[]): RoadLine[] {
  return ROAD_KINDS.flatMap((kind) => {
    const own = roads.filter((road) => road.kind === kind);
    if (own.length === 0) {
      return [];
    }
    const sum = (of: (road: Road) => number) => own.reduce((total, road) => total + of(road), 0);
    const count = sum((road) => road.count);
    const parts = [`${NAMES[kind]}: ${formatCount(count)}`];
    if (kind === 'network') {
      parts.push(
        `${formatSize(sum(({ sent }) => sent))} out, ${formatSize(sum(({ received }) => received))} in per second`,
      );
    } else {
      const pipes = sum((road) => road.pipes);
      if (count > own.length) {
        parts.push(own.length === 1 ? 'to 1 place' : `to ${formatCount(own.length)} places`);
      }
      parts.push(
        pipes === 0
          ? 'over local sockets'
          : pipes === count
            ? 'over pipes'
            : `${formatCount(pipes)} over pipes, the others over local sockets`,
      );
    }
    if (own.length > MAX_ROADS) {
      parts.push(`${String(MAX_ROADS)} drawn`);
    }
    return [{ kind, text: parts.join(', ') }];
  });
}

/** Says in the inspector which color of road is what. */
export function showRoads(container: HTMLElement, roads: readonly Road[]): void {
  container.replaceChildren(
    ...describeRoads(roads).map(({ kind, text }) => {
      const line = document.createElement('div');
      const swatch = document.createElement('i');
      swatch.style.background = `#${ROAD_COLORS[kind].toString(16).padStart(6, '0')}`;
      const label = document.createElement('span');
      label.textContent = text;
      line.append(swatch, label);
      return line;
    }),
  );
}
