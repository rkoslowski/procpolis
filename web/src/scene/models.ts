import * as THREE from 'three';

import { Building, STAGES, stageOf } from '../layout/buildings';
import type { CityLayout } from '../layout/districts';
import { bareOf, joinedOf, shapeOf } from '../layout/houses';
import { CELL, FLOOR } from '../layout/plots';
import { plotsAround, treesOn } from '../layout/ground';
import type { Box } from '../layout/treemap';
import { GROUND } from '../store/fs-store';
import { build, hasModel, type Built } from './kit';
import { houseMaterial } from './kit/material';
import { PARK_HEIGHT } from './kit/park';
import { buildSection, Style } from './kit/section';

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
/** For so long, new models are built in one picture. The others follow in the next ones. */
const BUILD_MS = 5;
/** More models than these aren't kept, unless they are in sight: about 250 MB. */
const MOST_KEPT = 400;

interface Candidate extends Box {
  /** The file, or null for trees. */
  readonly row: number | null;
  readonly distance: number;
  /** Which model: building, then stage. Or what modelOf() gives. */
  readonly model: number;
  /** Quarter turns clockwise, seen from above. */
  readonly turns: number;
  readonly size: number;
}

/** Numbers of models from here on are sections of a house. */
const SECTIONS = 1 << 19;
/** Quarter turns clockwise. */
const TURNS = [0, 1, 2, 3].map((turns) =>
  new THREE.Matrix4().makeRotationY((-turns * Math.PI) / 2),
) as [THREE.Matrix4, ...THREE.Matrix4[]];
/** Neighbors have slightly different fronts. */
const VARIANTS = 3;

/** The number of the model of a section: its shape in 12 bits, then the variant, the floors and the style. */
const modelOf = (shape: number, variant: number, floors: number, style: Style): number =>
  SECTIONS | shape | (variant << 12) | (floors << 14) | (style << 18);

/** Builds the model with this number. */
function buildModel(model: number, detailed: boolean): Built {
  if (model < SECTIONS) {
    return build(Math.floor(model / STAGES) as Building, model % STAGES, detailed);
  }
  return buildSection(
    {
      joined: joinedOf(model),
      bare: bareOf(model),
      variant: (model >> 12) & 3,
      floors: (model >> 14) & 15,
      style: ((model >> 18) & 1) as Style,
    },
    detailed,
  );
}

/** How high the edge of the roof is, compared with the whole building: the highest point at a corner. */
function eavesOf(geometry: THREE.BufferGeometry): number {
  const at = geometry.getAttribute('position');
  const isOutside = (share: number): boolean => Math.abs(share - 0.5) > 0.36;
  let eaves = 0;
  for (let i = 0; i < at.count; i++) {
    if (isOutside(at.getX(i)) && isOutside(at.getZ(i))) {
      eaves = Math.max(eaves, at.getY(i));
    }
  }
  return eaves > 0 ? Math.min(1, eaves) : 1;
}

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
  /** Whether models are missing that still have to be built: then it is worth choosing again right away. */
  isBehind = false;
  private buildUntil = 0;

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
  ): number[] {
    const candidates = this.near(layout, camera, screenHeight);
    const chosen = new Map<Batch, Candidate[]>();
    let simpleLeft = SIMPLE_BUDGET;
    let detailedLeft = DETAILED_BUDGET;
    const now = new Map<number, number>();
    this.reach = Infinity;
    this.isBehind = false;
    this.buildUntil = performance.now() + BUILD_MS;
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
      this.fill(batch, chosen.get(batch) ?? [], paint, lit);
    }
    this.forget();
    this.triangles = SIMPLE_BUDGET - simpleLeft + DETAILED_BUDGET - detailedLeft;
    const before = this.shown;
    this.shown = now;
    return [...before.keys()]
      .filter((row) => !now.has(row))
      .concat([...now.keys()].filter((row) => !before.has(row)));
  }

  /** Colors the models again after a lens, a glow or the light in their windows changed. */
  repaint(paint: (row: number) => THREE.Color | null, lit: (row: number) => number): void {
    for (const { mesh, shown } of this.batches.values()) {
      shown.forEach(({ row }, i) => {
        this.dress(mesh, i, row, paint, lit);
      });
    }
  }

  /** Writes how one of them looks. */
  private dress(
    { geometry }: THREE.InstancedMesh,
    i: number,
    row: number | null,
    paint: (row: number) => THREE.Color | null,
    lit: (row: number) => number,
  ): void {
    const state = geometry.getAttribute('state') as THREE.InstancedBufferAttribute;
    const lights = geometry.getAttribute('lit') as THREE.InstancedBufferAttribute;
    const color = row === null ? null : paint(row);
    state.setXYZW(i, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0, color === null ? 0 : 1);
    lights.setX(i, row === null ? 0 : lit(row));
    state.needsUpdate = true;
    lights.needsUpdate = true;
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
        // Nothing in a folder is larger than the folder, or taller than its highest building.
        const size =
          (Math.max(Math.min(width, depth), top - base) * focal) / Math.max(distance, 0.1);
        if (size < SIMPLE_FROM || !this.frustum.intersectsBox(this.box)) {
          continue;
        }
        if (isFolder) {
          open.push(row);
        } else {
          const height = layout.height[row] ?? 0;
          const section = layout.sections[row] ?? 0;
          if (section === 0) {
            const model = building * STAGES + stageOf(height);
            found.push({ row, x, z, base, width, depth, height, distance, size, model, turns: 0 });
            continue;
          }
          // The model of a section fills the whole plot.
          const half = layout.halfOf(row);
          const step = layout.start[row] ?? 0;
          const style = building === Building.Source ? Style.Office : Style.Tenement;
          const { shape, turns } = shapeOf(section);
          found.push({
            ...{ row, base, height, distance, size, turns, width: CELL, depth: CELL },
            x: half.xOf(half.path.columnOf(step)),
            z: half.zOf(half.path.lineOf(step)),
            model: modelOf(shape, row % VARIANTS, layout.floors[row] ?? 0, style),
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
    for (const half of reach === 0 ? [] : [layout.north, layout.south]) {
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
            ...{ row: null, x, z, base: FLOOR, width: CELL, depth: CELL, height },
            ...{ distance, size, model: kind * STAGES + trees.group, turns: 0 },
          });
        }
      });
    }
  }

  /** Models are built when they are needed for the first time, or null if there is no time for it in this picture. */
  private batch(model: number, detailed: boolean): Batch | null {
    const key = `${String(model)}${detailed ? 'd' : 's'}`;
    let batch = this.batches.get(key);
    if (batch === undefined) {
      if (performance.now() >= this.buildUntil) {
        this.isBehind = true;
        return null;
      }
      const built = buildModel(model, detailed);
      batch = {
        built,
        eaves: eavesOf(built.geometry),
        mesh: this.mesh(built.geometry, FIRST_CAPACITY),
        shown: [],
      };
      this.batches.set(key, batch);
    }
    return batch;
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
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.frustumCulled = false; // choose() already did it, one by one
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private fill(
    batch: Batch,
    shown: readonly Candidate[],
    paint: (row: number) => THREE.Color | null,
    lit: (row: number) => number,
  ): void {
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
    shown.forEach(({ row, x, z, base, width, depth, height, turns }, i) => {
      this.matrix.makeScale(width, height, depth).setPosition(x, base, z);
      if (turns > 0) {
        // Around the middle of the plot.
        this.matrix
          .setPosition(-width / 2, 0, -depth / 2)
          .premultiply(TURNS[turns] ?? TURNS[0])
          .premultiply(this.moved.makeTranslation(x + width / 2, base, z + depth / 2));
      }
      mesh.setMatrixAt(i, this.matrix);
      this.dress(mesh, i, row, paint, lit);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}
