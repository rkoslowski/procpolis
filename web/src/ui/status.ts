export type StatusLevel = 'info' | 'ok' | 'error';

/** One line of connection status. Text goes in through textContent only. */
export class StatusLine {
  constructor(private readonly element: HTMLElement) {}

  set(level: StatusLevel, text: string): void {
    if (this.element.textContent !== text) {
      this.element.textContent = text; // only then, or a screen reader repeats it
    }
    this.element.dataset.level = level;
  }
}

/** Follows the pointer and names the building under it. */
export class Tooltip {
  constructor(private readonly element: HTMLElement) {}

  /** `text` must already have gone through sanitize/displayName. */
  show(text: string | null, x: number, y: number): void {
    if (text === null) {
      this.element.hidden = true;
      return;
    }
    this.element.textContent = text;
    // CSSOM property, not a style attribute: allowed by the CSP without 'unsafe-inline'.
    this.element.style.transform = `translate(${String(x + 14)}px, ${String(y + 14)}px)`;
    this.element.hidden = false;
  }
}
