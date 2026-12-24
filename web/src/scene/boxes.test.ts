import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { CityLayout } from '../layout/districts';
import { finish } from '../layout/work';
import { FsStore } from '../store/fs-store';
import { columns, dir, file } from '../store/testing';
import { Boxes, TILE } from './boxes';

const unit = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshBasicMaterial();

/** Two folders with enough files for several tiles, all boxes written. */
function city() {
  const store = new FsStore();
  const files = (from: number, count: number, parent: number) =>
    Array.from({ length: count }, (_, i) => file(from + i, parent, 100));
  store.applyCreates(
    columns([
      dir(1, 0, '/usr'),
      dir(2, 0, '/home/me'),
      ...files(10, 9000, 1),
      ...files(10_000, 9000, 2),
    ]),
  );
  const layout = new CityLayout();
  layout.update(store, store.takeTouched());
  const boxes = new Boxes(unit, material);
  finish(boxes.arrange(layout, store.rowCount));
  const boxOf = (row: number) => ({
    x: layout.x[row] ?? 0,
    z: layout.z[row] ?? 0,
    width: layout.width[row] ?? 0,
    depth: layout.depth[row] ?? 0,
    base: layout.base[row] ?? 0,
    height: layout.height[row] ?? 0,
  });
  for (let row = 1; row < store.rowCount; row++) {
    boxes.setBox(row, boxOf(row));
    boxes.setColor(row, new THREE.Color('red'), 3);
  }
  boxes.flush();
  return { store, layout, boxes, boxOf };
}

const meshes = ({ group }: Boxes) =>
  group.children.filter((child) => child instanceof THREE.InstancedMesh);
const drawn = (boxes: Boxes) =>
  meshes(boxes).flatMap((mesh) =>
    Array.from({ length: mesh.count }, (_, i) => mesh.instanceMatrix.array[i * 16] ?? 0),
  );

describe('Boxes', () => {
  it('draws each row once, in tiles of neighbors', () => {
    const { store, boxes, layout } = city();
    const rows = store.rowCount - 1;
    expect(meshes(boxes)).toHaveLength(Math.ceil(rows / TILE));
    expect(drawn(boxes).filter((width) => width > 0)).toHaveLength(rows);
    // Whoever looks at the front end of the city can skip the tiles at the back.
    const own = layout.south.ground;
    const front = new THREE.Vector3(0, 0, own.z + own.depth);
    const isAway = ({ boundingSphere }: THREE.InstancedMesh) =>
      (boundingSphere?.distanceToPoint(front) ?? 0) > 100;
    expect(meshes(boxes).filter(isAway).length).toBeGreaterThan(0);
  });

  it('keeps every box inside the sphere of its tile', () => {
    const { boxes } = city();
    const corner = new THREE.Vector3();
    for (const { boundingSphere, count, instanceMatrix } of meshes(boxes)) {
      const m = instanceMatrix.array;
      for (let i = 0; i < count * 16; i += 16) {
        corner.set(m[i + 12] ?? 0, m[i + 13] ?? 0, m[i + 14] ?? 0);
        const away = boundingSphere?.distanceToPoint(corner) ?? Infinity;
        expect(away).toBeLessThan(0.01);
      }
    }
  });

  it('hides a box, shows it again, and takes new rows', () => {
    const { store, boxes, boxOf } = city();
    const before = drawn(boxes).filter((width) => width > 0).length;
    boxes.setBox(20, null);
    boxes.flush();
    expect(drawn(boxes).filter((width) => width > 0)).toHaveLength(before - 1);
    boxes.setBox(20, boxOf(20));
    boxes.setBox(store.rowCount + 5, { ...boxOf(20), x: 9000 });
    boxes.setBox(store.rowCount + 6, null); // never had one
    boxes.flush();
    expect(drawn(boxes).filter((width) => width > 0)).toHaveLength(before + 1);
    const last = meshes(boxes).at(-1)?.boundingSphere;
    expect(last?.distanceToPoint(new THREE.Vector3(9000, 0, 0))).toBeLessThan(1);
  });
});
