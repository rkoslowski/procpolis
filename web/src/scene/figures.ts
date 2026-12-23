import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { lapLength, startOf, stepAt, type Figure } from '../layout/figures';
import { hitBox, type Box, type Ray } from '../layout/treemap';
import { DAY } from './kit/material';

// The inhabitants up close. All of them are one InstancedMesh with one model. Its vertex shader moves legs and
// arms, and hides what a figure doesn't have. The usual way, a skeleton per figure, takes a draw call and a set of
// bones for each.

/** An ordinary figure, in meters. */
const HEIGHT = 1.75;
/** How far from the walls one sits and walks, in meters. */
const SITS_AT = 0.7;
const WALKS_AT = 1.7;
/** A figure shows up once it is about this tall on screen, in pixels. */
const FROM_PIXELS = 7;
/** shortcut: more than this aren't drawn, the nearest homes go first. Raise it if a screen ever shows more. */
const MAX_FIGURES = 800;
/** Of one home, or a hundred kernel threads would stand in each other's way. The inspector lists all. */
const MAX_AT_HOME = 60;
/** More than this don't fit in front of a house and spread around it. */
const CROWD = 6;
const CHOOSE_EVERY_MS = 250;
/** How fast a figure gets up, sits down and changes its pace. */
const EASE_MS = 300;
const FLICKER_MS = 110;

enum Part {
  Body,
  LeftLeg,
  RightLeg,
  LeftArm,
  RightArm,
  Box,
  Antenna,
  Tip,
  Dot,
  Ring,
  Shadow,
}
/** What a figure has besides its body, as bits of `act.w`. */
enum Has {
  Box = 1,
  Antenna = 2,
  Dot = 4,
  Ring = 8,
  Ghost = 16,
  /** The tip of its antenna shines right now. */
  Signal = 32,
}

/** Clothes that say nothing: neighbors should be told apart, no more. */
const CLOTHES = ['#5d6b7d', '#7d6a58', '#6a7560', '#80625f', '#6f6480', '#8a8272', '#4f5d5e'].map(
  (color) => new THREE.Color(color),
);

function figureGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (part: Part, color: string, geometry: THREE.BufferGeometry): void => {
    const count = geometry.getAttribute('position').count;
    const { r, g, b } = new THREE.Color(color);
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(
        new Float32Array(count * 3).map((_, i) => [r, g, b][i % 3] ?? 0),
        3,
      ),
    );
    geometry.setAttribute('part', new THREE.BufferAttribute(new Float32Array(count).fill(part), 1));
    geometry.deleteAttribute('uv');
    parts.push(geometry);
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  for (const [side, leg, arm] of [
    [-1, Part.LeftLeg, Part.LeftArm],
    [1, Part.RightLeg, Part.RightArm],
  ] as const) {
    add(leg, '#2c2e36', box(0.15, 0.82, 0.17, side * 0.1, 0.46, 0));
    add(leg, '#1c1a19', box(0.15, 0.08, 0.27, side * 0.1, 0.04, 0.04));
    add(arm, '#ffffff', box(0.1, 0.5, 0.12, side * 0.27, 1.14, 0));
    add(arm, '#d9ab8a', box(0.08, 0.1, 0.09, side * 0.27, 0.85, 0));
  }
  add(
    Part.Body,
    '#ffffff',
    new THREE.CapsuleGeometry(0.21, 0.32, 3, 10).scale(1, 1, 0.68).translate(0, 1.14, 0),
  );
  add(Part.Body, '#d9ab8a', new THREE.SphereGeometry(0.125, 12, 8).translate(0, 1.6, 0));
  add(
    Part.Body,
    '#43342a',
    new THREE.SphereGeometry(0.137, 12, 5, 0, Math.PI * 2, 0, 1.5)
      .rotateX(-0.35)
      .translate(0, 1.615, -0.008),
  );
  add(Part.Box, '#b58a52', box(0.44, 0.32, 0.32, 0, 1.08, 0.36));
  add(Part.Box, '#d8c08c', box(0.07, 0.325, 0.325, 0, 1.08, 0.36));
  add(
    Part.Antenna,
    '#30343a',
    new THREE.CylinderGeometry(0.014, 0.018, 0.5, 5).translate(0, 1.95, 0),
  );
  add(Part.Tip, '#5fe3ff', new THREE.SphereGeometry(0.065, 8, 6).translate(0, 2.22, 0));
  add(Part.Dot, '#ff2a18', new THREE.SphereGeometry(0.12, 10, 8).translate(0, 2.05, 0));
  add(
    Part.Ring,
    '#ffffff',
    new THREE.TorusGeometry(0.62, 0.05, 5, 28).rotateX(Math.PI / 2).translate(0, 0.07, 0),
  );
  add(
    Part.Shadow,
    '#000000',
    new THREE.CircleGeometry(0.36, 14).rotateX(-Math.PI / 2).translate(0, 0.03, 0),
  );
  const all = mergeGeometries(parts);
  parts.forEach((part) => {
    part.dispose();
  });
  return all;
}

const VERTEX = /* glsl */ `
attribute float part;
// The stride of the legs, how far they swing, how much it sits (0 to 1), and bits of Has.
attribute vec4 act;
flat varying int vPart;
flat varying int vHas;
bool has(int bit) { return (int(act.w + 0.5) & bit) != 0; }
// Around the x axis: up and down, forward and back.
vec3 swung(vec3 p, float pivot, float angle) {
  float c = cos(angle), s = sin(angle);
  p.y -= pivot;
  return vec3(p.x, p.y * c - p.z * s + pivot, p.y * s + p.z * c);
}
vec3 posed(vec3 p, bool isPoint) {
  int limb = int(part + 0.5);
  float swing = sin(act.x) * act.y;
  float hip = isPoint ? 0.87 : 0.0, shoulder = isPoint ? 1.36 : 0.0;
  if (limb == ${String(Part.LeftLeg)}) p = swung(p, hip, mix(swing, -1.42, act.z));
  else if (limb == ${String(Part.RightLeg)}) p = swung(p, hip, mix(-swing, -1.5, act.z));
  else if (limb == ${String(Part.LeftArm)} || limb == ${String(Part.RightArm)}) {
    float way = limb == ${String(Part.LeftArm)} ? -swing : swing;
    p = swung(p, shoulder, has(${String(Has.Box)}) ? -1.15 : mix(way * 0.8, -0.75, act.z));
  }
  return p;
}
bool isShown() {
  int limb = int(part + 0.5);
  if (limb == ${String(Part.Box)}) return has(${String(Has.Box)});
  if (limb == ${String(Part.Antenna)} || limb == ${String(Part.Tip)}) return has(${String(Has.Antenna)});
  if (limb == ${String(Part.Dot)}) return has(${String(Has.Dot)});
  if (limb == ${String(Part.Ring)}) return has(${String(Has.Ring)});
  return true;
}
`;

function figureMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = DAY;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX}`)
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nobjectNormal = posed(objectNormal, false);',
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vPart = int(part + 0.5);
vHas = int(act.w + 0.5);
transformed = posed(transformed, true);
// On the ground, but not its ring and its shadow.
if (vPart < ${String(Part.Ring)}) transformed.y -= 0.76 * act.z;
if (!isShown()) transformed = vec3(0.0);`,
      )
      .replace(
        '#include <color_vertex>',
        // The color of the instance is that of its clothes, so skin and boxes keep their own.
        /* glsl */ `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
if (color.r + color.g + color.b < 2.9 || int(part + 0.5) > ${String(Part.RightArm)}) vColor.rgb = color;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float day;\nflat varying int vPart;\nflat varying int vHas;',
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
bool isGhost = (vHas & ${String(Has.Ghost)}) != 0;
// See-through by leaving out every other pixel: real transparency would have to be sorted from back to front.
bool isOdd = mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5;
if (isOdd && (vPart == ${String(Part.Shadow)} || (isGhost && vPart != ${String(Part.Ring)}))) discard;
if (isGhost && vPart < ${String(Part.Tip)}) diffuseColor.rgb = vec3(0.3 + 0.4 * dot(diffuseColor.rgb, vec3(0.33)));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if (vPart == ${String(Part.Tip)}) totalEmissiveRadiance += diffuseColor.rgb * ((vHas & ${String(Has.Signal)}) != 0 ? 2.5 : 0.05);
else if (vPart == ${String(Part.Dot)} || vPart == ${String(Part.Ring)}) totalEmissiveRadiance += diffuseColor.rgb * 1.2;
// A little light of their own at night, or nobody would see them.
else totalEmissiveRadiance += diffuseColor.rgb * 0.12 * (1.0 - day);`,
      );
  };
  return material;
}

/** How a figure moves at the moment. It is kept while the process runs, so nobody ever jumps. */
interface Walk {
  figure: Figure;
  way: number;
  speed: number;
  sits: number;
  stride: number;
}

/** One that is drawn, with its home. `meter` is how long a meter is there. */
interface Shown {
  readonly walk: Walk;
  readonly home: Box;
  readonly meter: number;
}

/** Where a figure is, as a box that turns with nobody. */
function boxOfFigure({ walk, home, meter }: Shown): Box {
  const { x, z } = placeOf(walk, home, meter);
  const wide = 0.9 * meter;
  const tall = HEIGHT * walk.figure.size * meter * (1 - 0.4 * walk.sits);
  return {
    x: x - wide / 2,
    z: z - wide / 2,
    width: wide,
    depth: wide,
    base: home.base,
    height: tall,
  };
}

const placeOf = ({ way, sits }: Walk, home: Box, meter: number) =>
  stepAt(home, (WALKS_AT + (SITS_AT - WALKS_AT) * sits) * meter, way);

export type HomeBox = (
  home: Figure['home'],
) => { readonly box: Box; readonly meter: number } | null;

export class Figures {
  readonly group = new THREE.Group();
  private readonly walks = new Map<number, Walk>();
  private readonly homes = new Map<Figure['home'], Walk[]>();
  private shown: Shown[] = [];
  private due = 0;
  private before = 0;
  private marked: number | null = null;
  private readonly act = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FIGURES * 4), 4);
  private readonly mesh: THREE.InstancedMesh;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly bounds = new THREE.Box3();

  constructor() {
    this.act.setUsage(THREE.DynamicDrawUsage);
    this.mesh = new THREE.InstancedMesh(
      figureGeometry().setAttribute('act', this.act),
      figureMaterial(),
      MAX_FIGURES,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color()); // makes the attribute
    this.mesh.count = 0;
    this.mesh.frustumCulled = false; // choose() does it, home by home
    // No shadow of their own but a dark patch: everything that casts one would be drawn again with every step.
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);
  }

  /** Who there is now, and what they are doing. */
  update(figures: readonly Figure[]): void {
    const gone = new Set(this.walks.keys());
    this.homes.clear();
    for (const figure of figures) {
      gone.delete(figure.id);
      let walk = this.walks.get(figure.id);
      if (walk === undefined) {
        walk = {
          figure,
          way: NaN,
          speed: 0,
          sits: figure.pose === 'sits' ? 1 : 0,
          stride: figure.id,
        };
        this.walks.set(figure.id, walk);
      } else if (walk.figure.home !== figure.home) {
        walk.way = NaN; // it runs another program now, and lives there
      }
      walk.figure = figure;
      const others = this.homes.get(figure.home);
      if (others === undefined) {
        this.homes.set(figure.home, [walk]);
      } else {
        others.push(walk);
      }
    }
    gone.forEach((id) => this.walks.delete(id));
    this.due = 0;
  }

  /** Puts a ring around one of them, or none. */
  mark(id: number | null): void {
    this.marked = id;
    this.due = 0;
  }

  /** Where a figure is, also if it is too far away to be drawn. */
  boxOf(id: number, homeBox: HomeBox): Box | null {
    const walk = this.walks.get(id);
    const home = walk === undefined ? null : homeBox(walk.figure.home);
    if (walk === undefined || home === null) {
      return null;
    }
    this.settle(walk, home.box, home.meter);
    return boxOfFigure({ walk, home: home.box, meter: home.meter });
  }

  /** The nearest figure under a ray. */
  pick(ray: Ray): { id: number; distance: number } | null {
    let best: { id: number; distance: number } | null = null;
    for (const shown of this.shown) {
      const distance = hitBox(boxOfFigure(shown), ray);
      if (distance < (best?.distance ?? Infinity)) {
        best = { id: shown.walk.figure.id, distance };
      }
    }
    return best;
  }

  /** Moves everyone who can be seen by one frame. */
  animate(
    now: number,
    camera: THREE.PerspectiveCamera,
    screenHeight: number,
    homeBox: HomeBox,
  ): void {
    if (now >= this.due) {
      this.choose(camera, screenHeight, homeBox);
      this.due = now + CHOOSE_EVERY_MS;
    }
    // After a while in the background, nobody should have run around the block.
    const seconds = Math.min(0.1, (now - this.before) / 1000);
    this.before = now;
    const ease = this.calm.matches ? 1 : 1 - Math.exp((-seconds * 1000) / EASE_MS);
    const tick = Math.floor(now / FLICKER_MS);
    this.shown.forEach(({ walk, home, meter }, i) => {
      const { figure } = walk;
      walk.speed += ((this.calm.matches ? 0 : figure.speed) - walk.speed) * ease;
      walk.sits += ((figure.pose === 'sits' ? 1 : 0) - walk.sits) * ease;
      walk.way += walk.speed * seconds * meter;
      walk.stride += (walk.speed * seconds * Math.PI) / (0.75 * figure.size);
      const { x, z, ahead } = placeOf(walk, home, meter);
      // Who sits or stands turns away from the wall, to the street on its right.
      const turn = walk.speed > 0.05 ? ahead : ahead - Math.PI / 2;
      const size = figure.size * meter;
      this.matrix.makeRotationY(turn).scale(new THREE.Vector3(size, size, size));
      this.mesh.setMatrixAt(i, this.matrix.setPosition(x, home.base, z));
      const isLit = ((figure.id * 7 + tick) * 0.618034) % 1 < 0.5;
      const has =
        (figure.carries ? Has.Box : 0) |
        (figure.talks ? Has.Antenna | (isLit || this.calm.matches ? Has.Signal : 0) : 0) |
        (figure.isStuck ? Has.Dot : 0) |
        (figure.id === this.marked ? Has.Ring : 0) |
        (figure.isGhost ? Has.Ghost : 0);
      this.act.setXYZW(
        i,
        walk.stride % (2 * Math.PI),
        0.65 * Math.min(1, walk.speed),
        walk.sits,
        has,
      );
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.act.needsUpdate = true;
  }

  /** Those near the camera, the nearest homes first. */
  private choose(camera: THREE.PerspectiveCamera, screenHeight: number, homeBox: HomeBox): void {
    this.frustum.setFromProjectionMatrix(
      this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const focal = screenHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const near: { walks: readonly Walk[]; box: Box; meter: number; distance: number }[] = [];
    for (const [home, walks] of this.homes) {
      const found = homeBox(home);
      if (found === null) {
        continue;
      }
      const { box, meter } = found;
      const around = 2 * WALKS_AT * meter;
      this.bounds.min.set(box.x - around, box.base, box.z - around);
      this.bounds.max.set(
        box.x + box.width + around,
        box.base + 3 * meter,
        box.z + box.depth + around,
      );
      const distance = this.bounds.distanceToPoint(camera.position);
      if (
        (HEIGHT * meter * focal) / Math.max(distance, 1e-3) >= FROM_PIXELS &&
        this.frustum.intersectsBox(this.bounds)
      ) {
        near.push({ walks, box, meter, distance });
      }
    }
    near.sort((a, b) => a.distance - b.distance);
    this.shown = near
      .flatMap(({ walks, box, meter }) =>
        walks
          .filter(({ figure }, i) => i < MAX_AT_HOME || figure.id === this.marked)
          .map((walk) => ({ walk, home: box, meter })),
      )
      .slice(0, MAX_FIGURES);
    this.mesh.count = this.shown.length;
    this.shown.forEach(({ walk, home, meter }, i) => {
      this.settle(walk, home, meter);
      this.mesh.setColorAt(i, CLOTHES[walk.figure.id % CLOTHES.length] ?? new THREE.Color());
    });
    if (this.mesh.instanceColor !== null) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Gives a new one a place to begin. */
  private settle(walk: Walk, home: Box, meter: number): void {
    if (Number.isNaN(walk.way)) {
      const isCrowd = (this.homes.get(walk.figure.home)?.length ?? 0) > CROWD;
      walk.way = startOf(walk.figure.id, home.width, lapLength(home, SITS_AT * meter), isCrowd);
    }
  }
}
