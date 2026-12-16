import type { Color } from 'three';

/** From a cool blue for 0 over yellow to red for 1. */
export function heat(color: Color, share: number, lightness = 0.5): void {
  color.setHSL(0.56 * (1 - share), 0.35 + 0.5 * share, lightness);
}
