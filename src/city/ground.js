import { linear, scale } from './builder.js';
import { subdivide, triangulate, unit } from './geometry.js';

/**
 * The flat things laid over the ground (grass, streets, pavements, car parks,
 * crossings) as draped triangles: each point sits on the terrain, lifted by
 * the layer's `lift`, so one thing lies over another without flickering.
 * Textures are laid in world space (`tile` metres to a repeat) so two pieces
 * of the same street line up wherever they meet.
 */

const uvAt = (p, tile) => [p[0] / tile, p[2] / tile];

/** A polygon (outer ring, holes) draped over the terrain. */
export function drape(builder, terrain, material, rings, { lift = 0.02, tile = 6, color = [1, 1, 1], most = 10, collide = false } = {}) {
  const mesh = subdivide(triangulate(rings), most);
  const at = (i) => [mesh.points[i * 2], terrain.heightAt(mesh.points[i * 2], mesh.points[i * 2 + 1]) + lift, mesh.points[i * 2 + 1]];
  for (let k = 0; k < mesh.index.length; k += 3) {
    const a = at(mesh.index[k]), b = at(mesh.index[k + 1]), c = at(mesh.index[k + 2]);
    builder.tri(material, a, b, c, uvAt(a, tile), uvAt(b, tile), uvAt(c, tile), color, [0, 1, 0]);
    if (collide) builder.collide(a, b, c);
  }
}

/** The points of a line with none further apart than `most`. */
export function sampleLine(line, most = 5) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / most));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

/** For each point of a line, the unit sideways direction (mitred where it bends), as [nx, nz]. */
export function sideways(pts) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    return [-dz, dx];
  });
}

/**
 * A strip of `width` metres along a line, draped on the terrain (or, with
 * `deck`, held between two heights like a bridge). Returns the edges of the
 * strip as [[x, y, z]] left and right, for whatever goes along them.
 */
export function ribbon(builder, terrain, material, line, width, { lift = 0.08, tile = 6, color = [1, 1, 1], deck = null, collide = false, most = 5 } = {}) {
  const pts = sampleLine(line, most);
  if (pts.length < 2) return null;
  const side = sideways(pts);
  const total = pts.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0) || 1;
  let run = 0;
  const left = [], right = [];
  pts.forEach((p, i) => {
    if (i) run += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const [nx, nz] = side[i], h = width / 2;
    const lx = p[0] + nx * h, lz = p[1] + nz * h, rx = p[0] - nx * h, rz = p[1] - nz * h;
    if (deck) {
      const y = Math.max(deck.a + (deck.b - deck.a) * (run / total), terrain.heightAt(p[0], p[1]) + 0.2) + lift;
      left.push([lx, y, lz]); right.push([rx, y, rz]);
    } else {
      left.push([lx, terrain.heightAt(lx, lz) + lift, lz]); right.push([rx, terrain.heightAt(rx, rz) + lift, rz]);
    }
  });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = left[i], b = left[i + 1], c = right[i + 1], d = right[i];
    builder.quad(material, a, b, c, d, uvAt(a, tile), uvAt(b, tile), uvAt(c, tile), uvAt(d, tile), color, [0, 1, 0]);
    if (collide) { builder.collide(a, d, c); builder.collide(a, c, b); }
  }
  return { left, right };
}

/** A vertical wall along a run of points [[x, y, z]], from each point down (or up, for a negative `drop`) by `drop` metres, facing away from the strip it borders. */
export function skirt(builder, material, edge, drop, { tile = 3, color = [1, 1, 1], flip = false, collide = false, draw = true } = {}) {
  let run = 0;
  for (let i = 0; i < edge.length - 1; i++) {
    let a = edge[i], b = edge[i + 1];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (flip) [a, b] = [b, a];
    const dx = b[0] - a[0], dz = b[2] - a[2], k = Math.hypot(dx, dz) || 1;
    const n = [-dz / k, 0, dx / k];
    const a2 = [a[0], a[1] - drop, a[2]], b2 = [b[0], b[1] - drop, b[2]];
    const u0 = run / tile, u1 = (run + l) / tile, v = Math.abs(drop) / tile;
    // Either way round it is wound to face `n`, the left of a to b seen from above.
    if (draw) {
      if (drop > 0) builder.quad(material, b, a, a2, b2, [u1, v], [u0, v], [u0, 0], [u1, 0], color, n);
      else builder.quad(material, a, b, b2, a2, [u0, 0], [u1, 0], [u1, v], [u0, v], color, n);
    }
    if (collide) {
      if (drop > 0) { builder.collide(b, a, a2); builder.collide(b, a2, b2); } else { builder.collide(a, b, b2); builder.collide(a, b2, a2); }
    }
    run += l;
  }
}

const lineLength = (line) => line.reduce((t, p, i) => t + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);

/** The widths of a road, in metres, by its class. */
const WIDTH = { motorway: 11, trunk: 10, primary: 10, secondary: 9, tertiary: 8, residential: 7, living_street: 5.5, unclassified: 7, service: 4.5, pedestrian: 5, track: 3, unknown: 6, bridleway: 2, cycleway: 2, path: 1.6, steps: 1.8, footway: 1.7 };

const valueOf = (rules) => (Array.isArray(rules) && rules.length ? rules[0].value : null);
const flagged = (road, flag) => Array.isArray(road.flags) && road.flags.some((f) => f.values?.includes(flag) && (!f.between || f.between[1] - f.between[0] > 0.5));

export const widthOf = (road) => valueOf(road.width) ?? WIDTH[road.class] ?? 5;

/** Lays every road: streets, pavements, paths, crossings, rails, with bridges held up over what they cross. */
export function lay(builder, terrain, roads) {
  const asphalt = 'road:asphalt', pavement = 'road:sidewalk', stone = 'road:concrete';
  const order = (r) => (r.subtype === 'rail' ? 0 : r.class === 'footway' || r.class === 'path' || r.class === 'steps' || r.class === 'cycleway' ? 2 : 1);
  const bridges = [];
  for (const road of [...roads].sort((a, b) => order(a) - order(b))) {
    const line = road.line;
    if (line.length < 2) continue;
    if (road.subtype === 'rail') {
      ribbon(builder, terrain, 'ground:ballast', line, 4, { lift: 0.04, tile: 2, color: [1, 1, 1] });
      continue;
    }
    if (road.subtype === 'water') continue;
    const walk = order(road) === 2;
    const isBridge = flagged(road, 'is_bridge');
    const tunnel = flagged(road, 'is_tunnel');
    if (tunnel) continue;
    const width = widthOf(road);
    if (walk && road.subclass === 'crosswalk') {
      // Zebra bars, along the road, one every metre of the way across.
      const pts = sampleLine(line, 1);
      const side = sideways(pts);
      for (let i = 0; i < pts.length; i += 1) {
        const [nx, nz] = side[i], [px, pz] = pts[i];
        const wide = 1.6;
        const a = [px + nx * wide, 0, pz + nz * wide], b = [px - nx * wide, 0, pz - nz * wide];
        const tx = nz * 0.22, tz = -nx * 0.22;
        const corners = [[a[0] - tx, a[2] - tz], [a[0] + tx, a[2] + tz], [b[0] + tx, b[2] + tz], [b[0] - tx, b[2] - tz]].map(([x, z]) => [x, terrain.heightAt(x, z) + 0.1, z]);
        builder.quad(stone, corners[0], corners[1], corners[2], corners[3], uvAt(corners[0], 3), uvAt(corners[1], 3), uvAt(corners[2], 3), uvAt(corners[3], 3), [1.5, 1.5, 1.45], [0, 1, 0]);
      }
      continue;
    }
    let deck = null;
    if (isBridge) {
      const [ax, az] = line[0], [bx, bz] = line.at(-1);
      deck = { a: Math.max(terrain.rawAt(ax, az), terrain.heightAt(ax, az)) + 0.3, b: Math.max(terrain.rawAt(bx, bz), terrain.heightAt(bx, bz)) + 0.3 };
    }
    if (walk) {
      const edges = ribbon(builder, terrain, pavement, line, width, { lift: deck ? 0.1 : 0.16, tile: 3, color: [1.0, 0.98, 0.94], deck, collide: Boolean(deck) });
      if (deck && edges) bridges.push({ ...edges, width, walk: true, length: lineLength(line) });
      continue;
    }
    const tone = road.class === 'service' || road.class === 'unknown' ? [0.85, 0.85, 0.88] : road.class === 'motorway' || road.class === 'trunk' ? [0.78, 0.78, 0.8] : [1, 1, 1];
    const edges = ribbon(builder, terrain, asphalt, line, width, { lift: deck ? 0 : 0.08, tile: 2, color: tone, deck, collide: Boolean(deck) });
    if (deck && edges) bridges.push({ ...edges, width, length: lineLength(line) });
    // The centre line, on the streets that carry both ways.
    if (['primary', 'secondary', 'tertiary'].includes(road.class) && !deck && !road.name?.includes('One Way')) {
      ribbon(builder, terrain, stone, line, 0.16, { lift: 0.1, tile: 3, color: [1.6, 1.25, 0.15] });
    }
  }
  return bridges;
}

/** A square steel member from a to b, `t` metres across: four faces. */
function member(builder, material, a, b, t, color) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d) || 1;
  const u = d.map((c) => c / l);
  // Any direction not along the member, to build the square round it.
  const ref = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  let s = cross(u, ref); const sl = Math.hypot(...s) || 1; s = s.map((c) => (c * t) / (2 * sl));
  let w = cross(u, s); const wl = Math.hypot(...w) || 1; w = w.map((c) => (c * t) / (2 * wl));
  const corner = (p, ks, kw) => [p[0] + s[0] * ks + w[0] * kw, p[1] + s[1] * ks + w[1] * kw, p[2] + s[2] * ks + w[2] * kw];
  const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < 4; i++) {
    const [k0s, k0w] = ring[i], [k1s, k1w] = ring[(i + 1) % 4];
    builder.quad(material, corner(a, k0s, k0w), corner(a, k1s, k1w), corner(b, k1s, k1w), corner(b, k0s, k0w), [0, 0], [1, 0], [1, 1], [0, 1], color);
  }
}

/**
 * The Blue Bridge: a through truss of blue steel along each side of a footbridge, with its top chord, verticals,
 * diagonals and cross-bracing, as in the photographs; and stone piers standing in the river.
 */
function truss(builder, terrain, { left, right }, { rise = 5.4, bay = 2 } = {}) {
  const blue = [0.045, 0.19, 0.5];
  const stone = [0.7, 0.68, 0.64];
  const up = (p, h) => [p[0], p[1] + h, p[2]];
  const sides = [left, right];
  const n = left.length;
  for (const edge of sides) {
    for (let i = 0; i + bay < n; i += bay) {
      const a = edge[i], b = edge[Math.min(n - 1, i + bay)];
      // The panel's height tapers to nothing at the ends: a rise of a few metres at the middle, none at the abutments.
      const ra = rise * Math.sin(Math.PI * i / (n - 1)) ** 0.5, rb = rise * Math.sin(Math.PI * Math.min(n - 1, i + bay) / (n - 1)) ** 0.5;
      member(builder, 'prop:steel', up(a, ra), up(b, rb), 0.34, blue); // top chord
      member(builder, 'prop:steel', up(a, 0.95), up(b, 0.95), 0.2, blue); // handrail
      member(builder, 'prop:steel', up(a, 0), up(a, ra), 0.22, blue); // vertical
      member(builder, 'prop:steel', up(a, 0.2), up(b, rb), 0.2, blue); // diagonal
    }
  }
  // Cross-bracing between the two sides at every other panel, across the top.
  for (let i = bay; i + bay < n; i += bay * 2) {
    const r = rise * Math.sin(Math.PI * i / (n - 1)) ** 0.5;
    member(builder, 'prop:steel', up(left[i], r), up(right[i], r), 0.16, blue);
  }
  // Piers: a stone pier every third of the span where the water is deep.
  for (const f of [0.33, 0.66]) {
    const i = Math.round((n - 1) * f);
    const c = [(left[i][0] + right[i][0]) / 2, (left[i][1] + right[i][1]) / 2, (left[i][2] + right[i][2]) / 2];
    const bed = terrain.heightAt(c[0], c[2]) - 1;
    if (c[1] - bed < 2.5) continue;
    const half = Math.hypot(left[i][0] - right[i][0], left[i][2] - right[i][2]) / 2 + 0.6;
    const ux = (left[i][0] - right[i][0]) / (2 * half - 1.2 || 1), uz = (left[i][2] - right[i][2]) / (2 * half - 1.2 || 1);
    const a = [c[0] - ux * half, bed, c[2] - uz * half], b = [c[0] + ux * half, bed, c[2] + uz * half];
    member(builder, 'road:concrete', up(a, 0), up(a, c[1] - bed - 0.3), 1.5, stone);
    member(builder, 'road:concrete', up(b, 0), up(b, c[1] - bed - 0.3), 1.5, stone);
    member(builder, 'road:concrete', up([c[0], bed, c[2]], 0), up([c[0], bed, c[2]], c[1] - bed - 0.3), 1.8, stone);
  }
}

/** Under a bridge's deck and along its sides: a deep girder face, and a parapet the ball can't roll off. */
export function dress(builder, bridges, terrain = null) {
  for (const bridge of bridges) {
    const { left, right, walk } = bridge;
    if (walk) {
      // A footbridge has no wall drawn; the ball still must not roll off it: an unseen rail.
      for (const [edge, flip] of [[left, false], [right, true]]) skirt(builder, 'road:concrete', edge, -1.1, { flip, collide: true, draw: false });
      // A long one across the river is the Blue Bridge: a steel truss.
      const mid = left[Math.floor(left.length / 2)];
      if (terrain && bridge.length > 120 && bridge.length < 330 && terrain.waterLevel !== null && terrain.heightAt(mid[0], mid[2]) < terrain.waterLevel + 0.6) truss(builder, terrain, bridge);
      continue;
    }
    skirt(builder, 'surface:concrete', left, 1.4, { tile: 3, color: [0.8, 0.78, 0.74] });
    skirt(builder, 'surface:concrete', right, 1.4, { tile: 3, color: [0.8, 0.78, 0.74], flip: true });
    for (const [edge, flip] of [[left, false], [right, true]]) {
      skirt(builder, 'surface:concrete', edge, -1.0, { tile: 3, color: [0.85, 0.83, 0.8], flip, collide: true });
      skirt(builder, 'surface:concrete', edge, -1.0, { tile: 3, color: [0.85, 0.83, 0.8], flip: !flip, collide: true });
    }
  }
}
