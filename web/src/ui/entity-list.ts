/** One line of an EntityList. All texts must already have gone through sanitize/displayName. */
export interface ListItem<Id = number> {
  /** What to go to on a click, or null if it is gone. */
  readonly id: Id | null;
  readonly name: string;
  /** A second, smaller line. */
  readonly detail: string;
  /** What it is, for the mark in front of it. Without one, there is no mark. */
  readonly kind?: 'place' | 'program' | 'file';
}

/** A list to click on: files and folders by their number, places by their text. */
export class EntityList<Id = number> {
  private readonly rows: {
    button: HTMLButtonElement;
    name: HTMLElement;
    detail: HTMLElement;
    id: Id | null;
  }[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly onPick: (id: Id) => void,
  ) {}

  /** Nothing moves while the pointer is on the list, or a click would hit the wrong line. */
  get busy(): boolean {
    return this.container.matches(':hover');
  }

  show(items: readonly ListItem<Id>[]): void {
    while (this.rows.length < items.length) {
      this.addRow();
    }
    this.rows.forEach((row, i) => {
      const item = items[i];
      const line = row.button.parentElement;
      if (line !== null) {
        line.hidden = item === undefined;
      }
      row.id = item?.id ?? null;
      row.button.disabled = row.id === null;
      row.name.textContent = item?.name ?? '';
      row.detail.textContent = item?.detail ?? '';
      row.button.dataset.kind = item?.kind ?? '';
    });
  }

  private addRow(): void {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    const detail = document.createElement('small');
    button.append(name, detail);
    const row = { button, name, detail, id: null };
    this.rows.push(row);
    button.addEventListener('click', () => {
      const { id } = this.rows.find((r) => r.button === button) ?? row;
      if (id !== null) {
        this.onPick(id);
      }
    });
    const line = document.createElement('li');
    line.append(button);
    this.container.append(line);
  }
}
