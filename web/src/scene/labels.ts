import * as THREE from 'three';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import type { CityLayout } from '../layout/treemap';
import { GROUND } from '../store/fs-store';

const MAX_LABELS = 60;
/** A directory gets a name once it is about this wide on screen, in pixels. */
const MIN_WIDTH = 90;
const LINE_HEIGHT = 18;
/** Rough width of one character of the label font, in pixels. Only used to avoid overlaps. */
const CHARACTER_WIDTH = 7;

interface Label {
  readonly row: number;
  readonly text: string;
}

/**
 * Names of the directories that are large enough on screen, as HTML elements over the canvas.
 * Zooming in reveals deeper directories.
 *
 * Only directories that pass the size test are opened, so the search never walks the whole city.
 */
export class Labels {
  private readonly elements: HTMLElement[] = [];
  private shown: Label[] = [];
  private readonly point = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {
    for (let i = 0; i < MAX_LABELS; i++) {
      const element = document.createElement('div');
      element.hidden = true;
      this.elements.push(element);
    }
    container.append(...this.elements);
  }

  /** Chooses which directories to name. `nameOf` must return sanitized text. */
  choose(
    layout: CityLayout,
    kinds: Uint8Array,
    camera: THREE.PerspectiveCamera,
    nameOf: (row: number) => string,
  ): void {
    const height = this.container.clientHeight;
    const width = this.container.clientWidth;
    // Pixels per world unit at distance 1.
    const focal = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const candidates: { row: number; size: number }[] = [];
    const open = [GROUND];
    for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
      for (const row of layout.children(dir)) {
        if (kinds[row] !== EntityKind.Dir) {
          continue;
        }
        const w = layout.width[row] ?? 0;
        const d = layout.depth[row] ?? 0;
        // Distance to the nearest point of the directory, so one the camera stands in is open.
        const x = THREE.MathUtils.clamp(
          camera.position.x,
          layout.x[row] ?? 0,
          (layout.x[row] ?? 0) + w,
        );
        const z = THREE.MathUtils.clamp(
          camera.position.z,
          layout.z[row] ?? 0,
          (layout.z[row] ?? 0) + d,
        );
        const distance = camera.position.distanceTo(this.point.set(x, layout.base[row] ?? 0, z));
        const size = (Math.max(w, d) * focal) / Math.max(distance, 1e-3);
        if (size >= MIN_WIDTH) {
          candidates.push({ row, size });
          open.push(row);
        }
      }
    }
    candidates.sort((a, b) => b.size - a.size);

    this.shown = [];
    const taken: { x: number; y: number; half: number }[] = [];
    for (const { row } of candidates) {
      if (this.shown.length === MAX_LABELS) {
        break;
      }
      const at = this.project(layout, row, camera, width, height);
      if (at === null || at.x < 0 || at.x > width || at.y < 0 || at.y > height) {
        continue;
      }
      const text = nameOf(row);
      const half = (text.length * CHARACTER_WIDTH) / 2 + 4;
      const free = taken.every(
        (t) => Math.abs(t.x - at.x) > t.half + half || Math.abs(t.y - at.y) > LINE_HEIGHT,
      );
      if (free) {
        taken.push({ ...at, half });
        this.shown.push({ row, text });
      }
    }
    this.elements.forEach((element, i) => {
      element.textContent = this.shown[i]?.text ?? '';
    });
  }

  /** Moves the chosen names to where their directories are on screen now. */
  place(layout: CityLayout, camera: THREE.PerspectiveCamera): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.elements.forEach((element, i) => {
      const label = this.shown[i];
      const at = label && this.project(layout, label.row, camera, width, height);
      element.hidden = !at;
      if (at) {
        element.style.transform = `translate(-50%, -50%) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
      }
    });
  }

  /** Screen position of the middle of a directory's far edge, or null if it can't be seen. */
  private project(
    layout: CityLayout,
    row: number,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ): { x: number; y: number } | null {
    this.point
      .set(
        (layout.x[row] ?? 0) + (layout.width[row] ?? 0) / 2,
        layout.base[row] ?? 0,
        layout.z[row] ?? 0,
      )
      .project(camera);
    // Behind the camera, or deleted since the names were chosen.
    if (this.point.z > 1 || layout.width[row] === 0) {
      return null;
    }
    return { x: ((this.point.x + 1) / 2) * width, y: ((1 - this.point.y) / 2) * height };
  }
}
