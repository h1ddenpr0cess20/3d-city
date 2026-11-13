/**
 * Checks the road work's geometry without looking at it: concrete walls through roads, painted lines that cross
 * other roads or kink, and road surface that is missing or folded. Builds each piece as the page does, with the
 * recording hooks of ground.js (`probes`) on, then tests what was laid.
 *
 *     node scripts/audit-roadwork.mjs                # downtown and the tiles round it
 *     node scripts/audit-roadwork.mjs core 7,4       # just these
 *     node scripts/audit-roadwork.mjs all            # every tile (slow)
 *
 * Writes .cache/roadwork.json with every finding, and prints a count by kind.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { buildTile, metroShared } from '../src/city/metro.js';
import { probes } from '../src/city/ground.js';
import { tunnelled, WALKS } from '../src/city/bridges.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../public/${p}`, import.meta.url)));
const CORE = ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green'];
const core = read('data/elevation.json');
const nx = Math.floor((core.cols - 1) * core.step / 8) + 1, nz = Math.floor((core.rows - 1) * core.step / 8) + 1;
const hole = [core.x0, core.z0, core.x0 + (nx - 1) * 8, core.z0 + (nz - 1) * 8];
const hasMetro = existsSync(new URL('../public/metro/index.json', import.meta.url));
const shared = hasMetro ? metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole }) : null;

let args = process.argv.slice(2);
if (!args.length) args = ['core', ...(shared ? shared.index.tiles.map((t) => `${t.i},${t.j}`) : [])];
if (args[0] === 'all') args = ['core', ...shared.index.tiles.map((t) => `${t.i},${t.j}`)];

const nameOf = (r) => `${r?.name ?? ''} (${r?.class ?? '?'}${r?.subclass ? '/' + r.subclass : ''})`.trim();
const r1 = (v) => Math.round(v * 10) / 10;

/** A spatial index of road strips (as quads between consecutive cross-sections), for "which road surfaces are at (x, z)". */
function index(strips) {
  const CELL = 16, grid = new Map();
  const quads = [];
  for (const s of strips) {
    if (s.walk) continue;
    for (let i = 0; i + 1 < s.left.length; i++) {
      const q = { road: s.road, a: s.left[i], b: s.left[i + 1], c: s.right[i + 1], d: s.right[i], raised: s.raised[i] || s.raised[i + 1] };
      quads.push(q);
      const xs = [q.a[0], q.b[0], q.c[0], q.d[0]], zs = [q.a[2], q.b[2], q.c[2], q.d[2]];
      for (let gz = Math.floor(Math.min(...zs) / CELL); gz <= Math.floor(Math.max(...zs) / CELL); gz++) for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.floor(Math.max(...xs) / CELL); gx++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(q);
      }
    }
  }
  /** Surfaces covering (x, z) with at least `margin` metres to spare: [{ road, y }]. */
  const at = (x, z, margin = 0) => {
    const out = [];
    for (const q of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const hit = within(q, x, z, margin);
      if (hit !== null) out.push({ road: q.road, y: hit, raised: q.raised });
    }
    return out;
  };
  return { at, quads };
}

/** Bilinear height of quad q at (x, z) if inside it by `margin`, else null. */
function within(q, x, z, margin) {
  const P = [q.a, q.b, q.c, q.d];
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p = P[i], n = P[(i + 1) % 4];
    const ex = n[0] - p[0], ez = n[2] - p[2], l = Math.hypot(ex, ez);
    if (l < 1e-6) continue;
    const side = (ex * (z - p[2]) - ez * (x - p[0])) / l;
    if (Math.abs(side) < margin) return null;
    const sg = Math.sign(side);
    if (sign === 0) sign = sg; else if (sg !== sign) return null;
  }
  // Height: nearest cross-section's mean, by distance along (good enough for a few metres).
  const m0 = [(q.a[0] + q.d[0]) / 2, (q.a[1] + q.d[1]) / 2, (q.a[2] + q.d[2]) / 2], m1 = [(q.b[0] + q.c[0]) / 2, (q.b[1] + q.c[1]) / 2, (q.b[2] + q.c[2]) / 2];
  const dx = m1[0] - m0[0], dz = m1[2] - m0[2], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - m0[0]) * dx + (z - m0[2]) * dz) / l2));
  return m0[1] + (m1[1] - m0[1]) * t;
}

/** Findings for one built piece. */
function check(key, box, roads, strips, walls, paint, banks, bridges, ground, drapes = []) {
  const out = [];
  const inBox = (x, z) => !box || (x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3]);
  const add = (kind, road, x, z, extra = {}) => { if (inBox(x, z)) out.push({ where: key, kind, road: nameOf(road), at: [Math.round(x), Math.round(z)], ...extra }); };
  const surf = index(strips);
  const driven = (r) => r && r.subtype === 'road' && !WALKS.has(r.class);

  // ---- Walls -----------------------------------------------------------------------------------------------
  // Each wall's segment is walked every metre; wherever another road's surface lies strictly inside the road it
  // crosses, at a height the wall spans, the wall is in that road's way (or, if it is drawn, through it).
  const seen = new Set();
  for (const w of walls) {
    if (w.kind === 'footrail') continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]);
    const steps = Math.max(1, Math.ceil(len));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, x = w.a[0] + (w.b[0] - w.a[0]) * t, z = w.a[2] + (w.b[2] - w.a[2]) * t;
      const y = w.a[1] + (w.b[1] - w.a[1]) * t;
      const drop = w.da + (w.db - w.da) * t;
      // The vertical span of the wall: up for a parapet (1.0 drawn) or fence (2.8 unseen), down for a girder.
      const lo = drop > 0 ? y - drop : y, hi = drop > 0 ? y : y - drop;
      for (const s of surf.at(x, z, 0.3)) {
        if (s.road === w.road || !driven(s.road)) continue;
        const rel = s.y - y;
        // Under the wall's foot (a lower road, which a girder wall or a bank comes down through) or above its top: clear.
        if (s.y < lo - 0.05 || s.y > hi + 0.05) continue;
        // A girder hangs below the deck's edge: it pierces a road that lies below the edge (more than a hair), and
        // is flush with, not through, one at the edge's own height. A parapet and a fence stand above it.
        if (w.kind === 'girder' ? rel > -0.15 : rel < -0.15) continue;
        // The wall's own deck is the road it stands on: a surface at its own height, a hair of it, is the deck itself
        // only if it is the same road, excluded above; any other road here is crossed.
        const kind = w.kind === 'parapet' ? 'wall-through-road (parapet)' : w.kind === 'fence' ? 'wall-through-road (invisible fence)' : 'wall-through-road (girder)';
        const id = `${kind}|${nameOf(w.road)}|${nameOf(s.road)}|${Math.round(x / 6)}|${Math.round(z / 6)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        add(kind, w.road, x, z, { crosses: nameOf(s.road), rise: r1(rel), wallY: r1(y) });
      }
    }
  }

  // ---- Embankments over roads ----------------------------------------------------------------------------------
  for (const b of banks) {
    const [a, bb, c, d] = b.quad;
    const mx = (a[0] + bb[0] + c[0] + d[0]) / 4, mz = (a[2] + bb[2] + c[2] + d[2]) / 4, my = (a[1] + bb[1] + c[1] + d[1]) / 4;
    for (const s of surf.at(mx, mz, 0.5)) {
      if (s.road === b.road || !driven(s.road)) continue;
      if (Math.abs(s.y - my) < 1.0) add('bank-over-road', b.road, mx, mz, { covers: nameOf(s.road), dy: r1(s.y - my) });
    }
  }

  // ---- Paint -------------------------------------------------------------------------------------------------
  // (1) A line that runs across another road's surface at about its height; (2) a line that kinks; (3) a line whose
  // pieces step up or down (the ribbon under it jumps).
  const byRoad = new Map();
  for (const p of paint) { if (!byRoad.has(p.road)) byRoad.set(p.road, []); byRoad.get(p.road).push(p); }
  const crossed = new Set();
  for (const p of paint) {
    const x = (p.a[0] + p.b[0]) / 2, z = (p.a[2] + p.b[2]) / 2, y = (p.a[1] + p.b[1]) / 2;
    for (const s of surf.at(x, z, 0.4)) {
      if (s.road === p.road || !driven(s.road)) continue;
      if (Math.abs(s.y - y) > 1.0) continue;
      const id = `${nameOf(p.road)}|${nameOf(s.road)}|${Math.round(x / 8)}|${Math.round(z / 8)}`;
      if (crossed.has(id)) continue;
      crossed.add(id);
      add('line-across-road', p.road, x, z, { over: nameOf(s.road), dy: r1(s.y - y) });
    }
    if (Math.abs(p.b[1] - p.a[1]) > 0.6) add('line-steep', p.road, x, z, { dy: r1(p.b[1] - p.a[1]) });
  }
  // Kinks: along a road's line, consecutive pieces that meet at a sharp angle (solid lines are chained from the
  // road's own points, so the next piece begins where one ends).
  for (const [road, pieces] of byRoad) {
    for (let i = 0; i + 1 < pieces.length; i++) {
      const p = pieces[i], q = pieces[i + 1];
      if (Math.hypot(p.b[0] - q.a[0], p.b[2] - q.a[2]) > 0.05) continue;
      const ux = p.b[0] - p.a[0], uz = p.b[2] - p.a[2], vx = q.b[0] - q.a[0], vz = q.b[2] - q.a[2];
      const l = Math.hypot(ux, uz) * Math.hypot(vx, vz);
      if (l < 1e-6) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uz * vz) / l))) * 180 / Math.PI;
      if (ang > 25) add('line-kink', road, p.b[0], p.b[2], { angle: Math.round(ang) });
    }
  }

  // ---- Surface -------------------------------------------------------------------------------------------------
  for (const s of strips) {
    if (s.walk) continue;
    const n = s.left.length;
    let folds = 0, pinched = 0, first = null;
    const signs = [];
    for (let i = 0; i + 1 < n; i++) {
      const a = s.left[i], b = s.left[i + 1], c = s.right[i + 1], d = s.right[i];
      const area = ((b[0] - a[0]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[0] - a[0]) + (c[0] - b[0]) * (d[2] - b[2]) - (c[2] - b[2]) * (d[0] - b[0]));
      signs.push(Math.sign(area));
      const wa = Math.hypot(a[0] - d[0], a[2] - d[2]), wb = Math.hypot(b[0] - c[0], b[2] - c[2]);
      if (Math.min(wa, wb) < s.width * 0.6) { pinched++; first ??= [a[0], a[2]]; }
    }
    const major = signs.filter((v) => v > 0).length >= signs.filter((v) => v < 0).length ? 1 : -1;
    for (let i = 0; i < signs.length; i++) if (signs[i] === -major) { folds++; first ??= [s.left[i][0], s.left[i][2]]; }
    if (folds) add('road-folded', s.road, first[0], first[1], { quads: folds });
    if (pinched) add('road-pinched', s.road, first[0], first[1], { quads: pinched });
  }
  // Buried: a strip lying on the ground, with the ground's own triangles (as the terrain draws them) standing up
  // through it: the grass wedges that cut into a carriageway on a slope.
  if (ground) {
    for (const s of strips) {
      if (s.walk) continue;
      let samples = 0, buried = 0, worst = 0, at = null;
      for (let i = 0; i + 1 < s.left.length; i++) {
        const a = s.left[i], b = s.left[i + 1], c = s.right[i + 1], d = s.right[i];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]), nT = Math.max(1, Math.ceil(l / 1.5));
        for (let ti = 0; ti <= nT; ti++) for (let fi = 0; fi <= 4; fi++) {
          const t = ti / nT, f = fi / 4;
          const lerp = (p, q, u) => p + (q - p) * u;
          const x = lerp(lerp(a[0], d[0], f), lerp(b[0], c[0], f), t), z = lerp(lerp(a[2], d[2], f), lerp(b[2], c[2], f), t);
          const y = lerp(lerp(a[1], d[1], f), lerp(b[1], c[1], f), t);
          samples++;
          const under = ground(x, z) - y;
          if (under > 0.03) { buried++; if (under > worst) { worst = under; at = [x, z]; } }
        }
      }
      if (samples && buried / samples > 0.03 && worst > 0.08) add('road-buried', s.road, at[0], at[1], { share: Math.round(buried / samples * 100) + '%', worst: Math.round(worst * 100) / 100 });
    }
  }
  // Gaps in a highway: ground showing between carriageways (rasterized at 1 m, among the motorway strips), where the
  // gap is a wedge that one road's square-cut end opens (an end within 3 m of it, not meeting another's), and not
  // a gore that tapers between two that run on.
  {
    const hw = strips.filter((s) => !s.walk && ['motorway', 'trunk'].includes(s.road.class) && !s.road.ctx);
    if (hw.length) {
      const M = index(hw), cell = 1;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const q of M.quads) for (const p of [q.a, q.b, q.c, q.d]) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
      const W = Math.ceil((x1 - x0) / cell) + 1, H = Math.ceil((z1 - z0) / cell) + 1;
      if (W * H < 4e7) {
        const cov = new Uint8Array(W * H);
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (M.at(x0 + i * cell, z0 + j * cell, 0).length) cov[j * W + i] = 1;
        // Ground cells with road within 7 m on both sides in some axis direction (x, z or the diagonals).
        const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
        const between = (i, j) => dirs.some(([dx, dz]) => {
          let a = false, b = false;
          for (let k = 1; k <= 7 && !a; k++) { const ii = i + dx * k, jj = j + dz * k; if (ii >= 0 && jj >= 0 && ii < W && jj < H && cov[jj * W + ii]) a = true; }
          for (let k = 1; k <= 7 && !b; k++) { const ii = i - dx * k, jj = j - dz * k; if (ii >= 0 && jj >= 0 && ii < W && jj < H && cov[jj * W + ii]) b = true; }
          return a && b;
        });
        const mark = new Uint8Array(W * H);
        const ends = [];
        for (const s of hw) for (const e of [0, 1]) { const i = e ? s.left.length - 1 : 0; ends.push({ s, x: (s.left[i][0] + s.right[i][0]) / 2, z: (s.left[i][2] + s.right[i][2]) / 2 }); }
        for (let j = 1; j + 1 < H; j++) for (let i = 1; i + 1 < W; i++) {
          if (cov[j * W + i] || mark[j * W + i] || !between(i, j)) continue;
          // Flood the connected gap cells.
          const stack = [[i, j]], cells = [];
          mark[j * W + i] = 1;
          while (stack.length) {
            const [ci, cj] = stack.pop();
            cells.push([ci, cj]);
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const ni = ci + dx, nj = cj + dz;
              if (ni < 1 || nj < 1 || ni + 1 >= W || nj + 1 >= H || cov[nj * W + ni] || mark[nj * W + ni] || !between(ni, nj)) continue;
              mark[nj * W + ni] = 1; stack.push([ni, nj]);
            }
          }
          if (cells.length < 40) continue;
          let mx = 0, mz = 0;
          for (const [ci, cj] of cells) { mx += x0 + ci * cell; mz += z0 + cj * cell; }
          mx /= cells.length; mz /= cells.length;
          // A road end beside it: some end within 3 m of a cell of the gap.
          let endHere = null;
          for (const e of ends) if (cells.some(([ci, cj]) => Math.hypot(x0 + ci * cell - e.x, z0 + cj * cell - e.z) < 3.5)) { endHere = e; break; }
          if (endHere) add('highway-gap-at-cut-end', endHere.s.road, mx, mz, { area: cells.length, end: [Math.round(endHere.x), Math.round(endHere.z)] });
          else add('highway-gap', null, mx, mz, { area: cells.length });
        }
      }
    }
  }
  // Covered: ground-level road with a lawn (or any drape) lying over it, higher than it: the lawn's slope allowance is
  // more than the road's, so grass shows through the asphalt in ragged wedges on a bank.
  {
    const CELL = 16, grid = new Map();
    for (const t of drapes) {
      if (t.material !== 'ground:turf') continue;
      const xs = [t.a[0], t.b[0], t.c[0]], zs = [t.a[2], t.b[2], t.c[2]];
      for (let gz = Math.floor(Math.min(...zs) / CELL); gz <= Math.floor(Math.max(...zs) / CELL); gz++) for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.floor(Math.max(...xs) / CELL); gx++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(t);
      }
    }
    const lawnAt = (x, z) => {
      let best = null;
      for (const t of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
        const d = (t.b[2] - t.c[2]) * (t.a[0] - t.c[0]) + (t.c[0] - t.b[0]) * (t.a[2] - t.c[2]);
        if (Math.abs(d) < 1e-9) continue;
        const u = ((t.b[2] - t.c[2]) * (x - t.c[0]) + (t.c[0] - t.b[0]) * (z - t.c[2])) / d;
        const v = ((t.c[2] - t.a[2]) * (x - t.c[0]) + (t.a[0] - t.c[0]) * (z - t.c[2])) / d;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const y = u * t.a[1] + v * t.b[1] + (1 - u - v) * t.c[1];
        if (best === null || y > best) best = y;
      }
      return best;
    };
    for (const s of strips) {
      if (s.walk || !['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified'].includes(s.road.class)) continue;
      let samples = 0, hidden = 0, worst = 0, at = null;
      for (let i = 0; i + 1 < s.left.length; i++) {
        const a = s.left[i], b = s.left[i + 1], c = s.right[i + 1], d = s.right[i];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]), nT = Math.max(1, Math.ceil(l / 2));
        for (let ti = 0; ti <= nT; ti++) for (let fi = 0; fi <= 4; fi++) {
          const t = ti / nT, f = fi / 4, lerp = (p, q, u) => p + (q - p) * u;
          const x = lerp(lerp(a[0], d[0], f), lerp(b[0], c[0], f), t), z = lerp(lerp(a[2], d[2], f), lerp(b[2], c[2], f), t), y = lerp(lerp(a[1], d[1], f), lerp(b[1], c[1], f), t);
          samples++;
          const lawn = lawnAt(x, z);
          if (lawn !== null && lawn > y - 0.01) { hidden++; if (lawn - y > worst) { worst = lawn - y; at = [x, z]; if (process.env.DEBUG_LAWN && worst > 0.2) console.log(s.left.map((l, k) => `${Math.round(l[0])},${Math.round(l[2])} L${r1(l[1])} g${r1(ground(l[0], l[2]))} R${r1(s.right[k][1])} g${r1(ground(s.right[k][0], s.right[k][2]))} ${s.raised[k] ? 'UP' : ''}`).join(' | ')); if (process.env.DEBUG_LAWN) console.log('lawn', r1(lawn), 'road', r1(y), 'ground', r1(ground(x, z)), 'raised', s.raised[i]); } }
          else if (lawn !== null && lawn > y - 0.01) { hidden++; }
        }
      }
      if (samples && hidden / samples > 0.02) add('road-under-lawn', s.road, at?.[0] ?? s.left[0][0], at?.[1] ?? s.left[0][2], { share: Math.round(hidden / samples * 100) + '%', worst: Math.round(worst * 100) / 100 });
    }
  }
  // A road drawn nowhere: a driven road of some length with no strip (dropped as a tunnel, or too short), whose ends
  // another drawn road meets - the gap in the carriageway.
  const drawn = new Set(strips.map((s) => s.road));
  const ends = new Map();
  const key2 = (x, z) => `${Math.round(x)},${Math.round(z)}`;
  for (const s of strips) {
    if (s.walk) continue;
    for (const e of [s.left, s.right]) { const p = e[0], q = e[e.length - 1]; for (const [x, z] of [[(s.left[0][0] + s.right[0][0]) / 2, (s.left[0][2] + s.right[0][2]) / 2], [(s.left[e.length - 1][0] + s.right[e.length - 1][0]) / 2, (s.left[e.length - 1][2] + s.right[e.length - 1][2]) / 2]]) ends.set(key2(x, z), true); void p; void q; }
  }
  for (const r of roads) {
    if (r.ctx || !driven(r) || drawn.has(r)) continue;
    if (!tunnelled(r) && r.line.length >= 2) {
      // Not tunnelled and not drawn: why? (a skywalk, a venue's yard, a crosswalk are not roads to drive.)
      if (r.subclass === 'crosswalk') continue;
    }
    const [x, z] = r.line[Math.floor(r.line.length / 2)];
    let len = 0;
    for (let i = 1; i < r.line.length; i++) len += Math.hypot(r.line[i][0] - r.line[i - 1][0], r.line[i][1] - r.line[i - 1][1]);
    if (len < 15) continue;
    const touches = [r.line[0], r.line[r.line.length - 1]].filter(([ex, ez]) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => ends.has(key2(ex + dx, ez + dz)))).length;
    add(tunnelled(r) ? 'road-not-drawn (tunnel)' : 'road-not-drawn', r, x, z, { length: Math.round(len), meetsDrawnRoads: touches });
  }

  // Ends that do not meet: a drawn road whose end (square-cut) lies on no other road's surface, though the map's next
  // road begins there and was drawn - a joint with a step or gap. Only where both are on decks, at different heights.
  const nodes = new Map();
  for (const s of strips) {
    if (s.walk) continue;
    for (const end of [0, 1]) {
      const i = end ? s.left.length - 1 : 0;
      const m = [(s.left[i][0] + s.right[i][0]) / 2, (s.left[i][1] + s.right[i][1]) / 2, (s.left[i][2] + s.right[i][2]) / 2];
      const k = key2(m[0], m[2]);
      if (!nodes.has(k)) nodes.set(k, []);
      nodes.get(k).push({ s, m, end });
    }
  }
  // Dangling ends: a drawn end that no other road's end meets and no other road's surface covers, on a highway or
  // a ramp, so the carriageway stops short with a square cut and a wedge of ground beside it.
  for (const list of nodes.values()) {
    if (list.length !== 1) continue;
    const { s, m, end } = list[0];
    if (!['motorway', 'trunk'].includes(s.road.class) || s.road.ctx) continue;
    // Nearby road ends within 6 m, or a surface over it.
    let near = false;
    for (const other of nodes.values()) for (const e of other) if (e.s !== s && Math.hypot(e.m[0] - m[0], e.m[2] - m[2]) < 6) near = true;
    if (near || surf.at(m[0], m[2], 0).some((q) => q.road !== s.road)) continue;
    add('road-dangling-end', s.road, m[0], m[2], { end: end ? 'end' : 'start', y: r1(m[1] - ground(m[0], m[2])) });
  }
  for (const list of nodes.values()) {
    if (list.length < 2) continue;
    // The two cross-sections of a through joint (one road ends where the next begins, heading on): their corners
    // should meet; where they do not, a wedge of ground shows between them, or one overlaps the other.
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a], B = list[b];
      if (A.end === B.end) continue;
      const ca = (e, side) => { const i = e.end ? e.s.left.length - 1 : 0; return (side ? e.s.left : e.s.right)[i]; };
      const heading = (e) => { const i = e.end ? e.s.left.length - 1 : 0, j = e.end ? i - 1 : 1; const dx = e.m[0] - (e.s.left[j][0] + e.s.right[j][0]) / 2, dz = e.m[2] - (e.s.left[j][2] + e.s.right[j][2]) / 2, l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
      const ha = heading(A), hb = heading(B);
      const along = ha[0] * -hb[0] + ha[1] * -hb[1];
      if (along < 0.7) continue;
      const gaps = [0, 1].map((side) => { const p = ca(A, side), q = ca(B, side), q2 = ca(B, 1 - side); return Math.min(Math.hypot(p[0] - q[0], p[2] - q[2]), Math.hypot(p[0] - q2[0], p[2] - q2[2])); });
      if (Math.max(...gaps) > 1.2) add('joint-wedge', A.s.road, A.m[0], A.m[2], { gap: r1(Math.max(...gaps)), with: nameOf(B.s.road) });
    }
    const ys = list.map((e) => e.m[1]), step = Math.max(...ys) - Math.min(...ys);
    if (step > 0.35) add('joint-step', list[0].s.road, list[0].m[0], list[0].m[2], { step: r1(step), with: list.slice(1).map((e) => nameOf(e.s.road)) });
  }
  return out;
}

/** The ground of a built tile ({ x0, z0, cell, nx, nz, h }) sampled on the triangles the terrain draws. */
function tileGround(G) {
  return (x, z) => {
    const fx = Math.max(0, Math.min(G.nx - 1.001, (x - G.x0) / G.cell)), fz = Math.max(0, Math.min(G.nz - 1.001, (z - G.z0) / G.cell));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, n = G.nx, g = G.h;
    const a = g[j * n + i], b = g[(j + 1) * n + i], c = g[(j + 1) * n + i + 1], d = g[j * n + i + 1];
    return tz >= tx ? a + (c - b) * tx + (b - a) * tz : a + (d - a) * tx + (c - d) * tz;
  };
}

function run(key, builderData) {
  probes.strips = []; probes.walls = []; probes.paint = []; probes.banks = []; probes.drapes = [];
  const city = builderData();
  const found = { strips: probes.strips, walls: probes.walls, paint: probes.paint, banks: probes.banks, drapes: probes.drapes };
  probes.strips = probes.walls = probes.paint = probes.banks = probes.drapes = null;
  return { city, ...found };
}

const all = [];
const total = {};
for (const key of args) {
  let roads, box = null, got;
  if (key === 'core') {
    const data = Object.fromEntries(CORE.map((n) => [n, read(`data/${n}.json`)]));
    got = run(key, () => buildCity(data, { alone: !hasMetro, outer: hasMetro ? read('metro/elevation.json') : null }));
    roads = data.roads;
  } else {
    const [i, j] = key.split(',').map(Number);
    if (!existsSync(new URL(`../public/metro/t${i}_${j}.json`, import.meta.url))) continue;
    const data = read(`metro/t${i}_${j}.json`);
    let tileBox = null;
    got = run(key, () => { const t = buildTile(data, i, j, shared); tileBox = t.box; return t; });
    box = tileBox;
    roads = data.roads;
  }
  // The probes saw the ctx roads' strips too (neighbours' roads laid as ghosts, with no builder): those are not drawn here.
  const ground = got.city.terrain ? (x, z) => got.city.terrain.heightAt(x, z) : tileGround(got.city.ground);
  const findings = check(key, box, roads, got.strips, got.walls, got.paint, got.banks, got.city.bridges, ground, got.drapes);
  const by = {};
  for (const f of findings) by[f.kind] = (by[f.kind] ?? 0) + 1;
  for (const [k, v] of Object.entries(by)) total[k] = (total[k] ?? 0) + v;
  console.log(`${key}: ${findings.length}`, JSON.stringify(by));
  all.push(...findings);
}
mkdirSync(new URL('../.cache/', import.meta.url), { recursive: true });
writeFileSync(process.env.AUDIT_OUT ?? new URL('../.cache/roadwork.json', import.meta.url), JSON.stringify(all, null, 1));
console.log('all:', all.length, JSON.stringify(total));
