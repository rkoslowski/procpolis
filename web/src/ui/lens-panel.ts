import { displayName } from '../sanitize/name';
import { formatCount } from './format';

function toCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** The categories of a lens, and how many members each has. */
interface Counted {
  readonly lens: { readonly categories: readonly string[] };
  readonly counts: ArrayLike<number>;
}

/** The legend of the current lens. Each category is a button that lists its members. */
export class Legend {
  /** The category whose members are listed. */
  category = 0;
  private counts: HTMLElement[] = [];
  private buttons: HTMLButtonElement[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly colors: readonly number[],
    private readonly onPick: () => void,
  ) {}

  /** Shows the categories of a lens, or nothing. */
  open(view: Counted | null): void {
    this.counts = [];
    this.buttons = [];
    // Start with one that has members, so the list below isn't empty without need.
    this.category = Math.max(
      0,
      Array.from(view?.counts ?? []).findIndex((count) => count > 0),
    );
    view?.lens.categories.forEach((label, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      const swatch = document.createElement('i');
      swatch.style.background = toCss(this.colors[i % this.colors.length] ?? 0);
      const name = document.createElement('span');
      name.textContent = displayName(label);
      const count = document.createElement('b');
      button.append(swatch, name, count);
      button.addEventListener('click', () => {
        this.category = i;
        this.onPick();
      });
      this.buttons.push(button);
      this.counts.push(count);
    });
    this.container.replaceChildren(...this.buttons);
    this.refresh(view);
  }

  refresh(view: Counted | null): void {
    this.counts.forEach((element, i) => {
      element.textContent = formatCount(view?.counts[i] ?? 0);
      this.buttons[i]?.setAttribute('aria-pressed', String(i === this.category));
    });
  }
}
