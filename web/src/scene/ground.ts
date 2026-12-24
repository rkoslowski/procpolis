import * as THREE from 'three';

import type { CityLayout } from '../layout/districts';
import { CELL, FLOOR, Use, type Half } from '../layout/plots';
import { BITS, drawMap } from '../layout/ground';
import { finish, type Work } from '../layout/work';
import { DAY, NOISE } from './kit/material';

/** So many plots are drawn at once. */
const PIECE = 8192;

/** Where the lamp of a street stands, from the middle of its plot. */
export const LAMP_AT = 2.6;

const linear = (color: THREE.ColorRepresentation): THREE.Color => new THREE.Color(color);
const PAVING = linear('#857f75');
const LAWN = linear('#5d7638');
const VERGE = linear('#566f35');
const LOT = linear('#8a7a5c');
const ASPHALT = linear('#4c4c4f');
const SAND = linear('#b3a283');
const vec3 = ({ r, g, b }: THREE.Color): string =>
  `vec3(${[r, g, b].map((v) => v.toFixed(4)).join()})`;

/** How light the paving of a folder is: the deeper, the lighter. */
const shadeOf = (level: number, shade: number): number =>
  0.8 + 0.055 * Math.min(level, 7) + 0.012 * shade;

const part = ({ at, count }: { at: number; count: number }, of = 'plot'): string =>
  `int((${of} >> ${String(at)}u) & ${String(2 ** count - 1)}u)`;

const FRAGMENT_HEAD = /* glsl */ `#include <common>
uniform highp usampler2D map;
uniform sampler2D tints;
uniform vec2 size;
uniform float day;
varying vec2 vPlot;
varying vec2 vGround;
${NOISE}
uint plotAt(ivec2 at) {
  ivec2 most = ivec2(size);
  if (at.x < 0 || at.y < 0 || at.x >= most.x || at.y >= most.y) return 0u;
  uvec4 four = texelFetch(map, at, 0);
  return four.x | (four.y << 8) | (four.z << 16) | (four.w << 24);
}
int useOf(uint plot) { return ${part(BITS.use)}; }
float rounded(vec2 w, float r) {
  vec2 u = r - w;
  return u.x > 0.0 && u.y > 0.0 ? r - length(u) : min(w.x, w.y);
}
// How far inside of a piece of ground a point is. \`a\` is its place next to the nearest corner between four plots,
// \`isIn\` says which of them belong to the ground: left back, right back, left front, right front. Its edge runs
// \`inset\` away from the plots of others, with round corners.
float inside(vec2 a, bvec4 isIn, float inset, float r) {
  int count = int(isIn.x) + int(isIn.y) + int(isIn.z) + int(isIn.w);
  if (count == 0) return -9.0;
  if (count == 4) return 9.0;
  if (count == 3) {
    vec2 to = !isIn.x ? vec2(1, 1) : !isIn.y ? vec2(-1, 1) : !isIn.z ? vec2(1, -1) : vec2(-1, -1);
    vec2 w = a * to - inset;
    // No rounder than that, or it would reach into the plot that isn't part of it.
    float round3 = min(r, 3.4 * inset);
    vec2 u = w + round3;
    return u.x > 0.0 && u.y > 0.0 && w.x < 0.0 && w.y < 0.0 ? length(u) - round3 : max(w.x, w.y);
  }
  if (count == 2) {
    if (isIn.x && isIn.y) return -a.y - inset;
    if (isIn.z && isIn.w) return a.y - inset;
    if (isIn.x && isIn.z) return -a.x - inset;
    if (isIn.y && isIn.w) return a.x - inset;
  }
  int own = (a.x > 0.0 ? 1 : 0) + (a.y > 0.0 ? 2 : 0);
  vec2 w = abs(a) - inset;
  return isIn[own] ? rounded(w, r) : -min(abs(a.x), abs(a.y)) - inset;
}
// The same for a strip through the middle of plots, with arms to those next to it.
float strip(vec2 at, bvec4 arms, float wide) {
  vec2 q = abs(at);
  float d = wide - length(at);
  if (arms.x) d = max(d, min(wide - q.x, wide - at.y)); // back
  if (arms.y) d = max(d, min(wide - q.y, at.x + wide)); // right
  if (arms.z) d = max(d, min(wide - q.x, at.y + wide)); // front
  if (arms.w) d = max(d, min(wide - q.y, wide - at.x)); // left
  // Where two arms meet at a right angle, the corner between them is round.
  float r = 1.4;
  vec2 u = q - wide - r;
  bool isX = at.x > 0.0 ? arms.y : arms.w;
  bool isY = at.y > 0.0 ? arms.z : arms.x;
  if (isX && isY && u.x < 0.0 && u.y < 0.0) d = max(d, length(u) - r);
  return d;
}`;

const FRAGMENT_COLOR = /* glsl */ `#include <color_fragment>
ivec2 cell = ivec2(floor(vPlot));
ivec2 corner = ivec2(floor(vPlot + 0.5));
vec2 a = (vPlot - vec2(corner)) * ${CELL.toFixed(1)};
int own = (a.x > 0.0 ? 1 : 0) + (a.y > 0.0 ? 2 : 0);
uint four[4];
four[0] = plotAt(corner - 1);
four[1] = plotAt(corner + ivec2(0, -1));
four[2] = plotAt(corner + ivec2(-1, 0));
four[3] = plotAt(corner);
uint plot = four[own];
ivec4 uses = ivec4(useOf(four[0]), useOf(four[1]), useOf(four[2]), useOf(four[3]));
vec2 perX = dFdx(vGround), perY = dFdy(vGround);
float pixel = max(length(perX), length(perY));
float soft = clamp(pixel * 0.7, 0.01, 5.0);
float body = inside(a, notEqual(uses, ivec4(0)), 0.12, 4.6);
if (body < 0.0) discard;

int level = ${part(BITS.level)};
int use = uses[own];
// How deep the smallest folder lies that contains this plot and each of the others.
int common4[4];
common4[own] = level;
common4[own ^ 1] = own < 2 ? ${part(BITS.right, 'four[0]')} : ${part(BITS.right, 'four[2]')};
common4[own ^ 2] = (own & 1) == 0 ? ${part(BITS.front, 'four[0]')} : ${part(BITS.front, 'four[1]')};
common4[own ^ 3] = own == 0 || own == 3 ? ${part(BITS.rightFront, 'four[0]')} : ${part(BITS.leftFront, 'four[1]')};
ivec4 together = ivec4(common4[0], common4[1], common4[2], common4[3]);
int lowest = min(min(together.x, together.y), min(together.z, together.w));
vec4 tint = texelFetch(tints, cell, 0);
bool isPainted = tint.a > 0.5;

// Granite slabs, as on every sidewalk of Berlin.
vec2 slab = courses(vGround, vec2(0.38, 0.54), 0.35);
float stone = mix(1.0, (0.9 + 0.18 * slab.x) * (0.72 + 0.28 * smoothstep(0.0, 0.025, slab.y)), 1.0 - smoothstep(0.05, 0.2, pixel));
if (pixel < 8.0) stone *= 0.9 + 0.2 * clouds(vGround * 0.12);
vec3 color = ${vec3(PAVING)} * (0.8 + 0.055 * float(min(lowest, 7)));
float kerbs = 1.0 - smoothstep(0.3, 1.2, pixel);
for (int k = lowest + 1; k <= level; k++) {
  float inset = min(1.1, 0.15 + 0.22 * float(k));
  float d = inside(a, greaterThanEqual(together, ivec4(k)), inset, 4.9 - inset);
  float shade = 0.8 + 0.055 * float(min(k, 7)) + (k == level ? 0.012 * float(${part(BITS.shade)}) : 0.0);
  vec3 paving = k == level && isPainted ? tint.rgb : ${vec3(PAVING)} * shade;
  // Each folder has a kerb: a light edge, with a little shadow on the ground outside.
  color *= 1.0 - 0.35 * kerbs * smoothstep(-0.45, 0.0, d) * step(d, 0.0);
  color = mix(color, paving * (1.0 + 0.22 * kerbs * (1.0 - smoothstep(0.1, 0.16 + soft, d))), smoothstep(-soft, soft, d));
}
color *= stone;

vec3 lampGlow = vec3(0.0);
if (use == ${String(Use.Park)} || use == ${String(Use.Green)} || use == ${String(Use.Street)} || use == ${String(Use.Site)}) {
  bool isPark = use == ${String(Use.Park)};
  bvec4 same = bvec4(false);
  for (int k = 0; k < 4; k++) {
    int others = ${part(BITS.level, 'four[k]')};
    bool isAlike = isPark ? uses[k] == use : uses[k] == ${String(Use.Green)} || uses[k] == ${String(Use.Street)} || uses[k] == ${String(Use.Site)};
    same[k] = isAlike && others == level && common4[k] == level;
  }
  float d = inside(a, same, isPark ? 0.9 : 0.5, 3.9);
  float grass = mix(1.0, 0.72 + 0.35 * clouds(vGround * 0.35) + 0.2 * noise(vGround * 9.0), 1.0 - smoothstep(0.2, 2.0, pixel));
  color = mix(color, (isPark ? ${vec3(LAWN)} : ${vec3(VERGE)}) * grass, smoothstep(-soft, soft, d));
}
if (use == ${String(Use.Lot)}) {
  float d = inside(a, equal(ivec4(own), ivec4(0, 1, 2, 3)), 1.2, 1.5);
  color = mix(color, ${vec3(LOT)} * (0.6 + 0.5 * clouds(vGround * 0.9) + 0.2 * noise(vGround * 7.0)), smoothstep(-soft, soft, d));
}
bool isStreet = use == ${String(Use.Street)};
if (isStreet || (plot >> ${String(BITS.path.at)}u) == 1u) {
  vec2 at = (fract(vPlot) - 0.5) * ${CELL.toFixed(1)};
  uvec4 next = uvec4(plotAt(cell + ivec2(0, -1)), plotAt(cell + ivec2(1, 0)), plotAt(cell + ivec2(0, 1)), plotAt(cell + ivec2(-1, 0)));
  bvec4 arms = isStreet
    ? bvec4(useOf(next.x) == use, useOf(next.y) == use, useOf(next.z) == use, useOf(next.w) == use)
    : equal(next >> ${String(BITS.path.at)}u, uvec4(1u));
  float d = strip(at, arms, isStreet ? 1.8 : 0.7);
  if (isStreet) {
    float walk = strip(at, arms, 2.25);
    color = mix(color, ${vec3(PAVING)} * 1.12 * stone, smoothstep(-soft, soft, walk));
    vec3 road = ${vec3(ASPHALT)} * (pixel < 6.0 ? 0.88 + 0.24 * clouds(vGround * 0.3) : 1.0);
    // A dashed line in the middle of what goes on in both directions, never thinner than a pixel, but then fainter.
    bool isAlongX = arms.y && arms.w && !arms.x && !arms.z;
    bool isAlongZ = arms.x && arms.z && !arms.y && !arms.w;
    if (isAlongX || isAlongZ) {
      float along = isAlongX ? vPlot.x : vPlot.y;
      float across = isAlongX ? at.y : at.x;
      float per = pixel / 5.0;
      float dash = fract(along * 2.0);
      float on = mix(smoothstep(0.0, per, dash) * (1.0 - smoothstep(0.45, 0.45 + per, dash)), 0.45, smoothstep(0.2, 0.6, per));
      float line = max(0.09, pixel * 0.5);
      road = mix(road, vec3(0.72, 0.71, 0.67), on * (1.0 - smoothstep(line, line + pixel, abs(across))) * min(1.0, 0.14 / line));
    }
    color = mix(color, road, smoothstep(-soft, soft, d));
  } else {
    color = mix(color, ${vec3(SAND)} * (0.9 + 0.2 * noise(vGround * 5.0)), smoothstep(-soft, soft, d));
  }
}
// From far away, one color for each plot, or everything would flicker.
float far = smoothstep(2.5, 7.0, sqrt(length(perX) * length(perY)));
float streets = 0.0;
if (far > 0.0) {
  vec4 mean = texture2D(tints, vPlot / size);
  color = mix(color, mean.rgb, far);
}
if (day < 1.0) {
  for (int k = 0; k < 4; k++) {
    ivec2 to = corner + ivec2((k & 1) - 1, (k >> 1) - 1);
    if (uses[k] == ${String(Use.Street)} && ((to.x + to.y) & 1) == 0) {
      vec2 away = (vPlot - vec2(to) - 0.5) * ${CELL.toFixed(1)} - ${LAMP_AT.toFixed(2)};
      streets += mix(exp(-dot(away, away) / 9.0), 0.0, smoothstep(2.0, 7.0, pixel));
    }
  }
  streets += (isStreet ? 0.14 : 0.0) * smoothstep(2.0, 7.0, pixel);
  lampGlow = vec3(1.0, 0.8, 0.52) * streets * 0.3 * (1.0 - day);
}
diffuseColor.rgb = color;`;

/** Asphalt, paving and lawns of the files, painted by a shader from a map with one number per plot. */
class Sheet {
  readonly mesh: THREE.Mesh;
  private readonly corner = new THREE.Vector2();
  private readonly size = { value: new THREE.Vector2(1, 1) };
  private readonly mapped = { value: null as THREE.DataTexture | null };
  private readonly tinted = { value: null as THREE.DataTexture | null };
  private numbers = new Uint32Array(0);
  private tints = new Uint8Array(0);

  constructor() {
    const material = new THREE.MeshLambertMaterial();
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        day: DAY,
        map: this.mapped,
        tints: this.tinted,
        size: this.size,
      });
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec2 plot;\nvarying vec2 vPlot;\nvarying vec2 vGround;',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvPlot = plot;\nvGround = position.xz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', FRAGMENT_HEAD)
        .replace('#include <color_fragment>', FRAGMENT_COLOR)
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.05, 0.065, 0.11), vec3(0.17, 0.18, 0.2), day) + lampGlow;`,
        );
    };
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  /** Draws everything anew. `paint` gives the color that a lens puts over a folder, or null. */
  *draw(layout: CityLayout, half: Half, paint: (row: number) => THREE.Color | null): Work<void> {
    const { columns: width, lines: depth } = half.path;
    half.takeDirty();
    this.mesh.visible = half.used > 0;
    this.fit(half, width, depth);
    this.allocate(width, depth);
    for (let from = 0; from < half.used; from += PIECE) {
      const to = Math.min(half.used, from + PIECE);
      drawMap(layout, half, from, to, this.numbers, width);
      this.tint(half, from, to, width, paint);
      yield;
    }
    this.send(new Set());
  }

  /** Draws what has changed since the last time. */
  show(layout: CityLayout, half: Half, paint: (row: number) => THREE.Color | null): void {
    const { columns: width, lines: depth } = half.path;
    if (this.size.value.x !== width || this.size.value.y !== depth) {
      finish(this.draw(layout, half, paint));
      return;
    }
    const changes = half.takeDirty();
    this.mesh.visible = half.used > 0;
    this.fit(half, width, depth);
    const lines = new Set<number>();
    for (const { from, to } of changes) {
      drawMap(layout, half, from, to, this.numbers, width).forEach((line) => lines.add(line));
      this.tint(half, from, to, width, paint);
    }
    if (lines.size > 0) {
      this.send(lines);
    }
  }

  /** Gives every folder its color again, after a lens has changed. */
  repaint(half: Half, paint: (row: number) => THREE.Color | null): void {
    if (this.tinted.value !== null) {
      this.tint(half, 0, half.used, this.size.value.x, paint);
      this.tinted.value.needsUpdate = true;
    }
  }

  /** The color of each plot from far away, or that of a lens. */
  private tint(
    half: Half,
    from: number,
    to: number,
    width: number,
    paint: (row: number) => THREE.Color | null,
  ): void {
    const { tints } = this;
    let folder = -1;
    let painted: THREE.Color | null = null;
    for (let step = from; step < to; step++) {
      const at = 4 * (half.path.lineOf(step) * width + half.path.columnOf(step));
      const use = step < half.used ? half.use[step] : Use.Nothing;
      if (half.folder[step] !== folder) {
        folder = half.folder[step] ?? 0;
        painted = paint(folder);
      }
      const color = painted ?? MEANS[use ?? 0] ?? PAVING;
      tints[at] = Math.min(255, color.r * 255);
      tints[at + 1] = Math.min(255, color.g * 255);
      tints[at + 2] = Math.min(255, color.b * 255);
      tints[at + 3] = painted === null ? 0 : 255;
    }
  }

  /** Lays the sheet where the half is. */
  private fit(half: Half, width: number, depth: number): void {
    const [x, z] = [half.xOf(0), half.zOf(0) + (half.isNorth ? CELL : 0)];
    const { geometry } = this.mesh;
    const isSame =
      this.corner.x === x && this.size.value.x === width && this.size.value.y === depth;
    if (isSame && geometry.hasAttribute('position')) {
      return;
    }
    this.corner.set(x, z);
    const away = half.isNorth ? -CELL : CELL;
    const corners = [
      [0, 0],
      [width, 0],
      [width, depth],
      [0, depth],
    ] as const;
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        corners.flatMap(([column, line]) => [x + column * CELL, FLOOR, z + line * away]),
        3,
      ),
    );
    geometry.setAttribute('plot', new THREE.Float32BufferAttribute(corners.flat(), 2));
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        corners.flatMap(() => [0, 1, 0]),
        3,
      ),
    );
    geometry.setIndex(half.isNorth ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mapped.value?.dispose();
    this.tinted.value?.dispose();
  }

  private allocate(width: number, depth: number): void {
    this.size.value.set(width, depth);
    this.numbers = new Uint32Array(width * depth);
    this.tints = new Uint8Array(4 * width * depth);
    this.mapped.value?.dispose();
    this.tinted.value?.dispose();
    // The four bytes of each number, because small updates only work with four values per texel.
    this.mapped.value = new THREE.DataTexture(
      new Uint8Array(this.numbers.buffer),
      width,
      depth,
      THREE.RGBAIntegerFormat,
      THREE.UnsignedByteType,
    );
    const tinted = new THREE.DataTexture(this.tints, width, depth);
    tinted.generateMipmaps = true;
    tinted.minFilter = THREE.LinearMipmapLinearFilter;
    tinted.magFilter = THREE.NearestFilter;
    this.tinted.value = tinted;
  }

  /** Hands the lines that were written to over to the graphics card, or everything if there are none. */
  private send(lines: ReadonlySet<number>): void {
    const { x: width, y: depth } = this.size.value;
    for (const texture of [this.mapped.value, this.tinted.value]) {
      if (texture === null) {
        continue;
      }
      texture.clearUpdateRanges();
      if (lines.size < depth / 3) {
        lines.forEach((line) => {
          texture.addUpdateRange(4 * line * width, 4 * width);
        });
      }
      texture.needsUpdate = true;
    }
  }
}

/** The average color of a plot, by its use. That of a file is mostly paving. */
const MEANS = [
  PAVING,
  PAVING.clone().multiplyScalar(shadeOf(5, 3)),
  LAWN.clone().multiplyScalar(0.92),
  LOT.clone().multiplyScalar(0.8),
  ASPHALT.clone().lerp(VERGE, 0.6),
  VERGE,
  VERGE,
  PAVING,
];

/** The ground of both halves. */
export class Ground {
  readonly group = new THREE.Group();
  private readonly sheets = [new Sheet(), new Sheet()] as const;
  private shown: CityLayout | null = null;

  constructor() {
    this.group.add(...this.sheets.map(({ mesh }) => mesh));
  }

  /** Draws all of a city. */
  *draw(layout: CityLayout, paint: (row: number) => THREE.Color | null): Work<void> {
    this.shown = layout;
    yield* this.sheets[0].draw(layout, layout.north, paint);
    yield* this.sheets[1].draw(layout, layout.south, paint);
  }

  /** Draws what has changed since the last time in the same city. */
  show(layout: CityLayout, paint: (row: number) => THREE.Color | null): void {
    this.sheets[0].show(layout, layout.north, paint);
    this.sheets[1].show(layout, layout.south, paint);
  }

  repaint(paint: (row: number) => THREE.Color | null): void {
    if (this.shown !== null) {
      this.sheets[0].repaint(this.shown.north, paint);
      this.sheets[1].repaint(this.shown.south, paint);
    }
  }
  dispose(): void {
    this.sheets.forEach((sheet) => {
      sheet.dispose();
    });
  }
}
