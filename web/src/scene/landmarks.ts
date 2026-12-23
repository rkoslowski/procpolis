import * as THREE from 'three';

import {
  isGround,
  pickPlace,
  type CivicPlan,
  type Piece,
  type Place,
} from '../layout/civic-layout';
import type { Shade } from '../layout/quarter';
import type { Box, Ray } from '../layout/treemap';
import { GLOW_MS, GLOWS, type Glow } from './glows';
import { heat } from './heat';
import { Pieces, type Tint } from './pieces';

const GROUND = 0x141b33;
const SECTION = 0x1e2847;
/** Compared with the height it lies at, which is at most a hundredth of the city. */
const PLATE_LIGHT = 12;
const COLORS: Readonly<Record<Exclude<Shade, number>, number>> = {
  good: 0x4fb286,
  weak: 0xff7a59,
  info: 0x5b8def,
  quiet: 0x3f4a70,
  plain: 0x8390bd,
};
/** How fast buildings follow their facts: after this time, about two thirds of the way. */
const EASE_MS = 250;
/** What is in a tank is a little narrower than the tank, and ends below its lid when it is full. */
const FILLING = 0.86;
const FULL = 0.99;
/** The bottom of an empty tank. Without any height, it would flicker and be drawn black. */
const FLAT = 5e-4;
const EMPTY: CivicPlan = { places: [], pieces: [] };
/** Light behind an open door, and what calls for help. */
const LIGHTS = { light: new THREE.Color('#ffb84d'), alarm: new THREE.Color('#ff1a08') };
/** What shines is darker to begin with, or the light would wash out its color. */
const SHINING = 0.28;
/** Models show their small parts when the camera is closer than this, in sides of the city. */
const DETAILED_WITHIN = 0.5;

/**
 * Draws the quarters (ADR 0016). Those with a landmark consist of models (Pieces). In the others, like the files, all of them are one unit cube drawn many times; the
 * glass of the tanks is a second one, because it is transparent.
 *
 * There are about a thousand of them, so all are written anew while something moves. Telling apart
 * what changed, as City does for hundreds of thousands of files, would cost more code than time.
 */
export class Landmarks {
  /** The plan measures in sides of the city, so this group is scaled by that side. */
  readonly group = new THREE.Group();
  private plan = EMPTY;
  /** The places that are drawn as boxes. */
  private boxes: readonly Place[] = [];
  /** The models, by the name of their quarter. */
  private readonly pieces = new Map<string, Pieces>();
  /** Whether shadows have to be drawn again. */
  shadowsStale = false;
  private byId: ReadonlyMap<string, Place> = new Map();
  private solids: THREE.InstancedMesh | null = null;
  private glass: THREE.InstancedMesh | null = null;
  private readonly solidMaterial = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  private readonly glassMaterial = new THREE.MeshBasicMaterial({
    color: 0xbfd4ff,
    depthWrite: false, // or the glass in front would hide the one behind it
    opacity: 0.13,
    transparent: true,
  });
  /** How high each solid part is drawn at the moment, by id of its place. */
  private heights = new Map<string, number>();
  private readonly glows = new Map<string, { readonly until: number; readonly glow: Glow }>();
  private moving = false;
  private before = 0;

  constructor(private readonly unitBox: THREE.BufferGeometry) {}

  get places(): readonly Place[] {
    return this.plan.places;
  }

  find(id: string): Place | undefined {
    return this.byId.get(id);
  }

  /** The box of a place in the units of the scene. */
  worldBox({ box }: Place): Box {
    const scale = this.group.scale.x;
    return {
      x: box.x * scale,
      z: box.z * scale,
      width: box.width * scale,
      depth: box.depth * scale,
      base: box.base * scale,
      height: box.height * scale,
    };
  }

  /** The height of the tallest model of a quarter, or 0 for anything else, in the units of the scene. */
  skyline(id: string): number {
    const place = this.byId.get(id);
    if (place?.section !== null) {
      return 0;
    }
    return this.plan.pieces
      .filter(({ quarter }) => quarter === place.quarter.name)
      .reduce((top, { box }) => Math.max(top, (box.base + box.height) * this.group.scale.x), 0);
  }

  pick({ origin, direction }: Ray): { id: string; distance: number } | null {
    const scale = this.group.scale.x;
    const scaled = { x: origin.x / scale, y: origin.y / scale, z: origin.z / scale };
    const hit = pickPlace(this.plan, { origin: scaled, direction });
    return hit === null ? null : { id: hit.place.id, distance: hit.distance * scale };
  }

  show(plan: CivicPlan): void {
    this.plan = plan;
    this.byId = new Map(plan.places.map((place) => [place.id, place]));
    this.boxes = plan.places.filter(({ isModeled }) => isModeled !== true);
    for (const { quarter } of plan.pieces) {
      if (!this.pieces.has(quarter)) {
        const pieces = new Pieces();
        this.pieces.set(quarter, pieces);
        this.group.add(pieces.group);
      }
    }
    for (const [name, pieces] of this.pieces) {
      const own = plan.pieces.filter(({ quarter }) => quarter === name);
      this.shadowsStale = pieces.show(own, this.tintOf) || this.shadowsStale;
    }
    // Buildings that are gone are forgotten, new ones grow out of the ground.
    this.heights = new Map(this.boxes.map(({ id }) => [id, this.heights.get(id) ?? 0]));
    const tanks = this.boxes.filter(({ building }) => building?.level != null);
    this.solids = this.reserve(this.solids, this.solidMaterial, this.boxes.length);
    this.glass = this.reserve(this.glass, this.glassMaterial, tanks.length);
    this.color(this.solids);
    tanks.forEach(({ box }, i) => {
      this.write(this.glass, i, box, box.height);
    });
    this.moving = true;
  }

  /** Lights up a building for a moment. */
  highlight(id: string, now: number, glow: Glow): void {
    this.glows.set(id, { until: now + GLOW_MS, glow });
    this.pieces.forEach((pieces) => {
      pieces.fill(this.tintOf);
    });
    if (this.solids !== null) {
      this.color(this.solids);
    }
  }

  private fadeGlows(now: number): void {
    const done = [...this.glows].filter(([, { until }]) => until <= now);
    done.forEach(([id]) => this.glows.delete(id));
    if (done.length > 0) {
      this.pieces.forEach((pieces) => {
        pieces.fill(this.tintOf);
      });
    }
    if (done.length > 0 && this.solids !== null) {
      this.color(this.solids);
    }
  }

  /** Brings the heights closer to what the facts say. */
  animate(now: number): void {
    const elapsed = now - this.before;
    this.before = now;
    this.fadeGlows(now);
    if (!this.moving || this.solids === null) {
      return;
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = still ? 1 : 1 - Math.exp(-elapsed / EASE_MS);
    this.moving = false;
    this.boxes.forEach(({ id, box, building }, i) => {
      const level = building?.level ?? null;
      const target = level === null ? box.height : Math.max(FLAT, box.height * level * FULL);
      const height = this.heights.get(id) ?? 0;
      const isThere = Math.abs(target - height) < 1e-5;
      const next = isThere ? target : height + (target - height) * step;
      this.moving ||= !isThere;
      this.heights.set(id, next);
      this.write(this.solids, i, level === null ? box : filling(box), next);
    });
  }

  /** Chooses the level of detail of each quarter by its distance. */
  look(camera: THREE.Camera): void {
    const scale = this.group.scale.x;
    const eye = camera.position;
    for (const { quarter, section, box } of this.plan.places) {
      const pieces = section === null ? this.pieces.get(quarter.name) : undefined;
      if (pieces === undefined) {
        continue;
      }
      const x = THREE.MathUtils.clamp(eye.x, box.x * scale, (box.x + box.width) * scale);
      const z = THREE.MathUtils.clamp(eye.z, box.z * scale, (box.z + box.depth) * scale);
      const near = Math.hypot(eye.x - x, eye.y, eye.z - z) < DETAILED_WITHIN * scale;
      this.shadowsStale = pieces.setDetailed(near) || this.shadowsStale;
    }
  }

  private readonly tintOf = ({ place, tint, lit }: Piece): Tint | null => {
    const glow = place === null ? undefined : this.glows.get(place);
    if (glow !== undefined) {
      return [GLOWS[glow.glow], 1];
    }
    if (tint === undefined) {
      return null;
    }
    const color = new THREE.Color();
    if (tint === 'light' || tint === 'alarm') {
      color.copy(LIGHTS[tint]);
    } else if (typeof tint === 'number') {
      heat(color, tint, lit === true ? SHINING : undefined);
    } else {
      color.setHex(COLORS[tint]);
    }
    return [color, lit === true ? 2 : 0.8];
  };

  private color(mesh: THREE.InstancedMesh): void {
    const color = new THREE.Color();
    this.boxes.forEach((place, i) => {
      const { section, building, box } = place;
      const lit = this.glows.get(place.id);
      if (lit !== undefined) {
        color.copy(GLOWS[lit.glow]);
      } else if (building === null || isGround(place)) {
        // The higher a plate lies, the lighter it is.
        color.setHex(section === null ? GROUND : SECTION).offsetHSL(0, 0, PLATE_LIGHT * box.base);
      } else if (typeof building.shade === 'number') {
        heat(color, building.shade);
      } else {
        color.setHex(COLORS[building.shade]);
      }
      mesh.setColorAt(i, color);
    });
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  }

  private write(mesh: THREE.InstancedMesh | null, i: number, box: Box, height: number): void {
    if (mesh === null) {
      return;
    }
    const matrix = new THREE.Matrix4().makeScale(box.width, Math.max(1e-6, height), box.depth);
    mesh.setMatrixAt(i, matrix.setPosition(box.x, box.base, box.z));
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** A mesh with room for `count` boxes: the old one if it is large enough. */
  private reserve(
    old: THREE.InstancedMesh | null,
    material: THREE.Material,
    count: number,
  ): THREE.InstancedMesh {
    if (old !== null && old.instanceMatrix.count >= count) {
      old.count = count;
      return old;
    }
    if (old !== null) {
      this.group.remove(old);
      old.dispose();
    }
    const mesh = new THREE.InstancedMesh(this.unitBox, material, Math.ceil(count * 1.25));
    mesh.count = count;
    mesh.frustumCulled = false; // its bounds would have to follow every change
    this.group.add(mesh);
    return mesh;
  }
}

function filling(box: Box): Box {
  const width = box.width * FILLING;
  const depth = box.depth * FILLING;
  return {
    ...box,
    x: box.x + (box.width - width) / 2,
    z: box.z + (box.depth - depth) / 2,
    width,
    depth,
  };
}
