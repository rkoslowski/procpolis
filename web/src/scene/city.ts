import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

import type { CityLayout } from '../layout/district';

const BACKGROUND = 0x0b1020;
const DISTRICT_HEIGHT = 0.4;
/** Buildings at least this tall get the warmest color. */
const TALLEST = 45;

/**
 * The Three.js scene. One InstancedMesh draws all buildings in a single draw call, with a matrix
 * (position and size) and a color per instance. The alternative, one Mesh per building, costs a
 * draw call each and stops scaling at a few thousand buildings; M1 needs hundreds of thousands.
 */
export class City {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.5, 5000);
  private readonly controls: MapControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  /** A unit cube standing on y = 0, so scaling y makes it taller without sinking into the ground. */
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  private readonly buildingMaterial = new THREE.MeshStandardMaterial({
    roughness: 0.55,
    metalness: 0.1,
  });
  private readonly districtMaterial = new THREE.MeshStandardMaterial({
    color: 0x1d2a44,
    roughness: 0.9,
  });
  private readonly ground = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    new THREE.MeshStandardMaterial({ color: 0x10172a, roughness: 1 }),
  );
  private buildings: THREE.InstancedMesh | null = null;
  private districts: THREE.InstancedMesh | null = null;
  /** Instance number → store index. */
  private buildingEntities: number[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.scene.background = new THREE.Color(BACKGROUND);
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202030, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(80, 160, 60);
    this.scene.add(sun);

    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.1;
    this.scene.add(this.ground);

    this.camera.position.set(60, 70, 90);
    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /** Replaces the whole city. */
  show(layout: CityLayout): void {
    this.removeMeshes();
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();

    const districts = new THREE.InstancedMesh(
      this.unitBox,
      this.districtMaterial,
      layout.districts.length,
    );
    layout.districts.forEach((d, i) => {
      matrix.compose(
        position.set(d.x, 0, d.z),
        rotation,
        scale.set(d.width, DISTRICT_HEIGHT, d.depth),
      );
      districts.setMatrixAt(i, matrix);
    });

    const buildings = new THREE.InstancedMesh(
      this.unitBox,
      this.buildingMaterial,
      layout.buildings.length,
    );
    const color = new THREE.Color();
    layout.buildings.forEach((b, i) => {
      matrix.compose(
        position.set(b.x, DISTRICT_HEIGHT, b.z),
        rotation,
        scale.set(b.width, b.height, b.depth),
      );
      buildings.setMatrixAt(i, matrix);
      const t = Math.min(1, b.height / TALLEST);
      buildings.setColorAt(i, color.setHSL(0.6 - 0.52 * t, 0.65, 0.5 + 0.1 * t));
    });
    // Raycasting tests this sphere first; it must cover the new instances.
    buildings.computeBoundingSphere();

    this.buildingEntities = layout.buildings.map((b) => b.entity);
    this.districts = districts;
    this.buildings = buildings;
    this.scene.add(districts, buildings);
    this.frame(buildings);
  }

  /** The store index of the building under a screen point, or null. */
  pick(clientX: number, clientY: number): number | null {
    if (this.buildings === null) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const instance = this.raycaster.intersectObject(this.buildings, false)[0]?.instanceId;
    return instance === undefined ? null : (this.buildingEntities[instance] ?? null);
  }

  start(): void {
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  private frame(mesh: THREE.InstancedMesh): void {
    const sphere = mesh.boundingSphere;
    if (sphere === null || mesh.count === 0) {
      return;
    }
    const distance = Math.max(40, sphere.radius * 1.4);
    // The city may be 50 m or 10 km across, so the view range and the haze follow its size.
    this.camera.near = distance / 2000;
    this.camera.far = distance * 6;
    this.camera.updateProjectionMatrix();
    this.scene.fog = new THREE.Fog(BACKGROUND, distance, distance * 4);
    this.ground.scale.setScalar(distance / 200);
    this.controls.target.copy(sphere.center).setY(0);
    this.camera.position
      .copy(this.controls.target)
      .add(new THREE.Vector3(0.6, 0.75, 1).multiplyScalar(distance));
    this.controls.update();
  }

  private removeMeshes(): void {
    for (const mesh of [this.buildings, this.districts]) {
      if (mesh !== null) {
        this.scene.remove(mesh);
        mesh.dispose(); // frees the instance buffers; geometry and materials are shared
      }
    }
    this.buildings = null;
    this.districts = null;
  }

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
