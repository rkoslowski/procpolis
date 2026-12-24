/** One radio button per choice, the first one chosen. All of them can be seen without opening anything. */
export function addChoices(
  container: HTMLElement,
  names: readonly string[],
  onPick: (name: string) => void,
): void {
  names.forEach((name, i) => {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = container.id;
    input.checked = i === 0;
    input.addEventListener('change', () => {
      onPick(name);
    });
    const label = document.createElement('label');
    label.append(input, ` ${name}`);
    container.append(label);
  });
}
