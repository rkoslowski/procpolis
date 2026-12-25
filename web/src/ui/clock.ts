/** "15:30" for 15.5. */
export function hourText(hour: number): string {
  const minutes = Math.round(hour * 60) % (24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export const hourOf = (date: Date): number => date.getHours() + date.getMinutes() / 60;

/** The control for the time of day: a slider, and a box to follow the clock instead. */
export class Clock {
  constructor(
    private readonly slider: HTMLInputElement,
    private readonly text: HTMLOutputElement,
    private readonly follows: HTMLInputElement,
    private readonly change: (hour: number) => void,
    private readonly now: () => Date = () => new Date(),
  ) {
    slider.addEventListener('input', () => {
      follows.checked = false; // whoever moves it wants another time
      this.show();
    });
    follows.addEventListener('change', () => {
      this.refresh();
    });
    this.show();
  }

  /** Moves on with the clock, if it should. */
  refresh(): void {
    if (this.follows.checked) {
      this.slider.value = String(hourOf(this.now()));
      this.show();
    }
  }

  /** Sets the light to what the slider says. */
  show(): void {
    const hour = this.slider.valueAsNumber;
    this.text.value = hourText(hour);
    this.change(hour);
  }
}
