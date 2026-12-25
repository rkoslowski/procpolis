import * as THREE from 'three';

import type { Box } from '../layout/treemap';

// Houses come out of the ground, and sink into it when they go. The graphics card moves them: each instance has the
// attribute `rise`, and the shader works out from the time how far it is. So nothing has to be written meanwhile, and
// a build with thousands of new files costs no more than one file.

/** How long it takes. */
export const RISE_SECONDS = 0.8;
/** Deep enough to hide a whole house, with a little more for what stands on its roof. */
const WHOLE = 1.05;

/** The time in seconds. All materials share it. */
const NOW = { value: 0 };

/** `now` is in milliseconds. */
export function setRiseTime(now: number): void {
  NOW.value = now / 1000;
}

/** When it began, in seconds, or minus that for what sinks. Then how deep it is at the other end, as a share of its height. */
export type Rise = readonly [when: number, depth: number];
export const STILL: Rise = [0, 0];

const isEmpty = ({ width }: Box): boolean => width === 0;
export const isSamePlace = (a: Box, b: Box): boolean =>
  !isEmpty(a) && !isEmpty(b) && a.x === b.x && a.z === b.z;

/** How a house gets from its old box to the new one, or null if it has nothing to do. `now` is in seconds. */
export function riseTo(before: Box, after: Box, now: number): Rise | null {
  if (isEmpty(after) || after.height === 0) {
    return null;
  }
  if (!isSamePlace(before, after)) {
    return [now, WHOLE];
  }
  // Below zero it was higher before.
  return after.height === before.height ? null : [now, 1 - before.height / after.height];
}

export const sinkFrom = (now: number): Rise => [-now, WHOLE];

const DECLARATION = /* glsl */ `#include <common>
uniform float riseTime;
attribute vec2 rise;`;

/** A house that grows comes out of the ground. One that gets lower is pressed together, or it would float. */
const MOVE = /* glsl */ `#include <begin_vertex>
if (rise.y != 0.0) {
  float passed = smoothstep(0.0, 1.0, (riseTime - abs(rise.x)) / ${RISE_SECONDS.toFixed(2)});
  float depth = rise.y * (rise.x < 0.0 ? passed : 1.0 - passed);
  transformed.y = depth > 0.0 ? transformed.y - depth : transformed.y * (1.0 - depth);
}`;

/** Lets the instances of a material rise. Comes first in its onBeforeCompile. */
export function addRise(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.riseTime = NOW;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', DECLARATION)
    .replace('#include <begin_vertex>', MOVE);
}

/** For the shadows. Without it, a house would rise in the shadow of its finished self. */
export const riseShadow = new THREE.MeshDepthMaterial();
riseShadow.onBeforeCompile = addRise;
