import * as THREE from 'three';

/** How long a streak of light is on its way, and how long it is compared with the way. */
const FLIGHT_MS = 450;
const LENGTH = 0.35;
/** More at the same time would only be a white cloud. */
const CAPACITY = 512;
const COLOR = 0x8fd3ff;
const FORWARD = new THREE.Vector3(0, 0, 1);

interface Streak {
  readonly start: number;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly turn: THREE.Quaternion;
  readonly width: number;
}

/**
 * Streaks of light from the kernel to the programs that it starts. All are one thin box drawn many
 * times. They are added to the picture instead of covering it, so many of them at once are brighter,
 * and nothing has to be sorted by distance.
 */
export class Streaks {
  readonly mesh: THREE.InstancedMesh;
  private streaks: Streak[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();

  constructor() {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5); // from its end to its tip
    const material = new THREE.MeshBasicMaterial({
      blending: THREE.AdditiveBlending,
      color: COLOR,
      depthWrite: false,
      transparent: true,
    });
    this.mesh = new THREE.InstancedMesh(box, material, CAPACITY);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  add(from: THREE.Vector3, to: THREE.Vector3, width: number, now: number): void {
    if (this.streaks.length < CAPACITY) {
      const direction = to.clone().sub(from).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(FORWARD, direction);
      this.streaks.push({ start: now, from: from.clone(), to: to.clone(), turn, width });
    }
  }

  animate(now: number): void {
    if (this.streaks.length === 0 && this.mesh.count === 0) {
      return;
    }
    this.streaks = this.streaks.filter(({ start }) => now - start < FLIGHT_MS);
    this.streaks.forEach(({ start, from, to, turn, width }, i) => {
      // The end follows the tip, and arrives last.
      const tip = Math.min(1, ((now - start) / FLIGHT_MS) * (1 + LENGTH));
      const end = Math.max(0, ((now - start) / FLIGHT_MS) * (1 + LENGTH) - LENGTH);
      this.position.lerpVectors(from, to, end);
      this.scale.set(width, width, Math.max(1e-6, (tip - end) * from.distanceTo(to)));
      this.mesh.setMatrixAt(i, this.matrix.compose(this.position, turn, this.scale));
    });
    this.mesh.count = this.streaks.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
