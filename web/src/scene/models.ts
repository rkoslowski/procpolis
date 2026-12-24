import * as THREE from 'three';

import { Building, stageOf } from '../layout/buildings';
import type { CityLayout } from '../layout/districts';
import { shapeOf } from '../layout/houses';
import { CELL, FLOOR } from '../layout/plots';
import { plotsAround, treesOn } from '../layout/ground';
import type { Box } from '../layout/treemap';
import { GROUND } from '../store/fs-store';
import { hasModel, type Built } from './kit';
import { houseMaterial } from './kit/material';
import { modelOf, sectionOf, unpack } from './kit/numbered';
import { PARK_HEIGHT } from './kit/park';
import { Style } from './kit/section';
import { keyOf, Workshop } from './kit/workshop';
import { RISE_SECONDS, riseShadow, sinkFrom, STILL, type Rise } from './rise';
import { keepSlots, Writer } from './slots';

/** A building gets a model once it is about this large on screen, in pixels, … */
const SIMPLE_FROM = 16;
/** … and the detailed one from here. */
const DETAILED_FROM = 120;
/** Triangles per level and frame. The nearest come first, and what doesn't fit stays simpler. */
const SIMPLE_BUDGET = 1_100_000;
const DETAILED_BUDGET = 1_500_000;
/** Looks a little further than the camera, so turning it doesn't uncover boxes at the edge. */
const MARGIN = 1.15;
const FIRST_CAPACITY = 64;
/** More models than these aren't kept, unless they are in sight: about 250 MB. */
const MOST_KEPT = 400;

interface Candidate extends Box {
  /** The file, or null for trees. */
  readonly row: number | null;
  /** Tells it from all others: the file, or a negative number for trees. */
  readonly key: number;
  readonly distance: number;
  /** Which model, see kit/numbered.ts. */
  readonly model: number;
  /** Quarter turns clockwise, seen from above. */
  readonly turns: number;
  readonly size: number;
  /** Since when it sinks into the ground, in seconds, because its file is gone. */
  readonly sinksSince?: number;
}

/** What happened to houses since the last choice. */
export interface Moves {
  /** In seconds. */
  readonly now: number;
  /** The rows whose house isn't any more where it was. */
  readonly gone: ReadonlySet<number>;
  /** How those that are new get there. */
  readonly rising: ReadonlyMap<number, Rise>;
}

/** Below the keys of all trees. */
const FIRST_SINKING = -1e9;

/** Quarter turns clockwise. */
const TURNS = [0, 1, 2, 3].map((turns) =>
  new THREE.Matrix4().makeRotationY((-turns * Math.PI) / 2),
) as [THREE.Matrix4, ...THREE.Matrix4[]];
/** Neighbors have slightly different fronts. */
const VARIANTS = 3;

/** One model at one level of detail, drawn many times. */
interface Batch {
  readonly built: Built;
  readonly eaves: number;
  mesh: THREE.InstancedMesh;
  shown: readonly Candidate[];
}

/**
 * The buildings near the camera as real models (ADR 0033). Every file also has a box in the one big mesh of
 * City; that of a file shown here is hidden.
 *
 * The budgets are fixed, so a frame costs the same whether the city has a thousand files or a million.
 */
export class Models {
  readonly group = new THREE.Group();
  private readonly material = houseMaterial();
  private readonly batches = new Map<string, Batch>();
  /** The rows that have a model now, with the height of the edge of its roof. */
  private shown: ReadonlyMap<number, number> = new Map();
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly moved = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  private readonly wide = new THREE.PerspectiveCamera();
  /** Triangles in the last choice. */
  triangles = 0;
  /** How far away the last choice ended for want of triangles. */
  reach = Infinity;
  private readonly workshop = new Workshop();
  private sunk = 0;

  /** Whether new models are ready: then it is worth choosing again. */
  get hasNews(): boolean {
    return this.workshop.hasNews;
  }

  /** Up to which distance something gets a model, per unit of its height. */
  static perHeight(camera: THREE.PerspectiveCamera, screenHeight: number): number {
    return Models.focal(camera, screenHeight) / SIMPLE_FROM;
  }

  /** Pixels per unit at distance 1. */
  private static focal(camera: THREE.PerspectiveCamera, screenHeight: number): number {
    return screenHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  }

  /** The rows that have a model now. */
  get rows(): Iterable<number> {
    return this.shown.keys();
  }

  /** For measuring: how many models there are, and how large they are together. */
  get count(): string {
    const built = [...this.batches.values()].map((batch) => batch.built);
    const bytes = built.reduce(
      (sum, { geometry }) =>
        Object.values(geometry.attributes).reduce((all, { array }) => all + array.byteLength, sum),
      0,
    );
    return `${String(built.length)} models, ${(bytes / 1e6).toFixed(0)} MB`;
  }

  has(row: number): boolean {
    return this.shown.has(row);
  }

  /** The height of the edge of the roof, compared with the whole building. A box has it at the top. */
  eaves(row: number): number {
    return this.shown.get(row) ?? 1;
  }

  /**
   * Chooses again who gets a model. `paint` gives the color that a lens or a glow puts over a building, or
   * null. Returns the rows that are shown now and weren't before, or the other way round.
   */
  choose(
    layout: CityLayout,
    camera: THREE.PerspectiveCamera,
    screenHeight: number,
    paint: (row: number) => THREE.Color | null,
    lit: (row: number) => number,
    moves: Moves,
  ): number[] {
    this.unload();
    const candidates = this.near(layout, camera, screenHeight);
    const chosen = this.sinking(moves);
    let simpleLeft = SIMPLE_BUDGET;
    let detailedLeft = DETAILED_BUDGET;
    const now = new Map<number, number>();
    this.reach = Infinity;
    for (const candidate of candidates) {
      const { row, model, size } = candidate;
      const simple = this.batch(model, false);
      if (simple === null) {
        continue; // stays a box for now
      }
      const detailed = size >= DETAILED_FROM ? this.batch(model, true) : null;
      let batch = simple;
      if (detailed !== null && detailed.built.triangles <= detailedLeft) {
        batch = detailed;
        detailedLeft -= detailed.built.triangles;
      } else if (simple.built.triangles <= simpleLeft) {
        simpleLeft -= simple.built.triangles;
      } else {
        this.reach = candidate.distance;
        break;
      }
      if (row !== null) {
        now.set(row, batch.eaves);
      }
      const others = chosen.get(batch);
      if (others === undefined) {
        chosen.set(batch, [candidate]);
      } else {
        others.push(candidate);
      }
    }
    for (const batch of this.batches.values()) {
      this.fill(batch, chosen.get(batch) ?? [], paint, lit, moves.rising);
    }
    this.forget();
    this.triangles = SIMPLE_BUDGET - simpleLeft + DETAILED_BUDGET - detailedLeft;
    const before = this.shown;
    this.shown = now;
    return [...before.keys()]
      .filter((row) => !now.has(row))
      .concat([...now.keys()].filter((row) => !before.has(row)));
  }

  /** The models that are on their way into the ground: those of files that are gone now, and earlier ones. */
  private sinking({ now, gone }: Moves): Map<Batch, Candidate[]> {
    const found = new Map<Batch, Candidate[]>();
    for (const batch of this.batches.values()) {
      const down = batch.shown.flatMap((one): Candidate[] => {
        if (one.sinksSince !== undefined) {
          return now - one.sinksSince < RISE_SECONDS ? [one] : [];
        }
        if (one.row === null || !gone.has(one.row)) {
          return [];
        }
        this.sunk += 1;
        return [{ ...one, row: null, key: FIRST_SINKING - this.sunk, sinksSince: now }];
      });
      if (down.length > 0) {
        found.set(batch, down);
      }
    }
    return found;
  }

  /** Colors the models again after a lens, a glow or the light in their windows changed. */
  repaint(paint: (row: number) => THREE.Color | null, lit: (row: number) => number): void {
    for (const { mesh, shown } of this.batches.values()) {
      this.dress(mesh, shown, paint, lit);
    }
  }

  /** Writes how all of a batch look. */
  private dress(
    { geometry }: THREE.InstancedMesh,
    shown: readonly Candidate[],
    paint: (row: number) => THREE.Color | null,
    lit: (row: number) => number,
  ): void {
    const state = new Writer(geometry.getAttribute('state') as THREE.InstancedBufferAttribute);
    const lights = new Writer(geometry.getAttribute('lit') as THREE.InstancedBufferAttribute);
    shown.forEach(({ row }, i) => {
      const color = row === null ? null : paint(row);
      state.write(i * 4, color === null ? [0, 0, 0, 0] : [color.r, color.g, color.b, 1]);
      lights.write(i, [row === null ? 0 : lit(row)]);
    });
    state.finish();
    lights.finish();
  }

  /** Files with a model that are large enough on screen, the nearest first. */
  private near(
    layout: CityLayout,
    camera: THREE.PerspectiveCamera,
    screenHeight: number,
  ): Candidate[] {
    this.wide.copy(camera, false);
    this.wide.fov = camera.fov * MARGIN;
    this.wide.updateProjectionMatrix();
    this.wide.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(
      this.matrix.multiplyMatrices(this.wide.projectionMatrix, this.wide.matrixWorldInverse),
    );
    const focal = Models.focal(camera, screenHeight);
    const found: Candidate[] = [];
    const open = [GROUND];
    for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
      for (const row of layout.children(dir)) {
        const building = (layout.buildings[row] ?? Building.Unknown) as Building;
        const isFolder = building === Building.Folder;
        if (!isFolder && !hasModel(building)) {
          continue;
        }
        const x = layout.x[row] ?? 0;
        const z = layout.z[row] ?? 0;
        const base = layout.base[row] ?? 0;
        const width = layout.width[row] ?? 0;
        const depth = layout.depth[row] ?? 0;
        const top = layout.top[row] ?? base;
        this.box.min.set(x, base, z);
        this.box.max.set(x + width, top, z + depth);
        const distance = this.box.distanceToPoint(camera.position);
        // Nothing in a folder is wider than one plot, or taller than its highest building.
        const wide = Math.min(width, depth, isFolder ? CELL : Infinity);
        const size = (Math.max(wide, top - base) * focal) / Math.max(distance, 0.1);
        if (size < SIMPLE_FROM || !this.frustum.intersectsBox(this.box)) {
          continue;
        }
        if (isFolder) {
          open.push(row);
        } else {
          const height = layout.height[row] ?? 0;
          const section = layout.sections[row] ?? 0;
          if (section === 0) {
            const model = modelOf(building, stageOf(height));
            found.push({
              row,
              key: row,
              x,
              z,
              base,
              width,
              depth,
              height,
              distance,
              size,
              model,
              turns: 0,
            });
            continue;
          }
          // The model of a section fills the whole plot.
          const half = layout.halfOf(row);
          const step = layout.start[row] ?? 0;
          const style = building === Building.Source ? Style.Office : Style.Tenement;
          const { shape, turns } = shapeOf(section);
          found.push({
            ...{ row, key: row, base, height, distance, size, turns, width: CELL, depth: CELL },
            x: half.xOf(half.path.columnOf(step)),
            z: half.zOf(half.path.lineOf(step)),
            model: sectionOf(shape, row % VARIANTS, layout.floors[row] ?? 0, style),
          });
        }
      }
    }
    this.nearTrees(layout, camera, focal, found);
    return found.sort((a, b) => a.distance - b.distance);
  }

  /** The plots with trees, as far as they can be seen. */
  private nearTrees(
    layout: CityLayout,
    camera: THREE.PerspectiveCamera,
    focal: number,
    found: Candidate[],
  ): void {
    const height = CELL * PARK_HEIGHT;
    const { x: atX, y: atY, z: atZ } = camera.position;
    const far = (height * focal) / SIMPLE_FROM;
    const reach = Math.sqrt(Math.max(0, far ** 2 - Math.max(0, atY - height) ** 2));
    for (const [i, half] of (reach === 0 ? [] : [layout.north, layout.south]).entries()) {
      plotsAround(half, atX, atZ, reach, (step, x, z) => {
        const trees = treesOn(half, step);
        if (trees === null) {
          return;
        }
        this.box.min.set(x, FLOOR, z);
        this.box.max.set(x + CELL, FLOOR + height, z + CELL);
        const distance = this.box.distanceToPoint(camera.position);
        const size = (height * focal) / Math.max(distance, 0.1);
        if (size >= SIMPLE_FROM && this.frustum.intersectsBox(this.box)) {
          const kind = trees.isAvenue ? Building.Avenue : Building.Park;
          found.push({
            ...{
              row: null,
              key: -1 - (2 * step + i),
              x,
              z,
              base: FLOOR,
              width: CELL,
              depth: CELL,
              height,
            },
            ...{ distance, size, model: modelOf(kind, trees.group), turns: 0 },
          });
        }
      });
    }
  }

  /** A model, or null if it still has to be built. Then it is on order. */
  private batch(model: number, detailed: boolean): Batch | null {
    const batch = this.batches.get(keyOf({ model, detailed }));
    if (batch === undefined) {
      this.workshop.order({ model, detailed });
      return null;
    }
    return batch;
  }

  /** Takes in the models that are ready. */
  private unload(): void {
    for (const parcel of this.workshop.take()) {
      const built = unpack(parcel);
      this.batches.set(keyOf(parcel), {
        built,
        eaves: parcel.eaves,
        mesh: this.mesh(built.geometry, FIRST_CAPACITY),
        shown: [],
      });
    }
  }

  /** Frees the oldest models that nobody sees, if there are too many. */
  private forget(): void {
    for (const [key, { mesh, built, shown }] of this.batches) {
      if (this.batches.size <= MOST_KEPT) {
        return;
      }
      if (shown.length === 0) {
        this.group.remove(mesh);
        mesh.dispose();
        built.geometry.dispose();
        this.batches.delete(key);
      }
    }
  }

  private mesh(geometry: THREE.BufferGeometry, capacity: number): THREE.InstancedMesh {
    geometry.setAttribute(
      'state',
      new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4),
    );
    geometry.setAttribute('lit', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
    geometry.setAttribute(
      'rise',
      new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2),
    );
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.customDepthMaterial = riseShadow;
    mesh.frustumCulled = false; // choose() already did it, one by one
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private fill(
    batch: Batch,
    wanted: readonly Candidate[],
    paint: (row: number) => THREE.Color | null,
    lit: (row: number) => number,
    rising: ReadonlyMap<number, Rise>,
  ): void {
    const shown = keepSlots(batch.shown, wanted);
    batch.shown = shown;
    if (shown.length > batch.mesh.instanceMatrix.count) {
      this.group.remove(batch.mesh);
      batch.mesh.dispose();
      // The old buffer of `state` is freed with the geometry, which is uploaded again.
      batch.built.geometry.dispose();
      batch.mesh = this.mesh(batch.built.geometry, shown.length * 2);
    }
    const { mesh } = batch;
    mesh.count = shown.length;
    mesh.visible = shown.length > 0;
    if (shown.length === 0) {
      return;
    }
    const places = new Writer(mesh.instanceMatrix);
    shown.forEach(({ x, z, base, width, depth, height, turns }, i) => {
      this.matrix.makeScale(width, height, depth).setPosition(x, base, z);
      if (turns > 0) {
        // Around the middle of the plot.
        this.matrix
          .setPosition(-width / 2, 0, -depth / 2)
          .premultiply(TURNS[turns] ?? TURNS[0])
          .premultiply(this.moved.makeTranslation(x + width / 2, base, z + depth / 2));
      }
      places.write(i * 16, this.matrix.elements);
    });
    places.finish();
    const rises = new Writer(mesh.geometry.getAttribute('rise') as THREE.InstancedBufferAttribute);
    shown.forEach(({ row, sinksSince }, i) => {
      const rise = sinksSince === undefined ? rising.get(row ?? -1) : sinkFrom(sinksSince);
      rises.write(i * 2, rise ?? STILL);
    });
    rises.finish();
    this.dress(mesh, shown, paint, lit);
  }
}
