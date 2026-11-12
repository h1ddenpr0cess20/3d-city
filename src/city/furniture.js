import { Mesher } from 'madness-engine/mesher';
import { inside } from './geometry.js';
import { sampleLine, sideways, widthOf } from './ground.js';

/**
 * What stands in the streets. The ornamental lamp: a black cast-iron post on a flared base, a curved arm and a
 * globe, as the photographs of downtown show them (metres, y up; the arm points along +x).
 */
function lampTemplate() {
  const m = new Mesher();
  const iron = '#1d1d20';
  m.cylinder('iron', 0, 0, 0, 0.17, 0.2, 0.28, 6, iron, { smooth: true });
  m.cylinder('iron', 0, 0.28, 0, 0.085, 0.14, 0.45, 6, iron, { smooth: true });
  m.cylinder('iron', 0, 0.7, 0, 0.055, 0.08, 3.6, 6, iron, { smooth: true });
  m.cylinder('iron', 0, 4.25, 0, 0.09, 0.06, 0.12, 6, iron, { smooth: true });
  // The arm sweeps out and up over the kerb, ending in a ring that carries the globe.
  m.beam('iron', [0, 4.15, 0], [0.55, 4.5, 0], 0.035, iron);
  m.beam('iron', [0.55, 4.5, 0], [1.05, 4.38, 0], 0.03, iron);
  m.cylinder('iron', 1.05, 4.32, 0, 0.13, 0.13, 0.06, 6, iron, { smooth: true });
  m.sphere('glow', 1.05, 4.6, 0, 0.23, 0.26, 0.23, '#fff4d8', { detail: 0 });
  m.cone('iron', 1.05, 4.8, 0, 0.18, 4.98, 6, iron);
  return m.finish();
}

/** A spatial index of the buildings, to ask whether a point is inside one. */
function indexOf(buildings, cell = 32) {
  const grid = new Map();
  buildings.forEach((b, i) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of b.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) {
      const k = `${gx},${gz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  });
  return (x, z, margin = 0) => {
    for (const dz of [0, margin, -margin]) for (const dx of [0, margin, -margin]) {
      for (const i of grid.get(`${Math.floor((x + dx) / cell)},${Math.floor((z + dz) / cell)}`) ?? []) if (inside(buildings[i].rings, x + dx, z + dz)) return true;
    }
    return false;
  };
}

const STREETS = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified']);
const bridged = (r) => Array.isArray(r.flags) && r.flags.some((f) => f.values?.some((v) => v === 'is_bridge' || v === 'is_tunnel'));

/** Lamps along the streets, every `every` metres, alternating sides, off the roadway and out of the buildings. */
export function lamps(builder, terrain, roads, buildings, { every = 44 } = {}) {
  const template = lampTemplate();
  const within = indexOf(buildings);
  let n = 0, side = 1;
  for (const road of roads) {
    if (road.subtype !== 'road' || !STREETS.has(road.class) || bridged(road)) continue;
    const pts = sampleLine(road.line, 2);
    const normals = sideways(pts);
    const set = widthOf(road) / 2 + 2.1;
    let run = 0, next = every * 0.5;
    for (let i = 1; i < pts.length; i++) {
      run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (run < next) continue;
      next += every;
      side = -side;
      const [nx, nz] = normals[i];
      const x = pts[i][0] + nx * set * side, z = pts[i][1] + nz * side * set;
      if (Math.abs(x) > 1450 || Math.abs(z) > 1090 || within(x, z, 1.5)) continue;
      // The arm reaches back over the road.
      const yaw = Math.atan2(nz * side, -nx * side);
      const y = terrain.heightAt(x, z) + 0.16;
      for (const [name, part] of Object.entries(template)) builder.stamp(`prop:${name}`, part, x, y, z, yaw, 1, 1, null);
      builder.trunks.push([x, z, 0.1, y, y + 3]);
      n++;
    }
  }
  return n;
}
