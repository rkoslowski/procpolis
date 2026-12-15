import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

import { pickRow, type CityLayout } from '../layout/treemap';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
import { Labels } from './labels';

const BACKGROUND = 0x0b1020;
/** Choosing labels looks at many directories; moving the chosen ones is cheap. */
const LABEL_INTERVAL_MS = 200;
/** Buildings at least this tall get the warmest color. */
const TALLEST = 45;
/** How long a building that changed stays lit, and how brightly. Above 1 is brighter than white. */
const GLOW_MS = 1500;
const GLOW = 2.5;
/** With more changed rows than this, one upload of the whole buffer beats many small ones. */
const MAX_UPDATE_RANGES = 2000;

/**
 * The Three.js scene. One InstancedMesh draws the whole city in a single draw call: instance n is
 * store row n, a flat slab for a directory and a tower for a file. The alternative, one Mesh per
 * building, costs a draw call each and stops scaling at a few thousand buildings.
 */
export class City {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.5, 5000);
  private readonly controls: MapControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  /** A unit cube with its corner at the origin, like the boxes in CityLayout. */
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
  private readonly material = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  private readonly labels: Labels;
  private labelsDue = 0;
  private mesh: THREE.InstancedMesh | null = null;
  private layout: CityLayout | null = null;
  private store: FsStore | null = null;
  private readonly color = new THREE.Color();
  /** When each lit building goes back to normal, soonest first. */
  private readonly glowUntil = new Map<number, number>();
  /** Attributes that the next frame uploads completely. */
  private readonly uploadAll = new Set<THREE.InstancedBufferAttribute>();
  private side = 0;
  private cameraMoved = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    labelContainer: HTMLElement,
  ) {
    this.labels = new Labels(labelContainer);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.scene.background = new THREE.Color(BACKGROUND);
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202030, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(80, 160, 60);
    this.scene.add(sun);

    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.zoomToCursor = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;

    this.controls.addEventListener('start', () => {
      this.cameraMoved = true;
    });

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /**
   * Shows the city. `changed` are the rows whose boxes are different since the last call; a new
   * `layout` object replaces everything.
   */
  update(layout: CityLayout, store: FsStore, changed: readonly number[]): void {
    const previous = this.layout;
    this.layout = layout;
    this.store = store;
    if (layout.side !== this.side) {
      this.side = layout.side;
      this.fitCamera();
    }
    const capacity = this.mesh?.instanceMatrix.count ?? 0;
    if (this.mesh === null || layout !== previous || store.rowCount > capacity) {
      this.rebuild(store.rowCount);
      return;
    }
    this.mesh.count = store.rowCount;
    for (const row of changed) {
      this.writeBox(this.mesh, row);
      this.writeColor(this.mesh, row);
    }
    this.upload(this.mesh.instanceMatrix, changed);
    this.upload(this.mesh.instanceColor, changed);
  }

  /** Lights up buildings that just changed. */
  highlight(rows: readonly number[], now: number): void {
    if (this.mesh === null) {
      return;
    }
    for (const row of rows) {
      // Deleting first moves the row to the end, so the map stays ordered by time.
      this.glowUntil.delete(row);
      this.glowUntil.set(row, now + GLOW_MS);
      this.writeColor(this.mesh, row);
    }
    this.upload(this.mesh.instanceColor, rows);
  }

  /** Allocates the instances anew, with room for a quarter more, and writes all of them. */
  private rebuild(rowCount: number): void {
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.dispose(); // frees the instance buffers; geometry and material are shared
    }
    this.glowUntil.clear();
    const capacity = Math.ceil(rowCount * 1.25);
    const mesh = new THREE.InstancedMesh(this.unitBox, this.material, capacity);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.count = rowCount;
    // Three.js would compute the bounds from every instance; the city always fills its square.
    mesh.frustumCulled = false;
    for (let row = 0; row < rowCount; row++) {
      this.writeBox(mesh, row);
      this.writeColor(mesh, row);
    }
    this.mesh = mesh;
    this.scene.add(mesh);
    this.labelsDue = 0;
  }

  private writeBox(mesh: THREE.InstancedMesh, row: number): void {
    const layout = this.layout;
    if (layout === null) {
      return;
    }
    // A 4x4 matrix in column order that only scales and moves. Writing it directly takes a
    // fraction of the time of Matrix4.compose(), which also handles rotation.
    const matrices = mesh.instanceMatrix.array;
    const m = row * 16;
    matrices[m] = layout.width[row] ?? 0;
    matrices[m + 5] = layout.height[row] ?? 0;
    matrices[m + 10] = layout.depth[row] ?? 0;
    matrices[m + 12] = layout.x[row] ?? 0;
    matrices[m + 13] = layout.base[row] ?? 0;
    matrices[m + 14] = layout.z[row] ?? 0;
    matrices[m + 15] = 1;
  }

  private writeColor(mesh: THREE.InstancedMesh, row: number): void {
    if (this.glowUntil.has(row)) {
      this.color.setScalar(GLOW);
    } else if (this.store?.kinds[row] === EntityKind.Dir) {
      // Deeper directories stand higher and are lighter.
      const base = this.layout?.base[row] ?? 0;
      this.color.setHSL(0.61, 0.35, Math.min(0.4, 0.12 + 0.05 * base));
    } else {
      const t = Math.min(1, (this.layout?.height[row] ?? 0) / TALLEST);
      this.color.setHSL(0.6 - 0.52 * t, 0.65, 0.5 + 0.1 * t);
    }
    if (mesh.instanceColor !== null) {
      this.color.toArray(mesh.instanceColor.array, row * 3);
    }
  }

  /** Sends the given rows to the GPU with the next frame, or everything if there are many. */
  private upload(attribute: THREE.InstancedBufferAttribute | null, rows: readonly number[]): void {
    if (attribute === null || rows.length === 0) {
      return;
    }
    attribute.needsUpdate = true;
    if (attribute.updateRanges.length + rows.length > MAX_UPDATE_RANGES) {
      this.uploadAll.add(attribute);
    }
    if (this.uploadAll.has(attribute)) {
      attribute.clearUpdateRanges(); // no range means the whole buffer
      return;
    }
    for (const row of rows) {
      // Three.js merges neighboring ranges itself.
      attribute.addUpdateRange(row * attribute.itemSize, attribute.itemSize);
    }
  }

  private fadeGlow(now: number): void {
    const done: number[] = [];
    for (const [row, until] of this.glowUntil) {
      if (until > now) {
        break;
      }
      this.glowUntil.delete(row);
      done.push(row);
    }
    if (this.mesh !== null && done.length > 0) {
      for (const row of done) {
        this.writeColor(this.mesh, row);
      }
      this.upload(this.mesh.instanceColor, done);
    }
  }

  /** The store row of the building or district under a screen point, or null. */
  pick(clientX: number, clientY: number): number | null {
    if (this.layout === null) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return pickRow(this.layout, this.raycaster.ray);
  }

  /** Draws continuously. `beforeFrame` runs first; its time is that of performance.now(). */
  start(beforeFrame: (now: number) => void): void {
    this.renderer.setAnimationLoop((now) => {
      beforeFrame(now);
      this.fadeGlow(now);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.uploadAll.clear();
      if (this.layout === null || this.store === null) {
        return;
      }
      if (now >= this.labelsDue) {
        const { names } = this.store;
        this.labels.choose(this.layout, this.store.kinds, this.camera, (row) =>
          displayName(names[row] ?? '', 40),
        );
        this.labelsDue = now + LABEL_INTERVAL_MS;
      }
      this.labels.place(this.layout, this.camera);
    });
  }

  /** Adapts the view to the size of the city, which can grow during a scan. */
  private fitCamera(): void {
    const distance = Math.max(40, this.side);
    // The city may be 50 or 10,000 units across, so the view range follows its size.
    this.camera.near = distance / 5000;
    this.camera.far = distance * 6;
    this.camera.updateProjectionMatrix();
    this.controls.maxDistance = distance * 3;
    if (!this.cameraMoved) {
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, distance * 0.95, distance * 0.8);
    }
  }

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
