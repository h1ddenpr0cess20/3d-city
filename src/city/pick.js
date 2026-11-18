/**
 * What is under a point of the page: the camera's ray through it, met with the first of the ball's world's triangles
 * it hits (the ground, the streets, the buildings, as they are solid: what is seen, not the bare ground's heights
 * under a roof or a bridge). For dev mode's tools and for the flags.
 */

/**
 * The first triangle of `worlds` (engine Worlds: pieces, each a World over a grid of whole tiles) the ray from `o`
 * along `d` (tiles; `d` a unit vector) hits, within `far` tiles: the distance along it, or null.
 */
export function rayHit(worlds, o, d, far = 1200) {
  // Where the ray is when it is well under any ground, or `far` along: no further.
  const bottom = -60;
  let end = far;
  if (d[1] < -1e-6) end = Math.min(end, (bottom - o[1]) / d[1]);
  if (end <= 0) return null;
  let best = Infinity;
  const flat = Math.hypot(d[0], d[2]);
  // A step of a third of a cell across the ground (or the whole ray, looking straight down).
  const step = flat > 1e-6 ? Math.min(end, 0.33 / flat) : end;
  for (const w of worlds.pieces ?? [worlds]) {
    if (!w.triangles) continue;
    const seen = new Set(), t = w.triangles;
    for (let s = 0; s <= end + step; s += step) {
      // A hit nearer than where this step starts has nothing nearer after it.
      if (best < s - step) break;
      const x = o[0] + d[0] * Math.min(s, end), z = o[2] + d[2] * Math.min(s, end);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const gx = Math.floor(x - w.x0) + dx, gz = Math.floor(z - w.z0) + dz;
        if (gx < 0 || gz < 0 || gx >= w.cols || gz >= w.rows) continue;
        const k = gz * w.cols + gx;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const i of w._buckets[k]) {
          const h = hitTriangle(t, i * 9, o, d);
          if (h > 0 && h < best) best = h;
        }
      }
    }
  }
  return best < Infinity ? best : null;
}

/** Möller–Trumbore: how far along the ray (o, d) it meets triangle `t[k..k+8]`, or -1. Either face. */
function hitTriangle(t, k, o, d) {
  const ax = t[k], ay = t[k + 1], az = t[k + 2];
  const e1x = t[k + 3] - ax, e1y = t[k + 4] - ay, e1z = t[k + 5] - az;
  const e2x = t[k + 6] - ax, e2y = t[k + 7] - ay, e2z = t[k + 8] - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det, sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return -1;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}
