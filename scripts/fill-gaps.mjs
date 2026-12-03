#!/usr/bin/env node
/**
 * Fills the gaps in painted work, from the city as it is built: the thin strips of bare ground left beside a painted
 * patch (a fill, the brush) where it meets a street, a pavement, another patch or a building, and the small pockets of
 * bare ground shut in by them, where the grass shows through.
 *
 * It builds the city as the game does (buildCity, buildTile: the same triangles, with every edit in the code and in
 * public/data/edits.json), looks down on the surfaces as the Fill gaps tool in dev mode does (src/live.js `region`: on
 * a grid of 5 cm, the surface on top in each cell), and for each strip narrower than the width (or pocket) near painted
 * work, lays a patch of the surface beside it, running 30 cm under what lies beside it, over the bare ground.
 *
 *   npm run fill-gaps               downtown, then each tile of the greater city that has painted work in it
 *   npm run fill-gaps -- --dry      only say how many it finds
 *   npm run fill-gaps -- --core     downtown only
 *   npm run fill-gaps -- --tiles    the tiles only (adds to what is in edits.json)
 *   npm run fill-gaps -- --width 1  the widest a gap may be, in meters (default 0.9: wider is a lawn, left alone)
 *
 * The patches are added to public/data/edits.json; `npm run bake` builds them into the code. Those of an earlier run
 * are left out of the city it looks at, and out of the file: if they were baked, `npm run bake -- --remove 'gap*'` takes
 * them out of the code before the new ones are baked.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { buildTile, metroShared, tileBox } from '../src/city/metro.js';
import { Terrain } from '../src/city/terrain.js';

const args = process.argv.slice(2);
const dry = args.includes('--dry'), coreOnly = args.includes('--core'), tilesOnly = args.includes('--tiles');
const wi = args.indexOf('--width');
const WIDTH = wi >= 0 ? +args[wi + 1] : 0.9;
const CELL = 0.05, BLOCK = 32, MARGIN = 4, TUCK = 0.3, POCKET = 30, NEARWORK = 2.5;
// (The least a gap may be, in cells: 10 cm square. A speck of grass where two pavements' edges do not quite meet shows
// as a green dot among the paint as plainly as a strip does.)
const SPECK = 4;
const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

const baked = (await import('../src/city/edits.baked.js')).default;
const filePath = new URL('public/data/edits.json', root);
const file = existsSync(filePath) ? JSON.parse(readFileSync(filePath, 'utf8')) : [];
const seen = new Set(), edits = [];
// (The city as it is without the patches of an earlier run, baked or not: they are worked out again, not laid over.)
const isGap = (e) => String(e.id).startsWith('gap');
for (const e of [...baked, ...file].filter((e) => !isGap(e))) { if (e.id && seen.has(e.id)) continue; if (e.id) seen.add(e.id); edits.push(e); }
const bakedGaps = baked.filter(isGap).length;

const GRASS = /^ground:(lawn|turf)$/, SOFT = /^(ground:(lawn|turf)|surface:dirt)$/, GROUND = /^(road|ground|surface):/, PAVING = /^(road:(sidewalk|concrete|lot|asphalt)|ground:(plaza|pavers|stone|path)|surface:concrete)$/;
// The painted work: each patch's outline, for telling which gaps are near it.
const work = [];
for (const e of edits) {
  if (e.kind !== 'paint' || e.plane || GRASS.test(e.material)) continue;
  for (const rings of e.parts ?? [e.rings ?? (e.ring ? [e.ring] : null)]) if (rings?.[0]?.length > 2) work.push(rings[0]);
}
const workBoxes = work.map((r) => { const xs = r.map((p) => p[0]), zs = r.map((p) => p[1]); return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]; });
const overlaps = (b, x0, z0, x1, z1) => b[2] >= x0 && b[0] <= x1 && b[3] >= z0 && b[1] <= z1;

/** A grid eroded (`all`) or grown by `r` cells, in a square (two passes, by prefix sums). */
function morph(src, n, r, all) {
  const pass = (a, byRow) => {
    const out = new Uint8Array(n * n), line = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) {
      const at = (t) => (byRow ? k * n + t : t * n + k);
      for (let t = 0; t < n; t++) line[t + 1] = line[t] + a[at(t)];
      for (let t = 0; t < n; t++) {
        const lo = Math.max(0, t - r), hi = Math.min(n - 1, t + r), sum = line[hi + 1] - line[lo];
        out[at(t)] = all ? (sum === hi - lo + 1 ? 1 : 0) : (sum > 0 ? 1 : 0);
      }
    }
    return out;
  };
  return pass(pass(src, true), false);
}
/** The outline rings of the set cells: pieces, each [outer, …holes]. */
function trace(set, n, x0, z0) {
  const next = new Map(), P = (i, j) => i + j * (n + 1);
  const side = (a, b) => (next.get(a) ?? next.set(a, []).get(a)).push(b);
  const outside = (i, j) => i < 0 || j < 0 || i >= n || j >= n || !set[j * n + i];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (!set[j * n + i]) continue;
    if (outside(i, j - 1)) side(P(i, j), P(i + 1, j));
    if (outside(i + 1, j)) side(P(i + 1, j), P(i + 1, j + 1));
    if (outside(i, j + 1)) side(P(i + 1, j + 1), P(i, j + 1));
    if (outside(i - 1, j)) side(P(i, j + 1), P(i, j));
  }
  const loops = [];
  for (const [k0] of next) {
    while (next.get(k0)?.length) {
      const loop = [];
      let k = k0;
      for (let g = 0; g < 4 * n * n; g++) {
        const outs = next.get(k);
        if (!outs?.length) break;
        loop.push([x0 + (k % (n + 1)) * CELL, z0 + Math.floor(k / (n + 1)) * CELL]);
        k = outs.pop();
        if (k === k0) break;
      }
      if (loop.length >= 4) loops.push(simplify(loop, 0.03));
    }
  }
  const signed = (r) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
  const outers = loops.filter((l) => signed(l) > 0 && signed(l) > 0.005), holes = loops.filter((l) => signed(l) < 0 && -signed(l) > 0.02);
  const inRing = (r, [x, z]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
  const parts = outers.map((o) => [o]);
  for (const h of holes) { const best = parts.filter((p) => inRing(p[0], h[0])).sort((p, q) => signed(p[0]) - signed(q[0]))[0]; best?.push(h); }
  return parts;
}
/** A closed ring with the points within `tol` of a line through its neighbors taken out. */
function simplify(ring, tol) {
  const keep = new Uint8Array(ring.length);
  const dist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / l; };
  let o = 0, h = 0;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > h) { h = d; o = i; } }
  const run = (pts, flags, i, j) => {
    let far = -1, fd = tol;
    for (let t = i + 1; t < j; t++) { const d = dist(pts[t], pts[i], pts[j]); if (d > fd) { fd = d; far = t; } }
    if (far < 0) return;
    flags[far] = 1; run(pts, flags, i, far); run(pts, flags, far, j);
  };
  const a = ring.slice(0, o + 1), b = ring.slice(o).concat([ring[0]]);
  const fa = new Uint8Array(a.length), fb = new Uint8Array(b.length);
  fa[0] = fa[a.length - 1] = fb[0] = fb[b.length - 1] = 1;
  run(a, fa, 0, a.length - 1); run(b, fb, 0, b.length - 1);
  const out = [];
  a.forEach((p, i) => { if (fa[i]) out.push(p); });
  b.forEach((p, i) => { if (fb[i] && i && i < b.length - 1) out.push(p); });
  return out.length >= 3 ? out : ring;
}


const made = [];
const claimed = new Set();
let area = 0;
const R = Math.max(1, Math.round(WIDTH / 2 / CELL)), BAND = R + 3, TK = Math.round(TUCK / CELL), NB = Math.round(0.3 / CELL);

/**
 * The gaps within one piece of the city: `parts` (as Builder.finish gives them), `terrain` (its ground), `box` (what it
 * is responsible for: [x0, z0, x1, z1]).
 */
function gapsIn(parts, terrain, box, label) {
  const skipped = { small: 0, far: 0, unpaved: 0, taken: 0 };
  // Every up-facing triangle of a ground surface, on the ground (not a deck or a roof over it), by 32 m block.
  const names = [], ids = new Map(), byBlock = new Map(), tris = [];
  for (const part of parts) {
    if (!GROUND.test(part.material)) continue;
    let id = ids.get(part.material);
    if (id === undefined) { id = names.length; ids.set(part.material, id); names.push(part.material); }
    const a = part.pos;
    for (let k = 0; k + 8 < a.length; k += 9) {
      const ax = a[k], ay = a[k + 1], az = a[k + 2], bx = a[k + 3], by = a[k + 4], bz = a[k + 5], cx = a[k + 6], cy = a[k + 7], cz = a[k + 8];
      const d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (Math.abs(d) < 1e-9) continue;
      const nyv = Math.abs(d) / Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), d);
      if (nyv < 0.7) continue;
      const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
      if ((ay + by + cy) / 3 > terrain.heightAt(mx, mz) + 1.2) continue;
      const t = tris.length / 10;
      tris.push(ax, ay, az, bx, by, bz, cx, cy, cz, id);
      for (let gz = Math.floor(Math.min(az, bz, cz) / BLOCK); gz <= Math.floor(Math.max(az, bz, cz) / BLOCK); gz++) for (let gx = Math.floor(Math.min(ax, bx, cx) / BLOCK); gx <= Math.floor(Math.max(ax, bx, cx) / BLOCK); gx++) {
        const key = `${gx},${gz}`;
        (byBlock.get(key) ?? byBlock.set(key, []).get(key)).push(t);
      }
    }
  }
  // Blocks with painted work in them, within the piece.
  const blocks = new Map();
  work.forEach((r, i) => {
    const wb = workBoxes[i];
    if (!overlaps(wb, box[0], box[1], box[2], box[3])) return;
    for (let bz = Math.floor(wb[1] / BLOCK); bz <= Math.floor(wb[3] / BLOCK); bz++) for (let bx = Math.floor(wb[0] / BLOCK); bx <= Math.floor(wb[2] / BLOCK); bx++) {
      const x = bx * BLOCK + BLOCK / 2, z = bz * BLOCK + BLOCK / 2;
      if (x >= box[0] && x < box[2] && z >= box[1] && z < box[3]) blocks.set(`${bx},${bz}`, [bx, bz]);
    }
  });
  let found = 0;
  for (const [bx, bz] of blocks.values()) {
    const x0 = bx * BLOCK - MARGIN, z0 = bz * BLOCK - MARGIN, n = Math.ceil((BLOCK + 2 * MARGIN) / CELL), x1 = x0 + n * CELL, z1 = z0 + n * CELL;
    // The surface on top in each cell, as the Fill gaps tool sees it.
    const top = new Float32Array(n * n).fill(-Infinity), what = new Int16Array(n * n).fill(-1);
    for (let gz = Math.floor(z0 / BLOCK); gz <= Math.floor(z1 / BLOCK); gz++) for (let gx = Math.floor(x0 / BLOCK); gx <= Math.floor(x1 / BLOCK); gx++) {
      for (const t of byBlock.get(`${gx},${gz}`) ?? []) {
        const o = t * 10, ax = tris[o], ay = tris[o + 1], az = tris[o + 2], bx2 = tris[o + 3], by = tris[o + 4], bz2 = tris[o + 5], cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8], id = tris[o + 9];
        const lo = Math.min(ax, bx2, cx), hi = Math.max(ax, bx2, cx), lz = Math.min(az, bz2, cz), hz = Math.max(az, bz2, cz);
        if (hi < x0 || lo > x1 || hz < z0 || lz > z1) continue;
        const d = (bx2 - ax) * (cz - az) - (bz2 - az) * (cx - ax);
        const i0 = Math.max(0, Math.floor((lo - x0) / CELL)), i1 = Math.min(n - 1, Math.floor((hi - x0) / CELL));
        const j0 = Math.max(0, Math.floor((lz - z0) / CELL)), j1 = Math.min(n - 1, Math.floor((hz - z0) / CELL));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * CELL, pz = z0 + (j + 0.5) * CELL;
          const u = ((bx2 - px) * (cz - pz) - (bz2 - pz) * (cx - px)) / d, v = ((cx - px) * (az - pz) - (cz - pz) * (ax - px)) / d, w = 1 - u - v;
          if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
          const y = u * ay + v * by + w * cy, c = j * n + i;
          if (y > top[c] + 0.002) { top[c] = y; what[c] = id; }
        }
      }
    }
    const soft = new Uint8Array(n * n), hard = new Uint8Array(n * n);
    for (let c = 0; c < n * n; c++) { if (what[c] < 0) continue; if (SOFT.test(names[what[c]])) soft[c] = 1; else hard[c] = 1; }
    // Where painted work is (within 2.5 m of an outline), on a grid of 50 cm.
    const m = Math.ceil((x1 - x0) / 0.5), near = new Uint8Array(m * m), rr = Math.ceil(NEARWORK / 0.5);
    work.forEach((r, k) => {
      if (!overlaps(workBoxes[k], x0 - NEARWORK, z0 - NEARWORK, x1 + NEARWORK, z1 + NEARWORK)) return;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(l / 0.5));
        for (let s = 0; s <= steps; s++) {
          const cx = Math.floor((a[0] + (b[0] - a[0]) * s / steps - x0) / 0.5), cz = Math.floor((a[1] + (b[1] - a[1]) * s / steps - z0) / 0.5);
          for (let dz = -rr; dz <= rr; dz++) for (let dx = -rr; dx <= rr; dx++) { const p = cx + dx, q = cz + dz; if (p >= 0 && q >= 0 && p < m && q < m) near[q * m + p] = 1; }
        }
      }
    });
    const thick = morph(morph(soft, n, R, true), n, R, false);
    const gap = new Uint8Array(n * n), pocketCell = new Uint8Array(n * n);
    let any = false;
    for (let c = 0; c < n * n; c++) if (soft[c] && !thick[c]) { gap[c] = 1; any = true; }
    // Pockets: soft ground, 30 square meters or less, with hard ground (or none: a building) all round it.
    const seenSoft = new Uint8Array(n * n);
    for (let c0 = 0; c0 < n * n; c0++) {
      if (!soft[c0] || seenSoft[c0]) continue;
      const cells = [c0], stack = [c0];
      seenSoft[c0] = 1;
      let open = false;
      while (stack.length) {
        const c = stack.pop(), i = c % n, j = (c - i) / n;
        if (i < 2 || j < 2 || i >= n - 2 || j >= n - 2 || cells.length * CELL * CELL > POCKET) open = true;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const q = b * n + a;
          if (soft[q] && !seenSoft[q]) { seenSoft[q] = 1; cells.push(q); stack.push(q); }
        }
      }
      if (!open && cells.length >= SPECK) { for (const c of cells) { gap[c] = 1; pocketCell[c] = 1; } any = true; }
    }
    if (!any) continue;
    const seenGap = new Uint8Array(n * n);
    for (let c0 = 0; c0 < n * n; c0++) {
      if (!gap[c0] || seenGap[c0]) continue;
      const comp = [c0], stack = [c0];
      seenGap[c0] = 1;
      while (stack.length) {
        const c = stack.pop(), i = c % n, j = (c - i) / n;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const q = b * n + a;
          if (gap[q] && !seenGap[q]) { seenGap[q] = 1; comp.push(q); stack.push(q); }
        }
      }
      if (comp.length < SPECK) { skipped.small++; continue; }
      // Near painted work, and touching a surface laid down (not the edge of the map's ground).
      let nearWork = false;
      const tally = new Map();
      for (const c of comp) {
        const i = c % n, j = (c - i) / n;
        if (near[Math.floor(j * CELL / 0.5) * m + Math.floor(i * CELL / 0.5)]) nearWork = true;
        // (What lies beside it, from every fifth of its cells: every one of a small gap's, or none of them might be.)
        if (comp.length > 100 && c % 5) continue;
        for (let dj = -NB; dj <= NB; dj += 2) for (let di = -NB; di <= NB; di += 2) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const q = b * n + a;
          if (hard[q] && PAVING.test(names[what[q]])) tally.set(names[what[q]], (tally.get(names[what[q]]) ?? 0) + 1);
        }
      }
      if (!nearWork) { skipped.far++; continue; }
      if (!tally.size) { skipped.unpaved++; continue; }
      const material = [...tally.entries()].sort((p, q) => q[1] - p[1])[0][0];
      // How high it lies: over the highest bare ground it covers (a lawn's few centimeters), and a little.
      let lift = 0.1;
      const step = Math.max(1, Math.floor(comp.length / 300));
      for (let q = 0; q < comp.length; q += step) {
        const c = comp[q], i = c % n, j = (c - i) / n;
        lift = Math.max(lift, Math.min(0.25, top[c] - terrain.heightAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL) + 0.03));
      }
      // The strip, and 30 cm into what lies beside it.
      const set = new Uint8Array(n * n);
      for (const c of comp) set[c] = 1;
      const wide = morph(set, n, TK, false);
      // (30 cm under what is higher than the patch, so it is not seen; a hand's breadth over what is lower, so no hair of ground is left.)
      const wide2 = morph(set, n, 2, false);
      for (let c = 0; c < n * n; c++) {
        if (!wide[c] || set[c] || !hard[c]) continue;
        const i = c % n, j = (c - i) / n;
        if (top[c] - terrain.heightAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL) >= lift - 0.005 || wide2[c]) set[c] = 1;
      }
      let kept = 0;
      for (let c = 0; c < n * n; c++) {
        if (!set[c]) continue;
        const i = c % n, j = (c - i) / n;
        const key = Math.round((x0 + i * CELL) / CELL) * 1048576 + Math.round((z0 + j * CELL) / CELL);
        if (i < BAND || j < BAND || i >= n - BAND || j >= n - BAND || claimed.has(key)) { set[c] = 0; continue; }
        claimed.add(key); kept++;
      }
      if (kept < SPECK) { skipped.taken++; continue; }
      for (const part of trace(set, n, x0, z0)) {
        const rings = part.map((r) => r.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)]));
        const a = Math.abs(rings[0].reduce((t, p, i) => t + p[0] * rings[0][(i + 1) % rings[0].length][1] - rings[0][(i + 1) % rings[0].length][0] * p[1], 0) / 2);
        if (a < SPECK * CELL * CELL) continue;
        area += a; found++;
        made.push({ kind: 'paint', material, rings, lift: +lift.toFixed(3), id: `gap${(tilesOnly ? 'T' : '')}${made.length.toString(36)}${Math.abs(Math.round(rings[0][0][0] * 7 + rings[0][0][1] * 13)).toString(36)}` });
      }
    }
  }
  console.error(`${label}: ${blocks.size} blocks, ${found} gaps`);
  console.error(`  (left: ${skipped.small} too small, ${skipped.far} not near painted work, ${skipped.unpaved} with no pavement beside them, ${skipped.taken} already covered)`);
}

// Downtown, as the game builds it.
const data = {};
for (const k of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green', 'places']) if (existsSync(new URL(`public/data/${k}.json`, root))) data[k] = read(`public/data/${k}.json`);
const hasMetro = existsSync(new URL('public/metro/index.json', root));
console.error('building downtown…');
const city = buildCity({ ...data, edits }, { alone: !hasMetro, outer: hasMetro ? read('public/metro/elevation.json') : null });
if (!tilesOnly) gapsIn(city.builder.finish(), city.terrain, [city.bounds.x0, city.bounds.z0, city.bounds.x1, city.bounds.z1], 'downtown');

// The tiles of the greater city that have painted work in them.
if (hasMetro && !coreOnly) {
  const index = read('public/metro/index.json');
  const core = data.elevation;
  const nx = Math.floor((core.cols - 1) * core.step / 8) + 1, nz = Math.floor((core.rows - 1) * core.step / 8) + 1;
  const shared = metroShared({ index, elevation: read('public/metro/elevation.json'), waterLevel: read('public/metro/water-level.json'), coreLevel: city.terrain.waterLevel, hole: [core.x0, core.z0, core.x0 + (nx - 1) * 8, core.z0 + (nz - 1) * 8], edits });
  for (const t of index.tiles) {
    const box = tileBox(index, t.i, t.j);
    if (!workBoxes.some((b) => overlaps(b, ...box))) continue;
    const path = new URL(`public/metro/${t.file ?? `t${t.i}_${t.j}.json`}`, root);
    if (!existsSync(path)) continue;
    try {
      const tile = buildTile(JSON.parse(readFileSync(path, 'utf8')), t.i, t.j, shared);
      const ground = Object.assign(Object.create(Terrain.prototype), tile.ground);
      gapsIn(tile.parts, ground, box, `tile ${t.i},${t.j}`);
    } catch (err) { console.error(`tile ${t.i},${t.j}: ${String(err?.message ?? err).slice(0, 120)}`); }
  }
}
console.log(`${made.length} gaps found, ${area.toFixed(0)} m² in all`);
const byMat = {};
for (const e of made) byMat[e.material] = (byMat[e.material] ?? 0) + 1;
console.log(byMat);
if (dry) process.exit(0);
writeFileSync(filePath, JSON.stringify([...file.filter((e) => tilesOnly || !String(e.id).startsWith('gap')), ...made]));
console.log(`added to public/data/edits.json (${made.length}); \`npm run bake\` builds them into the code`);
if (bakedGaps) console.log(`(${bakedGaps} patches of an earlier run are baked: \`npm run bake -- --remove 'gap*'\` first, to take them out)`);
