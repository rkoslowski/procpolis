import * as THREE from 'three';

/** How long a building stays lit after something happened to it. */
export const GLOW_MS = 1500;
/** And how. Above 1 is brighter than white. */
export const GLOWS = {
  changed: new THREE.Color(2.5, 2.5, 2.5),
  started: new THREE.Color(0.9, 2.2, 3.2),
  endedWell: new THREE.Color(0.6, 2.8, 1.1),
  failed: new THREE.Color(4, 0.4, 0.3),
} as const;
export type Glow = keyof typeof GLOWS;
