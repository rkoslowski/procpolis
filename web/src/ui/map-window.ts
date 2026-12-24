type View = 'lines' | 'programs' | 'changes' | 'key' | 'results';
const VIEWS: readonly View[] = ['lines', 'programs', 'changes', 'key', 'results'];

interface Parts {
  readonly map: HTMLElement;
  readonly opener: HTMLButtonElement;
  readonly closer: HTMLButtonElement;
  readonly search: HTMLInputElement;
  readonly tabs: readonly HTMLButtonElement[];
  readonly viewOf: (view: View) => HTMLElement;
}

/** The large map: opens over the city, shows one of its views, and the results while somebody searches. */
export class MapWindow {
  private chosen: View = 'lines';

  /** `changed`: another view is open now, or something else was typed. `submit`: Enter was pressed in the search. */
  constructor(
    private readonly parts: Parts,
    private readonly changed: () => void,
    submit: () => void,
  ) {
    const { opener, closer, search, tabs } = parts;
    opener.addEventListener('click', () => {
      this.open();
    });
    closer.addEventListener('click', () => {
      this.close();
    });
    search.addEventListener('input', () => {
      this.refresh();
    });
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault(); // or it would press the button that has the focus next, and open the map again
        submit();
      }
    });
    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        this.chosen = VIEWS.find((view) => view === tab.dataset.view) ?? 'lines';
        search.value = '';
        this.refresh();
      });
    }
  }

  get isOpen(): boolean {
    return !this.parts.map.hidden;
  }

  /** What is searched for. Empty if nobody searches. */
  get text(): string {
    return this.parts.search.value.trim();
  }

  get view(): View {
    return this.text === '' ? this.chosen : 'results';
  }

  open(): void {
    const { map, opener, search } = this.parts;
    map.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    this.refresh();
    // On a phone, the focus would open the keyboard over the map.
    if (!window.matchMedia('(pointer: coarse)').matches) {
      search.focus();
    }
  }

  close(): void {
    const { map, opener, search } = this.parts;
    map.hidden = true;
    opener.setAttribute('aria-expanded', 'false');
    this.chosen = 'lines';
    search.value = '';
    opener.focus({ preventScroll: true });
  }

  /** One step back: first out of the search, then out of the map. */
  back(): void {
    if (this.text === '') {
      this.close();
    } else {
      this.parts.search.value = '';
      this.refresh();
    }
  }

  private refresh(): void {
    const { tabs, viewOf } = this.parts;
    for (const view of VIEWS) {
      viewOf(view).hidden = view !== this.view;
    }
    for (const tab of tabs) {
      tab.setAttribute('aria-pressed', String(tab.dataset.view === this.view));
    }
    this.changed();
  }
}
