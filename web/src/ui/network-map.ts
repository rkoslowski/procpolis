import type { Network, Station } from './network';
import { rideFrom } from './network';

const SVG = 'http://www.w3.org/2000/svg';
/** The length of the ring in the units of its SVG, whatever its size on screen. */
const RING = 60;
/** The middle of the small map, and how far its stations are apart. */
const [MINI_MIDDLE, MINI_STEP] = [98, 17];
const MINI_LINES = { north: 78, south: 118 } as const;

interface Stop {
  readonly button: HTMLButtonElement;
  readonly name: HTMLElement;
  readonly value: HTMLElement;
}

function makeStop(onPick: () => void): Stop {
  const button = document.createElement('button');
  button.type = 'button';
  const name = document.createElement('b');
  const value = document.createElement('small');
  button.append(name, value);
  button.addEventListener('click', onPick);
  return { button, name, value };
}

/** The network of the landmarks: small in the corner, and large with names and values. */
export class NetworkMap {
  private readonly stops = new Map<string, Stop>();
  private shown = '';

  constructor(
    private readonly lines: { readonly north: HTMLElement; readonly south: HTMLElement },
    private readonly mini: Element,
    private readonly rings: readonly Element[],
    private readonly onPick: (id: string) => void,
  ) {}

  /** `at`: the station that is marked, because it or something in it is selected. */
  show(network: Network, at: string | null): void {
    const key = JSON.stringify([network, at]);
    if (key === this.shown) {
      return;
    }
    this.shown = key;
    for (const line of ['north', 'south'] as const) {
      const stations = network[line];
      const items = stations.map((station) => this.stopFor(station, station.id === at));
      const list = this.lines[line];
      // Moving a button would take the focus away from it.
      if (
        items.length !== list.children.length ||
        items.some((item, i) => item !== list.children[i])
      ) {
        list.replaceChildren(...items);
      }
    }
    this.mini.replaceChildren(
      ...(['north', 'south'] as const).flatMap((line) =>
        network[line].map((station, i, { length }) => {
          const dot = document.createElementNS(SVG, 'circle');
          dot.setAttribute('cx', String(MINI_MIDDLE + (i - (length - 1) / 2) * MINI_STEP));
          dot.setAttribute('cy', String(MINI_LINES[line]));
          dot.setAttribute('r', station.id === at ? '7' : '4.5');
          dot.classList.toggle('care', station.needsCare);
          dot.classList.toggle('at', station.id === at);
          return dot;
        }),
      ),
    );
  }

  /** So many trains run on the ring, at the same distance from each other. */
  showTrains(count: number): void {
    for (const ring of this.rings) {
      const gap = RING / Math.max(1, count);
      const wanted = Number(ring.getAttribute('data-length') ?? 1);
      const length = Math.min(wanted, wanted * gap * 0.25);
      ring.setAttribute('visibility', count === 0 ? 'hidden' : 'visible');
      ring.setAttribute('stroke-dasharray', `${String(length)} ${String(gap - length)}`);
      ring.setAttribute('stroke-dashoffset', String(length / 2));
    }
  }

  private stopFor(station: Station, isHere: boolean): HTMLElement {
    const { id, name, value, needsCare } = station;
    let stop = this.stops.get(id);
    if (stop === undefined) {
      stop = makeStop(() => {
        this.onPick(id);
      });
      const item = document.createElement('li');
      item.append(stop.button);
      this.stops.set(id, stop);
    }
    stop.name.textContent = name;
    stop.value.textContent = value;
    stop.button.classList.toggle('care', needsCare);
    stop.button.classList.toggle('at', isHere);
    return stop.button.parentElement ?? stop.button;
  }
}

/** The piece of a line on the card of a place: its station, and those before and after it. */
export class Ride {
  private readonly stops: readonly [Stop, Stop, Stop];
  private ids: readonly (string | null)[] = [];

  constructor(
    private readonly strip: HTMLElement,
    onPick: (id: string) => void,
  ) {
    const stop = (i: number): Stop =>
      makeStop(() => {
        const id = this.ids[i];
        if (id) {
          onPick(id);
        }
      });
    this.stops = [stop(0), stop(1), stop(2)];
    strip.append(...this.stops.map(({ button }) => button));
  }

  show(network: Network, id: string | null): void {
    const ride = id === null ? null : rideFrom(network, id);
    this.strip.hidden = ride === null;
    if (ride === null) {
      return;
    }
    const stations = [ride.west, ride.at, ride.east];
    this.ids = stations.map((station) => station?.id ?? null);
    this.strip.dataset.line = ride.line;
    this.strip.dataset.end = ride.west === null ? 'west' : ride.east === null ? 'east' : '';
    this.stops.forEach(({ button, name }, i) => {
      const station = stations[i];
      button.classList.toggle('none', !station);
      button.disabled = !station;
      button.classList.toggle('care', station?.needsCare ?? false);
      if (name.textContent !== (station?.name ?? '')) {
        name.textContent = station?.name ?? '';
      }
    });
  }
}
