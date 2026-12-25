import type { RecordingSource } from '../net/recording-source';

/** "3:05" for 185 seconds. */
export function clockText(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${String(minutes)}:${rest}`;
}

/** The controls of a recording: play and pause, where it is, and how fast it goes. */
export class Player {
  /** Whether somebody holds the slider. Then it doesn't follow the time. */
  private isHeld = false;

  constructor(
    private readonly source: RecordingSource,
    private readonly toggle: HTMLButtonElement,
    private readonly slider: HTMLInputElement,
    private readonly time: HTMLOutputElement,
    speed: HTMLSelectElement,
  ) {
    slider.max = String(source.length);
    slider.step = String(Math.max(1, source.length / 1000));
    toggle.addEventListener('click', () => {
      if (source.isPlaying) {
        source.pause();
      } else {
        source.play();
      }
    });
    // Each jump goes through everything since the last complete state, so it waits until the slider is let go.
    slider.addEventListener('input', () => {
      this.isHeld = true;
      this.showTime(slider.valueAsNumber);
    });
    slider.addEventListener('change', () => {
      this.isHeld = false;
      source.seek(slider.valueAsNumber);
    });
    speed.addEventListener('change', () => {
      source.speed = Number(speed.value);
    });
    source.onStep = () => {
      this.refresh();
    };
    this.refresh();
  }

  private refresh(): void {
    const label = this.source.isPlaying ? 'Pause' : 'Play';
    if (this.toggle.textContent !== label) {
      this.toggle.textContent = label;
    }
    if (!this.isHeld) {
      this.slider.value = String(this.source.at);
      this.showTime(this.source.at);
    }
  }

  private showTime(at: number): void {
    const text = `${clockText(at)} of ${clockText(this.source.length)}`;
    if (this.time.value !== text) {
      this.time.value = text;
      this.slider.setAttribute('aria-valuetext', text);
    }
  }
}
