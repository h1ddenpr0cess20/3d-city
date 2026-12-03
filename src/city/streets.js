/**
 * The streets as dev mode's Road tool lays them (edits.js): each with its sidewalks tight against its curbs, 2.2 m
 * wide and 1.25 m out from its edge to their middle, instead of the map's own sidewalks, which OpenStreetMap draws
 * meters off the curb with grass between.
 *
 *   walkStreets(roads, { both })   the roads with each street's sidewalks laid, and the map's they replace taken out
 */
import { WALKS, rangesOf, tunnelled } from './bridges.js';
import { sampleLine } from './geometry.js';
import { widthOf } from './ground.js';
import { offsetLine } from './edits.js';

/** The streets that are given sidewalks: not a highway or its ramps, an alley, a drive or a parking aisle. */
const STREETS = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
/** As the Road tool lays them: their middle this far out from the street's edge, and this wide. */
export const WALK_OUT = 1.25, WALK_WIDTH = 2.2;
/** How far from a street's edge a sidewalk of the map is taken to be that street's (a lawn between, a tree lawn). */
const REACH = 12;

const isStreet = (r) => r.subtype === 'road' && STREETS.has(r.class) && r.subclass !== 'link' && r.line?.length > 1 && !r.edited && !tunnelled(r);
/** The stretches of a road off the ground, as fractions of its length: on a bridge, at a level over or under the street. */
const raisedOf = (r) => [...rangesOf(r, 'is_bridge'), ...rangesOf(r, 'is_tunnel'),
  ...(Array.isArray(r.level) ? r.level.filter((l) => l.value).map((l) => l.between ?? [0, 1]) : [])];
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

/**
 * A line laid beside another (a point for each of its points), from `a` to `b` meters along that other (`starts`: how
 * far along it each of its points is).
 */
function between(line, starts, a, b) {
  const at = (t) => {
    let k = 1;
    while (k < starts.length - 1 && starts[k] < t) k++;
    const f = Math.min(1, Math.max(0, (t - starts[k - 1]) / ((starts[k] - starts[k - 1]) || 1)));
    return [line[k - 1][0] + (line[k][0] - line[k - 1][0]) * f, line[k - 1][1] + (line[k][1] - line[k - 1][1]) * f];
  };
  const out = [at(a)];
  for (let k = 0; k < starts.length; k++) if (starts[k] > a + 0.01 && starts[k] < b - 0.01) out.push(line[k]);
  out.push(at(b));
  return out;
}

/** The direction of a sampled line at its `i`th point. */
function direction(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/**
 * The roads with every street's sidewalks laid as the Road tool lays them. A street has one on each side the map has
 * a sidewalk along (over a third of its length, within 12 m of its edge, running its way), along the stretches of it
 * the map has one, or all along both sides where `both(x, z)` (downtown: every street); not on a side where another
 * road runs alongside it, a carriageway of a divided road. The map's sidewalks along a stretch so laid are taken out;
 * the rest of them, a walk across a lot or along a building away from the street, are kept.
 */
export function walkStreets(roads, { both = () => false } = {}) {
  const streets = roads.filter(isStreet);
  if (!streets.length) return roads;
  const half = streets.map((r) => widthOf(r) / 2);
  const grid = segments(streets.map((r, i) => ({ line: r.line, i })));
  const lengthOf = (line) => { let l = 0; for (let k = 1; k < line.length; k++) l += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]); return l; };
  const lengths = streets.map((r) => lengthOf(r.line));
  // A street that goes over a bridge or under one, and those that run into it (its ramps, which rise with it), keep
  // the map's own sidewalks as they are: a bridge is built with those (bridges.js), its deck joined out to them.
  const keyOf = (p) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  const raisedEnds = new Set();
  for (const r of roads) if (r.subtype === 'road' && r.line?.length > 1 && !WALKS.has(r.class) && raisedOf(r).length) for (const p of [r.line[0], r.line.at(-1)]) raisedEnds.add(keyOf(p));
  const keeps = streets.map((r) => raisedOf(r).length > 0 || raisedEnds.has(keyOf(r.line[0])) || raisedEnds.has(keyOf(r.line.at(-1))));

  // How far along its line each point of each street is, and each side's meters (1 m each): whether the map has a
  // sidewalk along it there.
  const starts = streets.map((r) => { const c = [0]; for (let k = 1; k < r.line.length; k++) c.push(c[k - 1] + Math.hypot(r.line[k][0] - r.line[k - 1][0], r.line[k][1] - r.line[k - 1][1])); return c; });
  const meters = streets.flatMap((r, i) => [0, 1].map(() => new Uint8Array(Math.ceil(lengths[i]) + 1)));
  const mark = (side, a, b) => { const m = meters[side]; for (let t = Math.max(0, Math.floor(a)); t <= Math.min(m.length - 1, Math.ceil(b)); t++) m[t] = 1; };

  // The map's sidewalks: each point of each (every 3 m), whose street's side it is along, if any.
  const STEP = 3, walks = roads.filter(isMapWalk), along = new Map(), cover = new Float64Array(streets.length * 2);
  for (const w of walks) {
    const pts = sampleLine(w.line, STEP), sides = new Int32Array(pts.length).fill(-1), ats = new Float64Array(pts.length), raised = raisedOf(w).length > 0;
    pts.forEach(([x, z], i) => {
      const [dx, dz] = direction(pts, i);
      let best = null;
      for (const s of grid.near(x, z, REACH + 12)) {
        if (Math.abs(dx * s.dx + dz * s.dz) < 0.8) continue;
        const { d, t } = against(s, x, z), h = half[s.i], off = Math.abs(d) - h;
        if (t < -2 || t > s.len + 2 || off < -1 || off > REACH) continue;
        if (!best || off < best.off) best = { off, side: s.i * 2 + (d > 0 ? 1 : 0), at: starts[s.i][s.k - 1] + Math.min(s.len, Math.max(0, t)) };
      }
      if (best) { sides[i] = best.side; ats[i] = best.at; cover[best.side] += STEP; }
    });
    if (!raised) along.set(w, { pts, sides, ats });
    // (Where along its street's side each point is: the stretches of it the map has a sidewalk along.)
    pts.forEach((_, i) => { if (sides[i] >= 0) mark(sides[i], ats[i] - STEP / 2 - 0.5, ats[i] + STEP / 2 + 0.5); });
  }

  // Each side of each street: whether it has a sidewalk.
  const other = segments(roads.filter((r) => isDriven(r) && !r.ctx).map((r) => ({ line: r.line, h: widthOf(r) / 2, r })));
  const has = new Uint8Array(streets.length * 2), forcedAt = new Uint8Array(streets.length);
  streets.forEach((r, i) => {
    const pts = sampleLine(r.line, 5), mid = pts[Math.floor(pts.length / 2)], forced = both(mid[0], mid[1]);
    forcedAt[i] = forced;
    if (keeps[i]) return;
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

  // Along which stretches of each side a sidewalk is laid: downtown all of it; elsewhere where the map has one, across
  // a gap in it shorter than 20 m (a driveway, a crossing) and on to the corner within 12 m of one, not on along the
  // front of a lot or a yard the map has none along.
  const stretches = streets.flatMap((r, i) => [0, 1].map((side) => {
    if (!has[i * 2 + side]) return [];
    if (forcedAt[i]) return [[0, lengths[i]]];
    const m = meters[i * 2 + side], runs = [];
    for (let t = 0; t < m.length; t++) {
      if (!m[t]) continue;
      const last = runs.at(-1);
      if (last && t - last[1] < 20) last[1] = t; else runs.push([t, t]);
    }
    if (runs.length && runs[0][0] < 12) runs[0][0] = 0;
    if (runs.length && lengths[i] - runs.at(-1)[1] < 12) runs.at(-1)[1] = lengths[i];
    return runs.filter(([a, b]) => b - a >= 6).map(([a, b]) => [a, Math.min(b, lengths[i])]);
  }));
  const laidAt = (side, t) => stretches[side].some(([a, b]) => t >= a - 0.5 && t <= b + 0.5);

  // The sidewalks laid: each street's line moved out to its sides. Where a street runs on into one other (the map
  // cuts a street at a bend, or where it changes its name), the line is taken on a point into that one, so the two
  // sidewalks are mitred together and meet, not leaving a wedge of grass at the outside of the bend.
  const ends = new Map();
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
      for (const [a, b] of stretches[i * 2 + side]) {
        // (A stretch short of an end: its line from a to b along the street, the points between as they are.)
        const whole = a <= 0 && b >= lengths[i];
        const piece = whole ? off : between(off, starts[i], a, b);
        if (piece.length < 2) continue;
        laid.push({
          // (On the ground: a street with a bridge keeps the map's sidewalks, above.)
          line: piece, subtype: 'road', class: 'footway', subclass: 'sidewalk', surface: null,
          flags: null, level: null, width: [{ value: WALK_WIDTH, between: null }], name: null,
          walkOf: { road: r, side: side ? 1 : -1 }, ...(r.ctx ? { ctx: r.ctx } : {}),
        });
      }
    }
  });

  // The map's sidewalks, but the stretches along a side now laid: what is left of each, in pieces 4 m or longer.
  const out = [];
  for (const r of roads) {
    const a = along.get(r);
    if (!a) { out.push(r); continue; }
    const { pts, sides, ats } = a;
    const gone = (k) => sides[k] >= 0 && has[sides[k]] && laidAt(sides[k], ats[k]);
    if (!pts.some((_, k) => gone(k))) { out.push(r); continue; }
    let run = [];
    const flush = () => {
      let l = 0;
      for (let k = 1; k < run.length; k++) l += Math.hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
      if (run.length > 1 && l >= 4) out.push({ ...r, line: run, flags: null, level: null });
      run = [];
    };
    pts.forEach((p, k) => { if (gone(k)) flush(); else run.push(p); });
    flush();
  }
  return [...out, ...laid];
}

