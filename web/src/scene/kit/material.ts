import * as THREE from 'three';

import { Building } from '../../layout/buildings';
import { Surface } from './builder';

// How surfaces look (ADR 0033): computed in the shader, not painted. Bricks, tiles and plaster are
// formulas over meters, so they are sharp from close by and there are no textures to load. Fine patterns
// fade out before they get smaller than a pixel, or they would flicker.

const S = Object.fromEntries(
  Object.entries(Surface).map(([name, number]) => [name, `(surface == ${String(number)})`]),
) as Record<keyof typeof Surface, string>;

/** How much daylight there is, from 0 to 1. All materials share it. */
export const DAY = { value: 1 };

/** The color of the light behind windows: soft while nobody has much to do, bright orange when all work hard. */
const LAMPLIGHT = { calm: [0.95, 0.64, 0.27], busy: [1.5, 0.46, 0.06] } as const;
/** How warm the light is, in steps from 0. */
export const WARMTHS = 4;
/** The same for the light that falls on the street. */
export const lamplight = (warmth: number): [number, number, number] => {
  const { calm, busy } = LAMPLIGHT;
  const mix = (i: 0 | 1 | 2): number => calm[i] + ((busy[i] - calm[i]) * warmth) / (WARMTHS - 1);
  return [mix(0), mix(1), mix(2)];
};
const vec3 = (color: readonly number[]): string =>
  `vec3(${color.map((part) => part.toFixed(2)).join()})`;

/** Whether a window is lit, by its seed and by the share of lit windows. Seeds below 1 are lit first. */
const LIT = /* glsl */ `
vec3 lamplight(float warmth) {
  return mix(${vec3(LAMPLIGHT.calm)}, ${vec3(LAMPLIGHT.busy)}, warmth / ${(WARMTHS - 1).toFixed(1)});
}
bool isLit(float seed, float house, float share) {
  return share > 0.0 && (seed < 1.0 || hash1(seed * 1.7 + floor(house * 50.0)) < share);
}
`;

export const NOISE = /* glsl */ `
float hash1(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x),
             mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
float clouds(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 5.0) * 0.3 + noise(p * 4.3 + 9.0) * 0.2; }
// Bricks, slabs and the like: a random number per piece, and the distance to the joint in meters.
vec2 courses(vec2 p, vec2 size, float stagger) {
  float row = floor(p.y / size.y);
  float x = p.x + stagger * size.x * mod(row, 2.0);
  vec2 q = vec2(fract(x / size.x), fract(p.y / size.y));
  vec2 e = min(q, 1.0 - q) * size;
  return vec2(hash2(vec2(floor(x / size.x), row)), min(e.x, e.y));
}
`;

const HOUSE_VERTEX = /* glsl */ `
attribute vec2 surfaceUv;
attribute vec4 surfaceInfo;
attribute vec4 state;
// The share of lit windows, plus how warm their light is as a whole number.
attribute float lit;
varying float vLit;
varying vec2 vAt;
varying vec4 vInfo;
varying vec4 vState;
varying float vHouse;
varying vec3 vWorld;
varying vec3 vWorldNormal;
`;

const HOUSE_VERTEX_MAIN = /* glsl */ `
vAt = surfaceUv;
vInfo = surfaceInfo;
vState = state;
vLit = lit;
#ifdef USE_INSTANCING
// Every house is a little different, by where it stands.
vHouse = fract(sin(dot(floor(instanceMatrix[3].xz * 8.0), vec2(12.9898, 78.233))) * 43758.5453);
vec4 place = instanceMatrix * vec4(transformed, 1.0);
vWorld = (modelMatrix * place).xyz;
mat3 turn = mat3(instanceMatrix);
vWorldNormal = turn * (objectNormal / vec3(dot(turn[0], turn[0]), dot(turn[1], turn[1]), dot(turn[2], turn[2])));
#endif
`;

const HOUSE_FRAGMENT = /* glsl */ `
uniform float day;
varying float vLit;
varying vec2 vAt;
varying vec4 vInfo;
varying vec4 vState;
varying float vHouse;
varying vec3 vWorld;
varying vec3 vWorldNormal;
${NOISE}
${LIT}
// Relief in meters, for the bump.
float relief(int surface, vec2 p) {
  if (${S.Brick} || ${S.Firewall}) return smoothstep(0.003, 0.015, courses(p, vec2(0.26, 0.077), 0.5).y) * 0.007;
  if (${S.Tile}) {
    vec2 q = p / vec2(0.2, 0.17);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 f = fract(q);
    return (1.0 - f.y) * 0.022 + smoothstep(0.0, 0.1, min(f.x, 1.0 - f.x)) * 0.007;
  }
  if (${S.Seam}) return (1.0 - smoothstep(0.0, 0.022, 0.275 - abs(fract(p.x / 0.55) - 0.5) * 0.55)) * 0.03;
  if (${S.Rustic}) return smoothstep(0.0, 0.05, courses(p, vec2(1.15, 0.46), 0.5).y) * 0.045;
  if (${S.Stone}) return smoothstep(0.0, 0.012, courses(p, vec2(1.2, 0.6), 0.5).y) * 0.007;
  if (${S.Ceramic}) return smoothstep(0.0, 0.012, courses(p, vec2(0.42, 0.3), 0.0).y) * 0.006;
  if (${S.Plaster}) return noise(p * 24.0) * 0.0022;
  if (${S.Wood}) return smoothstep(0.0, 0.01, 0.07 - abs(fract(p.x / 0.14) - 0.5) * 0.14) * 0.012;
  if (${S.Slabs}) return smoothstep(0.0, 0.015, courses(p, vec2(0.95, 1.3), 0.35).y) * 0.008;
  if (${S.Gravel}) return noise(p * 38.0) * 0.004;
  return 0.0;
}

// A room behind a window, without any geometry: the line of sight goes on behind the glass until it meets
// a wall, the ceiling or the floor.
vec3 room(vec2 p, vec2 size, vec3 ray, float seed, bool shop, out bool curtain) {
  vec2 low = shop ? vec2(-1.0, -0.1) : vec2(-0.9, -0.85);
  vec2 high = size + (shop ? vec2(1.0, 0.7) : vec2(0.9, 0.55));
  float deep = shop ? 6.0 : 4.2;
  vec3 r = vec3(abs(ray.x) < 1e-4 ? 1e-4 : ray.x, abs(ray.y) < 1e-4 ? 1e-4 : ray.y, max(ray.z, 0.05));
  vec3 t = vec3(((r.x > 0.0 ? high.x : low.x) - p.x) / r.x, ((r.y > 0.0 ? high.y : low.y) - p.y) / r.y, deep / r.z);
  float k = min(t.x, min(t.y, t.z));
  vec3 hit = vec3(p, 0.0) + r * k;
  float hue = hash1(seed * 7.3);
  vec3 wall = hue < 0.3 ? vec3(0.67, 0.71, 0.62) : hue < 0.55 ? vec3(0.81, 0.63, 0.48) : vec3(0.84, 0.80, 0.73);
  vec3 c = wall;
  if (k == t.y) c = r.y > 0.0 ? vec3(0.9) : vec3(0.36, 0.24, 0.15);
  else if (k == t.x) c = wall * 0.8;
  else {
    vec2 q = hit.xy - vec2(low.x + 0.4, low.y);
    if (shop) {
      vec2 cell = q / vec2(0.32, 0.42);
      float goods = hash2(floor(cell) + floor(seed));
      if (q.y < 2.3) {
        c = vec3(0.35, 0.27, 0.2);
        if (fract(cell.y) < 0.75 * (0.6 + 0.4 * goods) && fract(cell.x) > 0.08)
          c = mix(vec3(0.62, 0.52, 0.40), 0.5 + 0.5 * cos(6.28 * (goods + vec3(0.0, 0.33, 0.67))), 0.35);
      }
    } else {
      if (abs(q.x - 1.2) < 0.45 && abs(q.y - 1.65) < 0.33)
        c = 0.6 * (0.5 + 0.5 * cos(6.28 * (hash1(seed * 3.1) + vec3(0.0, 0.25, 0.5))));
      if (q.y < 0.85 && hash1(seed * 5.7) > 0.4) c = vec3(0.33, 0.21, 0.14);
    }
  }
  c *= 1.0 - 0.5 * clamp(hit.z / deep, 0.0, 1.0);
  curtain = false;
  if (!shop) {
    float kind = hash1(seed * 11.9);
    float open = 0.12 + 0.3 * hash1(seed * 4.4);
    float x = p.x / size.x;
    curtain = kind < 0.55 ? (x < open || x > 1.0 - open) : kind < 0.68 && p.y / size.y > 1.0 - 0.75 * hash1(seed * 9.0);
    if (curtain) c = (kind < 0.55 ? vec3(0.88, 0.85, 0.78) : vec3(0.80, 0.70, 0.52)) * (0.75 + 0.25 * sin(p.x * 52.0));
  }
  return c;
}

struct Look { vec3 color; float rough; float mirror; vec3 light; };

Look lookOf(int surface, vec3 base, vec2 p, float pixel) {
  Look s = Look(base, 0.9, 0.04, vec3(0.0));
  float fine = 1.0 - smoothstep(0.02, 0.07, pixel);
  float coarse = 1.0 - smoothstep(0.1, 0.4, pixel);
  vec2 wide = p + vec2(vHouse * 97.0, 0.0);
  float dirt = 1.0 - 0.28 * exp(-max(p.y, 0.0) / 0.7);

  if (${S.Plaster} || ${S.Rustic}) {
    float streak = noise(wide * vec2(2.6, 0.16)) * 0.6 + noise(wide * vec2(7.0, 0.3)) * 0.4;
    // Neighbors don't buy the same paint.
    s.color *= mix(vec3(1.0), mix(vec3(1.08, 0.94, 0.86), vec3(0.95, 1.03, 1.08), vHouse), 0.8);
    s.color *= (0.94 + 0.12 * clouds(wide * 0.45)) * mix(1.0, 0.86 + 0.2 * streak, 0.55) * dirt;
    if (${S.Rustic}) s.color *= mix(1.0, 0.62 + 0.38 * smoothstep(0.0, 0.04, courses(p, vec2(1.15, 0.46), 0.5).y), 1.0 - smoothstep(0.05, 0.25, pixel));
  } else if (${S.Brick} || ${S.Firewall}) {
    vec2 c = courses(p, vec2(0.26, 0.077), 0.5);
    vec3 b = base * mix(1.0, 0.72 + 0.5 * c.x, fine) * (0.86 + 0.28 * clouds(wide * 0.6)) * (0.9 + 0.2 * vHouse);
    b = mix(b, b * vec3(0.55, 0.52, 0.56), step(0.93, c.x) * fine);
    s.color = mix(b, vec3(0.42, 0.38, 0.33), (1.0 - smoothstep(0.002, 0.009, c.y)) * 0.75 * fine) * dirt;
    if (${S.Firewall}) {
      // Old party walls: plaster that stayed, soot, traces of the house that is gone.
      float old = clouds(wide * vec2(0.09, 0.07) + 3.0) + 0.3 * (clouds(wide * 0.9) - 0.5);
      s.color = mix(s.color, vec3(0.42, 0.37, 0.30) * (0.8 + 0.4 * clouds(wide * 0.8)), smoothstep(0.44, 0.66, old) * 0.6);
      s.color *= 0.75 + 0.35 * noise(wide * vec2(1.1, 0.09));
    }
  } else if (${S.Tile}) {
    vec2 q = p / vec2(0.2, 0.17);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    s.color *= mix(1.0, (0.76 + 0.42 * hash2(floor(q))) * (0.6 + 0.4 * smoothstep(0.0, 0.25, fract(q.y))), fine);
    s.color *= (0.8 + 0.4 * clouds(wide * 0.35)) * (0.85 + 0.3 * vHouse);
    s.color = mix(s.color, vec3(0.16, 0.17, 0.10), 0.35 * smoothstep(0.55, 0.8, clouds(wide * 0.5 + 20.0)));
    s.rough = 0.8;
  } else if (${S.Seam}) {
    s.color *= (0.82 + 0.36 * clouds(wide * vec2(1.6, 0.35))) * (0.92 + 0.16 * hash1(floor(p.x / 0.55)));
    s.rough = 0.5;
  } else if (${S.Stone} || ${S.Ceramic}) {
    bool stone = ${S.Stone};
    vec2 c = stone ? courses(p, vec2(1.2, 0.6), 0.5) : courses(p, vec2(0.42, 0.3), 0.0);
    s.color *= mix(1.0, (0.9 + 0.18 * c.x) * (0.7 + 0.3 * smoothstep(0.0, 0.012, c.y)), stone ? coarse : fine);
    s.color *= (0.92 + 0.16 * clouds(wide * vec2(0.4, 1.4))) * dirt;
    s.rough = stone ? 0.75 : 0.35;
  } else if (${S.Wood}) {
    s.color *= mix(1.0, 0.8 + 0.4 * hash1(floor(p.x / 0.14)), coarse) * (0.88 + 0.24 * noise(p * vec2(40.0, 1.6)));
    s.rough = 0.75;
  } else if (${S.Gravel}) {
    s.color *= 0.82 + 0.3 * clouds(wide * 0.6) + 0.25 * (hash2(floor(p * 22.0)) - 0.5) * fine;
  } else if (${S.Slabs}) {
    vec2 c = courses(p, vec2(0.95, 1.3), 0.35);
    s.color *= mix(1.0, (0.86 + 0.26 * c.x) * (0.65 + 0.35 * smoothstep(0.0, 0.02, c.y)), coarse) * (0.9 + 0.2 * clouds(p * 0.8));
  } else if (${S.Grass}) {
    s.color = mix(base, base * vec3(1.2, 1.1, 0.85), smoothstep(0.4, 0.85, clouds(wide * 0.22)));
    s.color *= 0.78 + 0.3 * noise(p * 5.0) + 0.24 * (noise(p * 26.0) - 0.5) * fine;
  } else if (${S.Leaf}) {
    s.rough = 0.75;
  } else if (${S.Paint}) {
    s.rough = 0.55;
  } else if (${S.Metal}) {
    s.rough = 0.45;
  } else if (${S.Pane}) {
    s.rough = 0.15;
    s.mirror = 0.08;
    if (isLit(vInfo.y, vHouse, fract(vLit))) s.light = lamplight(floor(vLit)) * 0.85;
  } else if (${S.Glass} || ${S.Shop}) {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(vWorld - cameraPosition);
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
    bool curtain;
    vec3 inside = room(p, vInfo.zw, vec3(dot(V, T), V.y, -dot(V, N)), vInfo.y + floor(vHouse * 50.0), ${S.Shop}, curtain);
    // By day, some light falls in from outside. A lamp hangs in the middle of the ceiling.
    vec3 light = vec3((curtain ? 0.34 : ${S.Shop} ? 0.25 : 0.085) * mix(0.06, 1.0, day));
    if (isLit(vInfo.y, vHouse, fract(vLit))) light += lamplight(floor(vLit)) * (curtain ? 0.85 : 1.1);
    s = Look(vec3(0.0), 0.04, 0.1, inside * light);
  }
  return s;
}
`;

/** For the models of the kit: colors by surface, changed by the attribute `state` of each instance. */
export function houseMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = DAY;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${HOUSE_VERTEX}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${HOUSE_VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HOUSE_FRAGMENT}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
int surface = int(vInfo.x + 0.5);
vec2 alongX = dFdx(vAt), alongY = dFdy(vAt);
float pixel = max(length(alongX), length(alongY));
Look look = lookOf(surface, diffuseColor.rgb, vAt, pixel);
// A lens paints over everything, but light and dark parts stay apart.
float shade = 0.45 + 0.75 * dot(look.color + look.light, vec3(0.3, 0.59, 0.11));
float over = min(vState.a, 1.0);
look.color = mix(look.color, vState.rgb * shade, over);
// Above 1, it shines in that color.
look.light = look.light * (1.0 - over) + vState.rgb * max(vState.a - 1.0, 0.0);
// At night it has to shine a little, or its color would be lost.
look.light += vState.rgb * shade * over * 0.3 * (1.0 - day);
diffuseColor.rgb = look.color;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = look.rough;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
float bump = 1.0 - smoothstep(0.02, 0.09, pixel);
if (bump > 0.0 && !${S.Leaf}) {
  // Like the bump maps of three.js, with a formula instead of a texture. The relief is in meters, the
  // city is not.
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  float unit = length(sx) / max(length(alongX), 1e-6);
  float h = relief(surface, vAt);
  vec2 dh = vec2(relief(surface, vAt + alongX) - h, relief(surface, vAt + alongY) - h) * bump * min(unit, 2.0);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
}`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */ `#include <lights_physical_fragment>
material.specularColor = vec3(look.mirror);
material.specularColorBlended = vec3(look.mirror);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += look.light;`,
      );
  };
  return material;
}

/** Added to the building in the attribute `look` of a box that a lens has painted. */
export const PAINTED = 16;
/** The same for how many windows are lit, from 0 to LIT_LEVELS - 1. */
export const LIT_LEVEL = 32;
export const LIT_LEVELS = 8;
/** And for how warm their light is, from 0 to WARMTHS - 1. */
export const WARMTH = LIT_LEVEL * LIT_LEVELS;
/** The share of lit windows for a level. */
export const litShare = (level: number): number =>
  level === 0 ? 0 : 0.25 + (0.7 * (level - 1)) / (LIT_LEVELS - 2);

/** Wall and roof of each building from far away, in the order of Building. */
export const FAR_WALLS: readonly THREE.ColorRepresentation[] = [
  '#96543f', // program
  '#c9ac70', // library
  '#aaa597', // source code
  '#d4bf97', // text
  '#cdc8bb', // media
  '#c1beb5', // archive
  '#3f5f50', // links and special files
  '#b3aa9b', // unknown
  '#857f75', // folder
  '#6b8143', // park
];
const FAR_ROOFS: readonly THREE.ColorRepresentation[] = [
  '#5b5550',
  '#594842',
  '#5a5956',
  '#865241',
  '#76854f',
  '#74a892',
  '#74a892',
  '#7b776e',
  '#8f8a80',
  '#6b8143',
];

/** For the box that every file and folder has: windows and roof as a pattern, nothing else. */
export function boxMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = DAY;
    shader.uniforms.roofs = { value: FAR_ROOFS.map((color) => new THREE.Color(color)) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute float look;
flat varying int vLook;
varying vec3 vLocal;
flat varying vec3 vSize;
flat varying vec3 vSide;
varying vec2 vGround;`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
vLook = int(look + 0.5);
vLocal = position;
vSide = normal;
#ifdef USE_INSTANCING
vSize = vec3(instanceMatrix[0][0], instanceMatrix[1][1], instanceMatrix[2][2]);
vGround = (instanceMatrix * vec4(position, 1.0)).xz;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float day;
uniform vec3 roofs[${String(FAR_ROOFS.length)}];
flat varying int vLook;
varying vec3 vLocal;
flat varying vec3 vSize;
flat varying vec3 vSide;
varying vec2 vGround;
${NOISE}
${LIT}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
int warmth = vLook / ${String(WARMTH)};
int lights = vLook - warmth * ${String(WARMTH)};
int level = lights / ${String(LIT_LEVEL)};
int kind = lights - level * ${String(LIT_LEVEL)};
bool painted = kind >= ${String(PAINTED)};
int building = painted ? kind - ${String(PAINTED)} : kind;
vec3 shining = painted ? diffuseColor.rgb * 0.3 * (1.0 - day) : vec3(0.0);
if (building == ${String(Building.Folder)}) {
  if (vSide.y > 0.5) {
    // Granite slabs, as on every sidewalk of Berlin.
    float pixel = max(length(dFdx(vGround)), length(dFdy(vGround)));
    vec2 slab = courses(vGround, vec2(0.38, 0.54), 0.35);
    float show = 1.0 - smoothstep(0.05, 0.2, pixel);
    diffuseColor.rgb *= mix(1.0, (0.9 + 0.18 * slab.x) * (0.72 + 0.28 * smoothstep(0.0, 0.025, slab.y)), show);
    if (pixel < 8.0) diffuseColor.rgb *= 0.9 + 0.2 * clouds(vGround * 0.12);
  }
} else if (building == ${String(Building.Park)}) {
  float pixel = max(length(dFdx(vGround)), length(dFdy(vGround)));
  diffuseColor.rgb *= mix(1.0, 0.72 + 0.35 * clouds(vGround * 0.35) + 0.2 * noise(vGround * 9.0), 1.0 - smoothstep(0.2, 2.0, pixel));
} else if (vSide.y > 0.5) {
  diffuseColor.rgb = painted ? diffuseColor.rgb * 0.85 : roofs[building];
} else {
  // About as many floors and windows as the model has that takes over from nearby.
  float wide = abs(vSide.x) > 0.5 ? vSize.z : vSize.x;
  float along = abs(vSide.x) > 0.5 ? vLocal.z : vLocal.x;
  vec2 count = max(vec2(2.0, 1.0), floor(vec2(wide, vSize.y) / vec2(1.25, 1.5) + 0.5));
  vec2 at = vec2(along, vLocal.y) * count;
  vec2 edge = fwidth(at);
  vec2 f = fract(at);
  vec2 lo = vec2(0.3, 0.25), hi = vec2(0.7, 0.78);
  vec2 inside = smoothstep(lo - edge, lo + edge, f) * (1.0 - smoothstep(hi - edge, hi + edge, f));
  // Smaller than a few pixels, the pattern gives way to its average.
  float share = mix(inside.x * inside.y, 0.21, smoothstep(0.25, 0.7, max(edge.x, edge.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, painted ? diffuseColor.rgb * 0.45 : vec3(0.045, 0.052, 0.062), share);
  if (level > 0) {
    float many = 0.25 + 0.7 * float(level - 1) / ${String(LIT_LEVELS - 2)}.0;
    vec2 pane = floor(at);
    // The one next to the corner is always lit.
    float seed = pane.x + pane.y < 0.5 ? 0.5 : 1.0 + 98.0 * hash2(pane + vSize.xz * 7.0);
    float on = mix(isLit(seed, 0.0, many) ? 1.0 : 0.0, many, smoothstep(0.25, 0.7, max(edge.x, edge.y)));
    // Smaller than a pixel they shine more, or they would be lost at night.
    float far = smoothstep(0.25, 0.7, max(edge.x, edge.y));
    shining += lamplight(float(warmth)) * 0.85 * share * on * mix(1.0, 2.2 - 1.2 * day, far);
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        // The models also get light from the sky (scene.environment), which this simple material ignores.
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.05, 0.065, 0.11), vec3(0.17, 0.18, 0.2), day) + shining;`,
      );
  };
  return material;
}
