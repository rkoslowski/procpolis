import * as THREE from 'three';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import type { CityLayout } from '../layout/districts';
import { GROUND } from '../store/fs-store';

const MAX_LABELS = 60;
/** Something gets a name once it is about this wide on screen, in pixels. */
const MIN_WIDTH = 90;
/** Folders are many, so they have to be larger. */
const MIN_FOLDER_WIDTH = 420;
const LINE_HEIGHT = 18;
/** The name of a folder floats over the roofs in its middle. */
const ABOVE = 9;
/** Rough width of one character of the label font, in pixels. Only used to avoid overlaps. */
const CHARACTER_WIDTH = 7.5;

/** Something that can have its name written over it. */
export interface Nameable {
  /** Where the name goes. */
  readonly at: THREE.Vector3;
  readonly width: number;
  /** Sanitized text. Only asked for if there is room, because sanitizing takes time. */
  readonly name: () => string;
  /** Written on a sign. Only for landmarks, or there would be signs everywhere. */
  readonly isSign?: boolean;
}

/** What matters more gets its name first. */
const Rank = { Sign: 0, Place: 1, Folder: 2 } as const;

interface Label {
  readonly at: THREE.Vector3;
  readonly text: string;
  readonly rank: number;
}

/**
 * Names of the directories and places that are large enough on screen, as HTML elements over the
 * canvas. Zooming in reveals deeper directories.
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

  /** Chooses what to name. `nameOf` must return sanitized text. */
  choose(
    layout: CityLayout,
    kinds: Uint8Array,
    places: readonly Nameable[],
    camera: THREE.PerspectiveCamera,
    nameOf: (row: number) => string,
  ): void {
    const height = this.container.clientHeight;
    const width = this.container.clientWidth;
    // Pixels per world unit at distance 1.
    const focal = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const sizeAt = (point: THREE.Vector3, w: number): number =>
      (w * focal) / Math.max(camera.position.distanceTo(point), 1e-3);

    const candidates = places
      .map(({ at, width: w, name, isSign }) => ({
        ...{ at, name, size: sizeAt(at, w) },
        rank: isSign === true ? Rank.Sign : (Rank.Place as number),
      }))
      .filter(({ size }) => size >= MIN_WIDTH);
    const open = [GROUND];
    for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
      for (const row of layout.children(dir)) {
        if (kinds[row] !== EntityKind.Dir) {
          continue;
        }
        const x = layout.x[row] ?? 0;
        const z = layout.z[row] ?? 0;
        const base = layout.base[row] ?? 0;
        const w = layout.width[row] ?? 0;
        const d = layout.depth[row] ?? 0;
        // The nearest point of the directory, so one the camera stands in is open.
        const nearX = THREE.MathUtils.clamp(camera.position.x, x, x + w);
        const nearZ = THREE.MathUtils.clamp(camera.position.z, z, z + d);
        this.point.set(nearX, base, nearZ);
        // Seen along the ground, a directory is only a line. Its name would hide the houses.
        const above = (camera.position.y - base) / camera.position.distanceTo(this.point);
        const size = sizeAt(this.point, Math.max(w, d)) * Math.min(1, 2.5 * above);
        if (size >= MIN_FOLDER_WIDTH) {
          const heart = layout.heart(row);
          const at = new THREE.Vector3(heart.x, base + ABOVE, heart.z);
          candidates.push({ at, name: () => nameOf(row), size, rank: Rank.Folder });
          open.push(row);
        }
      }
    }
    candidates.sort((a, b) => a.rank - b.rank || b.size - a.size);

    this.shown = [];
    const taken: { x: number; y: number; half: number }[] = [];
    for (const { at, name, rank } of candidates) {
      if (this.shown.length === MAX_LABELS) {
        break;
      }
      const spot = this.project(at, camera, width, height);
      if (spot === null || spot.x < 0 || spot.x > width || spot.y < 0 || spot.y > height) {
        continue;
      }
      const text = name();
      const half = (text.length * CHARACTER_WIDTH) / 2 + 4;
      const free = taken.every(
        (t) => Math.abs(t.x - spot.x) > t.half + half || Math.abs(t.y - spot.y) > LINE_HEIGHT,
      );
      if (free) {
        taken.push({ ...spot, half });
        this.shown.push({ at, text, rank });
      }
    }
    this.elements.forEach((element, i) => {
      element.textContent = this.shown[i]?.text ?? '';
      element.classList.toggle('sign', this.shown[i]?.rank === Rank.Sign);
    });
  }

  /** Moves the chosen names to where their things are on screen now. */
  place(camera: THREE.PerspectiveCamera): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.elements.forEach((element, i) => {
      const label = this.shown[i];
      const at = label && this.project(label.at, camera, width, height);
      element.hidden = !at;
      if (at) {
        element.style.transform = `translate(-50%, -50%) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
      }
    });
  }

  /** The screen position of a point, or null if it is behind the camera. */
  private project(
    point: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ): { x: number; y: number } | null {
    this.point.copy(point).project(camera);
    if (this.point.z > 1) {
      return null;
    }
    return { x: ((this.point.x + 1) / 2) * width, y: ((1 - this.point.y) / 2) * height };
  }
}
