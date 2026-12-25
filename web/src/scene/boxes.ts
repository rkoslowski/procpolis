import * as THREE from 'three';

import type { CityLayout } from '../layout/districts';
import type { Box } from '../layout/treemap';
import { Pace, type Work } from '../layout/work';
import { GROUND } from '../store/fs-store';
import { riseShadow, type Rise } from './rise';

/** Boxes per tile. Fewer make more draw calls, more send more of what is outside the picture to the graphics card. */
export const TILE = 4096;
const NONE = -1;

interface Tile {
  readonly mesh: THREE.InstancedMesh;
  used: number;
  moved: boolean;
  painted: boolean;
}

/**
 * The simple box that every file has. They are sorted into tiles of neighbors, one InstancedMesh each, and
 * the renderer skips the tiles outside the picture. One mesh for all needs a single draw call, but with a million files
 * the graphics card then works on every box in every frame (ADR 0033).
 */
export class Boxes {
  readonly group = new THREE.Group();
  private readonly tiles: Tile[] = [];
  /** Where the box of a row is: number of the tile times TILE, plus the place in it. */
  private places = new Int32Array(0);
  private readonly dirty = new Set<Tile>();

  /** `box` is the unit cube of City, with its corner at the origin. */
  constructor(
    private readonly box: THREE.BufferGeometry,
    private readonly material: THREE.Material,
  ) {}

  /** Gives all files of a city a place, with room for `capacity` rows. Comes before anything else. */
  *arrange(layout: CityLayout, capacity: number): Work<void> {
    this.places = new Int32Array(capacity).fill(NONE);
    const pace = new Pace();
    // A folder with everything in it before the next one: whoever is close in this order is close in the city.
    const open = [GROUND];
    for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
      for (const row of layout.children(dir)) {
        if (pace.isDue()) yield;
        if (layout.height[row] === 0) {
          open.push(row); // a folder is part of the ground
        } else {
          this.placeOf(row);
        }
      }
    }
  }

  dispose(): void {
    for (const { mesh } of this.tiles) {
      mesh.dispose(); // frees the instance buffers; the material is shared
      mesh.geometry.dispose();
    }
  }

  /** Puts the box of a row somewhere. Without a box, or with an empty one, nothing is drawn. */
  setBox(row: number, box: Box | null): void {
    const isEmpty = box === null || box.width === 0;
    if (isEmpty && (this.places[row] ?? NONE) === NONE) {
      return;
    }
    const place = this.placeOf(row);
    const tile = this.tileOf(place);
    // A 4x4 matrix in column order that only scales and moves. Writing it directly takes a fraction of the time of
    // Matrix4.compose(), which also handles rotation.
    const matrices = tile.mesh.instanceMatrix.array;
    const m = (place % TILE) * 16;
    matrices.fill(0, m, m + 15);
    matrices[m + 15] = 1;
    if (!isEmpty) {
      matrices[m] = box.width;
      matrices[m + 5] = box.height;
      matrices[m + 10] = box.depth;
      matrices[m + 12] = box.x;
      matrices[m + 13] = box.base;
      matrices[m + 14] = box.z;
    }
    tile.moved = true;
    this.dirty.add(tile);
  }

  /** `look` is what boxMaterial() expects. */
  setColor(row: number, color: THREE.Color, look: number): void {
    const place = this.places[row] ?? NONE;
    if (place === NONE) {
      return;
    }
    const tile = this.tileOf(place);
    const { mesh } = tile;
    const i = place % TILE;
    if (mesh.instanceColor !== null) {
      color.toArray(mesh.instanceColor.array, i * 3);
    }
    mesh.geometry.getAttribute('look').setX(i, look);
    tile.painted = true;
    this.dirty.add(tile);
  }

  /** How the box of a row comes to where it is. */
  setRise(row: number, [when, depth]: Rise): void {
    const place = this.places[row] ?? NONE;
    if (place !== NONE) {
      const rise = this.tileOf(place).mesh.geometry.getAttribute('rise');
      rise.setXY(place % TILE, when, depth);
      rise.needsUpdate = true;
    }
  }

  /** Sends what was written to the graphics card with the next frame. A tile outside the picture waits. */
  flush(): void {
    for (const tile of this.dirty) {
      const { mesh } = tile;
      mesh.count = tile.used;
      if (tile.moved) {
        mesh.instanceMatrix.needsUpdate = true;
        Boxes.measure(tile);
      }
      if (tile.painted) {
        if (mesh.instanceColor !== null) {
          mesh.instanceColor.needsUpdate = true;
        }
        mesh.geometry.getAttribute('look').needsUpdate = true;
      }
      tile.moved = false;
      tile.painted = false;
    }
    this.dirty.clear();
  }

  /** The sphere around all boxes of a tile. Three.js would transform the corners of each, which takes much longer. */
  private static measure({ mesh, used }: Tile): void {
    const m = mesh.instanceMatrix.array;
    const { min, max } = BOUNDS.makeEmpty();
    for (let i = 0; i < used * 16; i += 16) {
      const width = m[i] ?? 0;
      if (width > 0) {
        const [x = 0, y = 0, z = 0] = [m[i + 12], m[i + 13], m[i + 14]];
        min.set(Math.min(min.x, x), Math.min(min.y, y), Math.min(min.z, z));
        max.x = Math.max(max.x, x + width);
        max.y = Math.max(max.y, y + (m[i + 5] ?? 0));
        max.z = Math.max(max.z, z + (m[i + 10] ?? 0));
      }
    }
    mesh.boundingSphere ??= new THREE.Sphere();
    BOUNDS.getBoundingSphere(mesh.boundingSphere); // an empty one is never in the picture
  }

  private placeOf(row: number): number {
    const old = this.places[row] ?? NONE;
    if (old !== NONE) {
      return old;
    }
    let tile = this.tiles.at(-1);
    if (tile === undefined || tile.used === TILE) {
      tile = this.addTile();
    }
    const place = (this.tiles.length - 1) * TILE + tile.used;
    tile.used += 1;
    if (row >= this.places.length) {
      const grown = new Int32Array(Math.ceil((row + 1) * 1.5)).fill(NONE);
      grown.set(this.places);
      this.places = grown;
    }
    this.places[row] = place;
    return place;
  }

  private tileOf(place: number): Tile {
    const tile = this.tiles[Math.floor(place / TILE)];
    if (tile === undefined) {
      throw new Error('a box without a tile');
    }
    return tile;
  }

  private addTile(): Tile {
    // A copy, because the attribute `look` belongs to this tile alone.
    const geometry = this.box.clone();
    geometry.setAttribute('look', new THREE.InstancedBufferAttribute(new Uint16Array(TILE), 1));
    geometry.setAttribute(
      'rise',
      new THREE.InstancedBufferAttribute(new Float32Array(TILE * 2), 2),
    );
    const mesh = new THREE.InstancedMesh(geometry, this.material, TILE);
    mesh.customDepthMaterial = riseShadow;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TILE * 3), 3);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const tile = { mesh, used: 0, moved: false, painted: false };
    this.tiles.push(tile);
    this.group.add(mesh);
    return tile;
  }
}

const BOUNDS = new THREE.Box3();
