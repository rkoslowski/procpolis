import { STAGES } from '../../layout/buildings';
import { frame, paint, Surface, type Builder, type Opening } from './builder';
import { ledge, P, type Model } from './parts';

// Links, sockets, pipes and devices: no content of their own, they lead somewhere else. So they are a kiosk
// on the sidewalk, with a signpost next to it.

const yellow = paint(Surface.Paint, '#d9b13b');

function kiosk(b: Builder): void {
  b.box([-6, 6], [0, 0.08], [-11, 0], P.path);
  const x = [-4.6, 1.6] as const;
  const z = [-8.2, -3.6] as const;
  const counter: Opening = {
    u0: 0.6,
    u1: 4.2,
    v0: 1,
    v1: 2.3,
    fill: 'shop',
    frame: P.white,
    depth: 0.25,
    columns: 3,
  };
  const door: Opening = { u0: 4.8, u1: 5.7, v0: 0.05, v1: 2.2, fill: 'door', frame: P.shutter };
  b.wall(frame(x[0], 0.08, z[1]), [0, 6.2], [0, 2.8], [counter, door], P.green);
  b.face(frame(x[1], 0.08, z[1], Math.PI / 2), 0, 4.6, 0, 2.8, 0, P.green);
  b.face(frame(x[1], 0.08, z[0], Math.PI), 0, 6.2, 0, 2.8, 0, P.green);
  b.face(frame(x[0], 0.08, z[0], -Math.PI / 2), 0, 4.6, 0, 2.8, 0, P.green);
  // The counter, an awning over it, a wide roof.
  b.block(frame(x[0], 0.08, z[1]), [0.5, 4.3], [0.85, 0.98], [0, 0.5], P.white);
  b.block(frame(x[0], 0.08, z[1]), [0.4, 4.4], [2.35, 2.5], [0, 1.3], yellow);
  ledge(b, { x, z }, 2.88, 0.3, 0.55, P.white, P.copper);
  b.box([x[0] + 1.4, x[1] - 1.4], [3.18, 3.9], [z[0] + 1.3, z[1] - 1.3], P.green, P.copper);
  // The signpost: three arms that point to different places.
  b.box([3.75, 4.25], [0, 0.3], [-4.25, -3.75], P.socle);
  b.box([3.88, 4.12], [0.3, 5], [-4.12, -3.88], P.steel);
  for (const [i, angle] of [0.3, -0.9, 2].entries()) {
    const f = frame(4, 4.2 - i * 0.62, -4, angle);
    b.block(f, i === 1 ? [-1.9, 0.2] : [-0.2, 1.9], [0, 0.46], [0.02, 0.5], yellow);
  }
}

/** Always the same: such a file has no size worth showing. */
export const KIOSKS: readonly Model[] = Array.from({ length: STAGES }, () => ({
  width: 12,
  depth: 11,
  height: 5,
  build: kiosk,
}));
