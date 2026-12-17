import type { Color } from 'three';

/** Colors of lens categories, in order. */
export const LENS_COLORS = [0xff6b6b, 0xffa94d, 0xffe066, 0x69db7c, 0x4dd0e1, 0x748ffc, 0xe599f7];

/** From a cool blue for 0 over yellow to red for 1. */
export function heat(color: Color, share: number, lightness = 0.5): void {
  color.setHSL(0.56 * (1 - share), 0.35 + 0.5 * share, lightness);
}
