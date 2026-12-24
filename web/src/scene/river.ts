import * as THREE from 'three';

import { bridgesOn } from '../layout/center';
import { FLOOR } from '../layout/plots';
import type { Terrain } from '../layout/terrain';
import { Pieces } from './pieces';

// The Spree (ADR 0037): a ribbon of water that follows the bends of the river, with a wall, a promenade and a road on both banks
// as far as the city reaches, and meadows beyond.

/** The heights, in units of the city. The water is as high as that in the harbor. */
const WATER = 0.35;
const WALL = 0.95;
/** A little below the plots, which lie over the outer part of the bank. */
const BANK = FLOOR - 0.14;
const LAND = -1.6;
/** From the water's edge: how thick the wall is, and where the promenade, a strip of lawn, the road with its sidewalk, the
 * lawn below the first plots, and the slope to the meadows end. */
const ACROSS = {
  wall: 0.6,
  walk: 3,
  verge: 4.2,
  road: 7.8,
  sidewalk: 9,
  lawn: 32,
  slope: 42,
} as const;
/** Seen from above, this many units of the river are one straight piece. */
const PIECE = 12;
/** Below this height of the camera, bridges have their small parts. */
const DETAILED_BELOW = 170;

const color = (hex: string): THREE.Color => new THREE.Color(hex);
const STONE = color('#a39a88');
const WALK = color('#8f897d');
const ASPHALT = color('#4c4c4f');
const GRASS = color('#5a7438');
const MEADOW = color('#6c8541');

export class River {
  readonly group = new THREE.Group();
  private readonly bridges = new Pieces();
  private readonly water = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshStandardMaterial({ color: '#2d4b57', roughness: 0.4 }),
  );
  private readonly banks = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );

  constructor() {
    this.water.receiveShadow = true;
    this.banks.receiveShadow = true;
    // Both reach from one end of the land to the other, so they are always in view.
    this.water.frustumCulled = false;
    this.banks.frustumCulled = false;
    this.group.add(this.water, this.banks, this.bridges.group);
  }

  /** Lays the river through a land, `reach` units to the west and east. */
  show(terrain: Terrain, reach: number): void {
    const points: number[] = [];
    for (let x = -reach; x <= reach; x += PIECE) {
      points.push(x);
    }
    const ship = terrain.plots.Shipyard;
    /** From the middle of the river to the side: where a point is that lies `away` from the shore. */
    const beside = (x: number, side: number, away: number): [number, number] => {
      const slope = terrain.slopeAt(x);
      const long = Math.hypot(1, slope);
      const far = side * (terrain.shoreAt(x) + away);
      return [x - (far * slope) / long, terrain.riverAt(x) + far / long];
    };

    const wet: number[] = [];
    for (const x of points) {
      for (const side of [-1, 1]) {
        const [px, pz] = beside(x, side, 0.1);
        wet.push(px, WATER, pz);
      }
    }
    fill(this.water.geometry, wet, 2, points.length);
    this.water.geometry.computeVertexNormals();

    // Across each bank, from the water outward.
    const position: number[] = [];
    const paint: number[] = [];
    for (const side of [-1, 1]) {
      for (const x of points) {
        const [cx, cz] = beside(x, side, 14);
        const isInCity = terrain.fromCity(cx, cz) < 0;
        // The harbor has a quay of its own, and is open to the river.
        const isHarbor =
          side < 0 && ship !== undefined && x > ship.x - 1 && x < ship.x + ship.width + 1;
        const wall = isHarbor ? LAND : isInCity ? WALL : BANK;
        const bank = isHarbor ? LAND : BANK;
        const stone = isInCity ? STONE : GRASS;
        const walk = isInCity ? WALK : GRASS;
        const road = isInCity ? ASPHALT : GRASS;
        const rows = [
          [0, LAND, stone],
          [0, wall, stone],
          [ACROSS.wall, wall, stone],
          [ACROSS.wall, bank, walk],
          [ACROSS.walk, bank, walk],
          [ACROSS.walk, bank, GRASS],
          [ACROSS.verge, bank, GRASS],
          [ACROSS.verge, bank, road],
          [ACROSS.road, bank, road],
          [ACROSS.road, bank, walk],
          [ACROSS.sidewalk, bank, walk],
          [ACROSS.sidewalk, bank, GRASS],
          [ACROSS.lawn, bank, GRASS],
          [ACROSS.slope, LAND, MEADOW],
        ] as const;
        for (const [away, y, { r, g, b }] of rows) {
          const [px, pz] = beside(x, side, away);
          position.push(px, y, pz);
          paint.push(r, g, b);
        }
      }
    }
    const { geometry } = this.banks;
    fill(geometry, position, position.length / 6 / points.length, points.length, 2);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3));
    // All of it faces up, whatever its slope: a wall this low only shows its top.
    const up = position.map((_, i) => (i % 3 === 1 ? 1 : 0));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(up, 3));

    this.bridges.show(bridgesOn(terrain.bridges()), () => null);
  }

  /** Chooses the level of detail. Returns whether that is new. */
  look(camera: THREE.Camera): boolean {
    return this.bridges.setDetailed(camera.position.y < DETAILED_BELOW);
  }
}

/** A surface from rows of `across` points each. With several `parts`, one after the other, there is a gap between them. */
function fill(
  geometry: THREE.BufferGeometry,
  position: number[],
  across: number,
  rows: number,
  parts = 1,
): void {
  const index: number[] = [];
  for (let part = 0; part < parts; part++) {
    for (let row = 0; row < rows - 1; row++) {
      for (let i = 0; i < across - 1; i++) {
        const a = (part * rows + row) * across + i;
        const b = a + across;
        // The first of two parts runs away from the viewer, so its other side is up.
        if (parts === 2 && part === 0) {
          index.push(a, b, a + 1, b, b + 1, a + 1);
        } else {
          index.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
}
