/**
 * The streets as dev mode's Road tool lays them (edits.js): each with its sidewalks tight against its curbs, 2.2 m
 * wide and 1.25 m out from its edge to their middle, instead of the map's own sidewalks, which OpenStreetMap draws
 * meters off the curb with grass between; and, downtown, the ground from those sidewalks to the buildings paved, and
 * the parking lots the map has only the aisles of paved round them.
 *
 *   walkStreets(roads, { both })   the roads with each street's sidewalks laid, and the map's they replace taken out
 *   frontage(roads, data)          downtown: the pavement between a sidewalk and the building it fronts (quads)
 *   siteLots(roads, buildings, lots) the parking lots the map does not draw: round its aisles, its stores, their drives
 */
import { WALKS, tunnelled } from './bridges.js';
import { inside, sampleLine } from './geometry.js';
import { widthOf } from './ground.js';
import { offsetLine } from './edits.js';

/** The streets that are given sidewalks: not a highway or its ramps, an alley, a drive or a parking aisle. */
const STREETS = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
/** As the Road tool lays them: their middle this far out from the street's edge, and this wide. */
export const WALK_OUT = 1.25, WALK_WIDTH = 2.2;
/** How far from a street's edge a sidewalk of the map is taken to be that street's (a lawn between, a tree lawn). */
const REACH = 12;

const isStreet = (r) => r.subtype === 'road' && STREETS.has(r.class) && r.subclass !== 'link' && r.line?.length > 1 && !r.edited && !tunnelled(r);
const isMapWalk = (r) => r.subtype === 'road' && r.class === 'footway' && r.subclass === 'sidewalk' && r.line?.length > 1 && !r.edited && !r.walkOf;
const isDriven = (r) => r.subtype === 'road' && r.line?.length > 1 && !WALKS.has(r.class) && r.subclass !== 'crosswalk' && r.class !== 'fill' && !tunnelled(r);

/** The segments of some lines, in a grid of `cell` meters, to find those near a point. */
function segments(lines, cell = 24) {
  const grid = new Map(), all = [];
  lines.forEach(({ line, ...rest }) => {
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1], [bx, bz] = line[k], len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-6) continue;
      const s = { ax, az, bx, bz, len, dx: (bx - ax) / len, dz: (bz - az) / len, k, ...rest };
      all.push(s);
      for (let j = Math.floor(Math.min(az, bz) / cell); j <= Math.floor(Math.max(az, bz) / cell); j++)
        for (let i = Math.floor(Math.min(ax, bx) / cell); i <= Math.floor(Math.max(ax, bx) / cell); i++) {
          const key = i * 65536 + j;
          (grid.get(key) ?? grid.set(key, []).get(key)).push(s);
        }
    }
  });
  return {
    all,
    /** Each segment with a cell within `r` of (x, z), once. */
    near(x, z, r) {
      const out = new Set();
      for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++)
        for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (const s of grid.get(i * 65536 + j) ?? []) out.add(s);
      return out;
    },
  };
}

/** Where (x, z) is against a segment: `d` its distance across (left, as the segment runs, is +), `t` along it in meters. */
const against = (s, x, z) => ({ d: s.dx * (z - s.az) - s.dz * (x - s.ax), t: (x - s.ax) * s.dx + (z - s.az) * s.dz });

/** The direction of a sampled line at its `i`th point. */
function direction(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/**
 * The roads with every street's sidewalks laid as the Road tool lays them. A street has one on each side the map has
 * a sidewalk along (over a third of its length, within 12 m of its edge, running its way), or on both sides where
 * `both(x, z)` (downtown: every street); not on a side where another road runs alongside it, a carriageway of a
 * divided road. The map's sidewalks along a side so laid are taken out (those stretches of them); the rest of them,
 * a walk across a lot or along a building away from the street, are kept.
 */
export function walkStreets(roads, { both = () => false } = {}) {
  const streets = roads.filter(isStreet);
  if (!streets.length) return roads;
  const half = streets.map((r) => widthOf(r) / 2);
  const grid = segments(streets.map((r, i) => ({ line: r.line, i })));
  const lengthOf = (line) => { let l = 0; for (let k = 1; k < line.length; k++) l += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]); return l; };
  const lengths = streets.map((r) => lengthOf(r.line));

  // The map's sidewalks: each point of each (every 3 m), whose street's side it is along, if any.
  const STEP = 3, walks = roads.filter(isMapWalk), along = new Map(), cover = new Float64Array(streets.length * 2);
  for (const w of walks) {
    const pts = sampleLine(w.line, STEP), sides = new Int32Array(pts.length).fill(-1);
    pts.forEach(([x, z], i) => {
      const [dx, dz] = direction(pts, i);
      let best = null;
      for (const s of grid.near(x, z, REACH + 12)) {
        if (Math.abs(dx * s.dx + dz * s.dz) < 0.8) continue;
        const { d, t } = against(s, x, z), h = half[s.i], off = Math.abs(d) - h;
        if (t < -2 || t > s.len + 2 || off < -1 || off > REACH) continue;
        if (!best || off < best.off) best = { off, side: s.i * 2 + (d > 0 ? 1 : 0) };
      }
      if (best) { sides[i] = best.side; cover[best.side] += STEP; }
    });
    along.set(w, { pts, sides });
  }

  // Each side of each street: whether it has a sidewalk.
  const other = segments(roads.filter((r) => isDriven(r) && !r.ctx).map((r) => ({ line: r.line, h: widthOf(r) / 2, r })));
  const has = new Uint8Array(streets.length * 2);
  streets.forEach((r, i) => {
    const pts = sampleLine(r.line, 5), mid = pts[Math.floor(pts.length / 2)], forced = both(mid[0], mid[1]);
    for (const side of [0, 1]) {
      if (!forced && cover[i * 2 + side] < Math.max(0.33 * lengths[i], Math.min(lengths[i], 8))) continue;
      // (Another road alongside on this side, closer than a sidewalk and a verge leave room for: a divided road's other carriageway.)
      let blocked = 0;
      pts.forEach(([x, z], k) => {
        const [dx, dz] = direction(pts, k);
        for (const s of other.near(x, z, half[i] + 20)) {
          if (s.r === r || Math.abs(dx * s.dx + dz * s.dz) < 0.9) continue;
          const at = against(s, x, z);
          if (at.t < 0 || at.t > s.len || Math.abs(at.d) - half[i] - s.h >= 5) continue;
          // (Which side of this street it is on: where on it this point is nearest.)
          const cx = s.ax + s.dx * at.t, cz = s.az + s.dz * at.t;
          if ((dx * (cz - z) - dz * (cx - x) > 0) === (side === 1)) { blocked++; break; }
        }
      });
      if (blocked < pts.length / 2) has[i * 2 + side] = 1;
    }
  });

  // The sidewalks laid: each street's line moved out to its sides. Where a street runs on into one other (the map
  // cuts a street at a bend, or where it changes its name), the line is taken on a point into that one, so the two
  // sidewalks are mitred together and meet, not leaving a wedge of grass at the outside of the bend.
  const ends = new Map(), keyOf = (p) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  streets.forEach((r) => { for (const p of [r.line[0], r.line.at(-1)]) { const k = keyOf(p); (ends.get(k) ?? ends.set(k, []).get(k)).push(r); } });
  const onward = (r, end) => {
    const p = end ? r.line.at(-1) : r.line[0], q = end ? r.line.at(-2) : r.line[1], at = ends.get(keyOf(p)) ?? [];
    if (at.length !== 2) return null;
    const o = at.find((x) => x !== r);
    if (!o) return null;
    const next = keyOf(o.line[0]) === keyOf(p) ? o.line[1] : o.line.at(-2);
    // (Only running on: a turn sharper than 60° is a corner, where the two sidewalks cross and are joined as they are.)
    const ux = p[0] - q[0], uz = p[1] - q[1], vx = next[0] - p[0], vz = next[1] - p[1];
    return (ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1) > 0.5 ? next : null;
  };
  const laid = [];
  streets.forEach((r, i) => {
    if (!has[i * 2] && !has[i * 2 + 1]) return;
    const before = onward(r, 0), after = onward(r, 1);
    const line = [...(before ? [before] : []), ...r.line, ...(after ? [after] : [])];
    for (const side of [1, 0]) {
      if (!has[i * 2 + side]) continue;
      let off = offsetLine(line, (side ? 1 : -1) * (half[i] + WALK_OUT));
      off = off.slice(before ? 1 : 0, after ? off.length - 1 : off.length);
      laid.push({
        line: off, subtype: 'road', class: 'footway', subclass: 'sidewalk', surface: null,
        // (On a bridge where its street is, held up beside it.)
        flags: r.flags ?? null, level: r.level ?? null, width: [{ value: WALK_WIDTH, between: null }], name: null,
        walkOf: { road: r, side: side ? 1 : -1 }, ...(r.ctx ? { ctx: r.ctx } : {}),
      });
    }
  });

  // The map's sidewalks, but the stretches along a side now laid: what is left of each, in pieces 4 m or longer.
  const out = [];
  for (const r of roads) {
    const a = along.get(r);
    if (!a) { out.push(r); continue; }
    const { pts, sides } = a;
    if (!sides.some((s) => s >= 0 && has[s])) { out.push(r); continue; }
    let run = [];
    const flush = () => {
      let l = 0;
      for (let k = 1; k < run.length; k++) l += Math.hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
      if (run.length > 1 && l >= 4) out.push({ ...r, line: run, flags: null, level: null });
      run = [];
    };
    pts.forEach((p, k) => { if (sides[k] >= 0 && has[sides[k]]) flush(); else run.push(p); });
    flush();
  }
  return [...out, ...laid];
}

/** What a building is that stands back from its street behind a lawn, not on the sidewalk: a house and its outbuildings. */
export const YARDED = new Set(['house', 'garage', 'shed', 'townhouse', 'detached', 'residential', 'cabin', 'bungalow']);

/** Whether a building stands back from its street behind a lawn. */
export const yarded = (b) => YARDED.has(b.use) || YARDED.has(b.class);

/**
 * Downtown, the pavement between each sidewalk laid by walkStreets and what it fronts: a building (not a house), a
 * parking lot or a park, within 12 m of it. As quads ([[x, z] ×4]) from under the sidewalk's outer half out under the
 * wall, the lot or the park's edge, a meter and a half along it at a time. Nothing where a house stands (its front
 * lawn), nor where nothing stands near (a lawn the map has no shape for), nor over another street.
 */
export function frontage(roads, { buildings = [], lots = [], parks = [] } = {}) {
  const D = 12, STEP = 1.5;
  const edges = [];
  for (const b of buildings) {
    if (yarded(b)) continue;
    for (const ring of b.rings ?? []) edges.push({ line: [...ring, ring[0]], stop: 0.3 });
  }
  // (A lot or a park's edge: the pavement stops just over it, as one paving meets another.)
  for (const rings of [...lots, ...parks]) for (const ring of rings) edges.push({ line: [...ring, ring[0]], stop: 0.2 });
  const grid = segments(edges, 32);
  const streets = segments(roads.filter((r) => isDriven(r) && !r.ctx).map((r) => ({ line: r.line, h: widthOf(r) / 2, r })), 32);
  const onStreet = (x, z, self) => {
    for (const s of streets.near(x, z, 15)) {
      if (s.r === self) continue;
      const { d, t } = against(s, x, z);
      if (t >= -0.5 && t <= s.len + 0.5 && Math.abs(d) < s.h + 0.3) return true;
    }
    return false;
  };
  /** How far out from (x, z) along (nx, nz) the first edge is, within D, and how far under it to go; or null. */
  const ray = (x, z, nx, nz) => {
    let best = null;
    for (const s of grid.near(x + nx * D / 2, z + nz * D / 2, D / 2 + 1)) {
      // (Where the ray, x + nx·u, meets the segment, a + (b - a)·v.)
      const ex = s.bx - s.ax, ez = s.bz - s.az, den = nx * ez - nz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const wx = s.ax - x, wz = s.az - z, u = (wx * ez - wz * ex) / den, v = (wx * nz - wz * nx) / den;
      if (u < 0 || u > D || v < 0 || v > 1) continue;
      if (!best || u < best.u) best = { u, stop: s.stop };
    }
    return best;
  };
  const quads = [];
  for (const w of roads) {
    if (!w.walkOf || w.ctx) continue;
    const pts = sampleLine(w.line, STEP), side = w.walkOf.side, inner = WALK_WIDTH / 2 - 0.4;
    let last = null;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i], [dx, dz] = direction(pts, i), nx = -dz * side, nz = dx * side;
      let here = null;
      if (!onStreet(x, z, w.walkOf.road)) {
        const hit = ray(x + nx * (WALK_WIDTH / 2), z + nz * (WALK_WIDTH / 2), nx, nz);
        if (hit) {
          const out = WALK_WIDTH / 2 + hit.u + hit.stop;
          here = { a: [x + nx * inner, z + nz * inner], b: [x + nx * out, z + nz * out] };
        }
      }
      if (here && last) quads.push([last.a, here.a, here.b, last.b]);
      last = here;
    }
  }
  return quads.map((q) => q.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]));
}

/** Half the width of a lot round its aisle: the aisle's 7 m and a row of stalls 5.5 m deep each side, and a little. */
const LOT_HALF = 9.5;
/** What a building is that has a parking lot about it: a store, a restaurant, a workshop or a warehouse, an office. */
const COMMERCIAL = new Set(['shop', 'retail', 'commercial', 'restaurant', 'fast_food', 'fastfood', 'bar', 'mart', 'bigbox', 'supermarket',
  'industrial', 'warehouse', 'factory', 'office', 'hotel', 'mixed', 'bank', 'pharmacy', 'car_repair', 'garage_commercial']);
const isCommercial = (b) => !yarded(b) && (COMMERCIAL.has(b.use) || COMMERCIAL.has(b.class));

/** The convex hull of some points ([[x, z], …]), round it one way. */
function hull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return half(pts).concat(half(pts.slice().reverse()));
}

/** A line as convex pieces `half` either side of it: a rectangle along each segment, an octagon round each bend. */
function band(line, half, ends = 0) {
  const out = [];
  for (let k = 1; k < line.length; k++) {
    const [ax, az] = line[k - 1], [bx, bz] = line[k], len = Math.hypot(bx - ax, bz - az);
    if (len < 0.2) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz * half, nz = dx * half;
    const e0 = k === 1 ? ends : 0, e1 = k === line.length - 1 ? ends : 0;
    const p = [ax - dx * e0, az - dz * e0], q = [bx + dx * e1, bz + dz * e1];
    out.push([[p[0] + nx, p[1] + nz], [p[0] - nx, p[1] - nz], [q[0] - nx, q[1] - nz], [q[0] + nx, q[1] + nz]]);
    if (k < line.length - 1) out.push(Array.from({ length: 8 }, (_, n) => [bx + Math.cos((n * Math.PI) / 4) * half, bz + Math.sin((n * Math.PI) / 4) * half]));
  }
  return out;
}

/**
 * The parking lots the map does not draw (it has the lots of downtown and some others: `lots`, their rings), worked
 * out from what it does: a lot as wide as an aisle and a row of stalls each side round each parking aisle; round each
 * store, restaurant, workshop, warehouse or office (not a house) an apron, and between its front and the street it
 * faces (within 45 m) the lot customers park in; and the service drives that run by such a building paved as lot.
 * As convex polygons ([[x, z], …]) for draping at a lot's height: where they overlap they are the same asphalt at the
 * same height, one surface. None is laid where a house would stand on it.
 */
export function siteLots(roads, buildings = [], lots = []) {
  const out = [];
  const inLot = (x, z) => lots.some((rings) => inside(rings, x, z));
  const houses = segments(buildings.filter(yarded).map((b) => { const r = b.rings[0], c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]); return { line: [c, [c[0] + 0.01, c[1]]], c }; }), 32);
  const clear = (ring) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (const s of houses.near((x0 + x1) / 2, (z0 + z1) / 2, Math.max(x1 - x0, z1 - z0) / 2 + 1)) if (inside([ring], s.c[0], s.c[1])) return false;
    return true;
  };
  const put = (ring) => { if (clear(ring)) out.push(ring); };
  // Round the parking aisles.
  for (const r of roads) {
    if (r.subtype !== 'road' || r.class !== 'service' || r.subclass !== 'parking_aisle' || r.ctx || !(r.line?.length > 1)) continue;
    const mid = sampleLine(r.line, 5), [mx, mz] = mid[Math.floor(mid.length / 2)];
    if (!inLot(mx, mz)) for (const ring of band(r.line, LOT_HALF, 2)) put(ring);
  }
  // Round the buildings that have lots, and before them.
  const sites = buildings.filter((b) => isCommercial(b) && b.rings?.[0]?.length > 2 && !b.ctx).map((b) => ({ b, ring: b.rings[0], area: Math.abs(b.rings[0].reduce((t, p, i, r) => t + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2) }))
    .filter((s) => s.area >= 150);
  const streets = segments(roads.filter((r) => isDriven(r) && r.class !== 'service' && !r.ctx && r.subtype === 'road').map((r) => ({ line: r.line, h: widthOf(r) / 2 })), 48);
  const drives = segments(roads.filter((r) => r.subtype === 'road' && r.class === 'service' && !['driveway', 'alley', 'parking_aisle'].includes(r.subclass) && !r.ctx && r.line?.length > 1).map((r, n) => ({ line: r.line, n, r })), 48);
  const paved = new Set();
  for (const { ring, area } of sites) {
    const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
    const apron = area >= 600 ? 6 : 3;
    // Its apron: its outline pushed out all round (as the hull of its corners moved out every way).
    const around = [];
    for (const [x, z] of ring) for (let n = 0; n < 8; n++) around.push([x + Math.cos((n * Math.PI) / 4) * apron, z + Math.sin((n * Math.PI) / 4) * apron]);
    const own = hull(around);
    put(own);
    // The lot before it: from its side nearest a street to that street's edge, as wide as the building there.
    let best = null;
    for (const s of streets.near(c[0], c[1], 60)) {
      const { d, t } = against(s, c[0], c[1]);
      if (t < 0 || t > s.len) continue;
      const gap = Math.abs(d) - s.h;
      if (gap > 0 && (!best || gap < best.gap)) best = { s, d, t, gap };
    }
    if (best && area >= 300) {
      const { s, d } = best, sign = Math.sign(d), nx = -s.dz * sign, nz = s.dx * sign;
      // (How far the building reaches toward the street, and along it.)
      let near = Infinity, lo = Infinity, hi = -Infinity;
      for (const [x, z] of ring) { const a = against(s, x, z); near = Math.min(near, Math.abs(a.d)); lo = Math.min(lo, a.t); hi = Math.max(hi, a.t); }
      const room = near - s.h;
      if (room > 4 && room < 45) {
        const at = (t, off) => [s.ax + s.dx * t + nx * off, s.az + s.dz * t + nz * off];
        put(hull([at(lo - 3, s.h + 0.3), at(hi + 3, s.h + 0.3), at(hi + 3, near + 1), at(lo - 3, near + 1)]));
      }
    }
    // The drives that run by it.
    for (const s of drives.near(c[0], c[1], 50)) {
      if (paved.has(s.n)) continue;
      const { d, t } = against(s, c[0], c[1]);
      if (t < -20 || t > s.len + 20 || Math.abs(d) > 50) continue;
      paved.add(s.n);
      for (const piece of band(s.r.line, 7)) put(piece);
    }
  }
  return out.map((ring) => ring.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]));
}
