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

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /** Replaces the whole city. */
  show(layout: CityLayout, store: FsStore): void {
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.dispose(); // frees the instance buffers; geometry and material are shared
    }
    const { count } = layout;
    const mesh = new THREE.InstancedMesh(this.unitBox, this.material, count);
    const matrices = mesh.instanceMatrix.array;
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();
    for (let row = 0; row < count; row++) {
      // A 4x4 matrix in column order that only scales and moves. Writing it directly takes a
      // fraction of the time of Matrix4.compose(), which also handles rotation.
      const m = row * 16;
      const height = layout.height[row] ?? 0;
      matrices[m] = layout.width[row] ?? 0;
      matrices[m + 5] = height;
      matrices[m + 10] = layout.depth[row] ?? 0;
      matrices[m + 12] = layout.x[row] ?? 0;
      matrices[m + 13] = layout.base[row] ?? 0;
      matrices[m + 14] = layout.z[row] ?? 0;
      matrices[m + 15] = 1;
      if (store.kinds[row] === EntityKind.Dir) {
        // Deeper directories stand higher and are lighter.
        color.setHSL(0.61, 0.35, Math.min(0.4, 0.12 + 0.05 * (layout.base[row] ?? 0)));
      } else {
        const t = Math.min(1, height / TALLEST);
        color.setHSL(0.6 - 0.52 * t, 0.65, 0.5 + 0.1 * t);
      }
      color.toArray(colors, row * 3);
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    // Three.js would compute the bounds from every instance; the city always fills its square.
    mesh.frustumCulled = false;
    const first = this.layout === null;
    this.mesh = mesh;
    this.layout = layout;
    this.store = store;
    this.scene.add(mesh);
    if (first) {
      this.lookAtCity(layout.side);
    }
    this.labelsDue = 0;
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

  start(): void {
    this.renderer.setAnimationLoop((now) => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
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

  private lookAtCity(side: number): void {
    const distance = Math.max(40, side);
    // The city may be 50 or 10,000 units across, so the view range follows its size.
    this.camera.near = distance / 5000;
    this.camera.far = distance * 6;
    this.camera.updateProjectionMatrix();
    this.controls.maxDistance = distance * 3;
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0, distance * 0.95, distance * 0.8);
    this.controls.update();
  }

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
