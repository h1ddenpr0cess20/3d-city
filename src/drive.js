/**
 * Drive mode: the player is kept on the roads. Every drivable street is a corridor (its centreline and half its width on
 * each side, as ground.js lays it); after each step of the physics a ball that has left every corridor is put back on
 * the edge of the nearest one and loses the part of its speed that was carrying it out, so it slides along the kerb as
 * along a wall. Where corridors meet (a junction, a ramp, a street under a bridge) the ball may be in any of them.
 *
 * The roads of the tiles come and go as the tiles are built and let go, each under a key (`add(key, roads)`,
 * `remove(key)`). All distances are in metres, on the map (x east, z south), as the data is.
 *
 *     const drive = createDrive();
 *     drive.add('core', [{ line: [[x, z], ...], width: 8 }]);
 *     const fix = drive.keep(x, z, radius);   // null if it is on a road (or there is no road near); else { x, z, nx, nz }
 *
 * `nx, nz` is the way out (from the road, toward where the ball was): take that much of its velocity away.
 */

const CELL = 64;

export function createDrive({ slack = 0.25 } = {}) {
  /** cell key -> segments; source key -> the cells it is in. */
  const cells = new Map();
  const sources = new Map();
  let reach = 0;
  const key = (i, j) => i * 100003 + j;

  function remove(source) {
    const held = sources.get(source);
    if (!held) return;
    for (const k of held) {
      const list = cells.get(k)?.filter((s) => s.source !== source);
      if (list?.length) cells.set(k, list); else cells.delete(k);
    }
    sources.delete(source);
  }

  /** `roads`: [{ line: [[x, z], ...], width }] (metres). A road's segments are indexed under `source`. */
  function add(source, roads) {
    remove(source);
    const held = new Set();
    for (const road of roads) {
      const hw = Math.max(1, (road.width ?? 6) / 2 - slack);
      reach = Math.max(reach, hw);
      const line = road.line;
      for (let n = 1; n < line.length; n++) {
        const ax = line[n - 1][0], az = line[n - 1][1], bx = line[n][0], bz = line[n][1];
        const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
        if (!(len2 > 1e-6)) continue;
        const seg = { ax, az, dx, dz, len2, hw, source };
        const i0 = Math.floor((Math.min(ax, bx) - hw) / CELL), i1 = Math.floor((Math.max(ax, bx) + hw) / CELL);
        const j0 = Math.floor((Math.min(az, bz) - hw) / CELL), j1 = Math.floor((Math.max(az, bz) + hw) / CELL);
        for (let i = i0; i <= i1; i++) {
          for (let j = j0; j <= j1; j++) {
            const k = key(i, j);
            let list = cells.get(k);
            if (!list) cells.set(k, list = []);
            list.push(seg);
            held.add(k);
          }
        }
      }
    }
    sources.set(source, held);
  }

  /** The closest point of `seg` to (x, z), and how much road is left there: the corridor's half width less the distance. */
  const probe = (seg, x, z, margin) => {
    const t = Math.max(0, Math.min(1, ((x - seg.ax) * seg.dx + (z - seg.az) * seg.dz) / seg.len2));
    const px = seg.ax + seg.dx * t, pz = seg.az + seg.dz * t;
    const d = Math.hypot(x - px, z - pz);
    return { px, pz, d, room: seg.hw - margin - d, hw: seg.hw };
  };

  /**
   * Where (x, z) must be moved to stay on a road: null if it is on one, or there is none near; else `{ x, z, nx, nz }`.
   * `margin` is what the ball reaches past its middle (its radius, less what may hang over the kerb).
   */
  function keep(x, z, margin = 0) {
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return null;
    let best = null, bestRoom = -Infinity;
    for (const seg of list) {
      const p = probe(seg, x, z, margin);
      if (p.room >= 0) return null;
      if (p.room > bestRoom) { bestRoom = p.room; best = p; best.seg = seg; }
    }
    // Only roads that were within a little of the ball count: a ball far from any (in a field, in the air) is left alone.
    if (!best || bestRoom < -40) return null;
    const out = best.d > 1e-6 ? [(x - best.px) / best.d, (z - best.pz) / best.d] : [0, 0];
    const at = Math.max(0, best.hw - margin);
    return { x: best.px + out[0] * at, z: best.pz + out[1] * at, nx: out[0], nz: out[1] };
  }

  /** Whether (x, z) is within some corridor, `margin` metres further in (0: anywhere on a road's width). */
  function inside(x, z, margin = 0) {
    for (const seg of cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) if (probe(seg, x, z, margin).room >= 0) return true;
    return false;
  }

  /** The nearest point on any road to (x, z) within `within` metres, or null: to put a player down on a road. */
  function nearest(x, z, within = 300) {
    const r = Math.ceil(within / CELL);
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let best = null, bd = within;
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        for (const seg of cells.get(key(i, j)) ?? []) {
          const p = probe(seg, x, z, 0);
          if (p.d < bd) { bd = p.d; best = { x: p.px, z: p.pz, d: p.d }; }
        }
      }
    }
    return best;
  }

  return { add, remove, keep, inside, nearest, get sources() { return sources.size; } };
}
