export interface Vec3 { x: number; y: number; z: number }

export const DT = 1 / 120;
export const GRAVITY = 9.81;
/** Terminal speed of the shuttle. Real ones are near 6.8 m/s; higher plays better. */
export const TERMINAL = 9.5;
const DRAG = GRAVITY / (TERMINAL * TERMINAL);

export const COURT = { halfWidth: 2.9, halfLength: 6.7, netHeight: 1.5 };

export interface Body { p: Vec3; v: Vec3 }

export function integrate(b: Body, dt = DT): void {
  const k = DRAG * Math.hypot(b.v.x, b.v.y, b.v.z);
  b.v.x -= k * b.v.x * dt;
  b.v.y -= (GRAVITY + k * b.v.y) * dt;
  b.v.z -= k * b.v.z * dt;
  b.p.x += b.v.x * dt;
  b.p.y += b.v.y * dt;
  b.p.z += b.v.z * dt;
}

/** Flight in the vertical plane: distance travelled at landing and height at `atDist`. */
function fly(height: number, speed: number, elev: number, atDist: number) {
  const b: Body = { p: { x: 0, y: height, z: 0 }, v: { x: 0, y: speed * Math.sin(elev), z: speed * Math.cos(elev) } };
  let netY = -1;
  for (let i = 0; i < 1200 && b.p.y > 0; i++) {
    const pz = b.p.z, py = b.p.y;
    integrate(b);
    if (netY < 0 && pz < atDist && b.p.z >= atDist) netY = py + (b.p.y - py) * ((atDist - pz) / (b.p.z - pz));
  }
  return { dist: b.p.z, netY };
}

/**
 * Launch velocity that lands at `to` and clears the net. Starts at the preferred
 * elevation and lofts the shot until it clears.
 */
export function solveShot(from: Vec3, to: { x: number; z: number }, preferElev: number): Vec3 {
  const dx = to.x - from.x, dz = to.z - from.z;
  const dist = Math.hypot(dx, dz);
  const crosses = Math.sign(from.z) !== Math.sign(to.z);
  const netDist = crosses ? dist * (Math.abs(from.z) / Math.abs(dz)) : -1;
  let elev = preferElev;
  let speed = 0;
  for (; elev <= 1.5; elev += 0.05) {
    let lo = 0.5, hi = 60;
    for (let i = 0; i < 26; i++) {
      speed = (lo + hi) / 2;
      if (fly(from.y, speed, elev, netDist).dist > dist) hi = speed;
      else lo = speed;
    }
    const r = fly(from.y, speed, elev, netDist);
    const reaches = Math.abs(r.dist - dist) < 0.3;
    if (reaches && (!crosses || r.netY > COURT.netHeight + 0.12)) break;
  }
  elev = Math.min(elev, 1.5);
  const h = speed * Math.cos(elev);
  return { x: (dx / dist) * h, y: speed * Math.sin(elev), z: (dz / dist) * h };
}
