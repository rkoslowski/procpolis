import type { Stop } from './tour';

interface Parts {
  readonly card: HTMLElement;
  readonly name: HTMLElement;
  readonly text: HTMLElement;
  readonly value: HTMLElement;
  /** Gets a dot per stop. */
  readonly line: HTMLElement;
  readonly back: HTMLButtonElement;
  readonly next: HTMLButtonElement;
  readonly end: HTMLButtonElement;
}

/** The card of the tour: where we are, what it is, and how to go on. */
export class TourCard {
  private stops: readonly Stop[] = [];
  private index = 0;

  /** `onStop` flies to a stop, and `onEnd` comes when the tour is over. */
  constructor(
    private readonly parts: Parts,
    private readonly onStop: (stop: Stop) => void,
    private readonly onEnd: () => void,
  ) {
    parts.back.addEventListener('click', () => {
      this.goTo(this.index - 1);
    });
    parts.next.addEventListener('click', () => {
      this.goTo(this.index + 1);
    });
    parts.end.addEventListener('click', () => {
      this.end();
    });
  }

  /** Where the tour is now, or null if there is none. */
  get stop(): Stop | null {
    return this.stops[this.index] ?? null;
  }

  start(stops: readonly Stop[]): void {
    this.stops = stops;
    this.parts.line.replaceChildren(...stops.map(() => document.createElement('i')));
    this.parts.card.hidden = false;
    this.goTo(0);
    this.parts.next.focus();
  }

  end(): void {
    if (this.stop !== null) {
      this.stops = [];
      this.parts.card.hidden = true;
      this.onEnd();
    }
  }

  /** The value of the place follows the system while somebody looks at it. */
  showValue(value: string): void {
    if (this.parts.value.textContent !== value) {
      this.parts.value.textContent = value;
    }
  }

  private goTo(index: number): void {
    const stop = this.stops[index];
    if (stop === undefined) {
      this.end(); // after the last one
      return;
    }
    this.index = index;
    const { name, text, line, back, next } = this.parts;
    name.textContent = stop.name;
    text.textContent = stop.text;
    [...line.children].forEach((dot, i) => {
      dot.classList.toggle('at', i === index);
    });
    back.disabled = index === 0;
    next.textContent = index === this.stops.length - 1 ? 'Look around yourself' : 'Next';
    this.onStop(stop);
  }
}
