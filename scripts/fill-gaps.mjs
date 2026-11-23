#!/usr/bin/env node
/**
 * Fills the gaps in painted work: the thin strips of bare ground left between a painted patch (the paint can's fills,
 * the brush) and what lies beside it (a street, a pavement, another patch, a building), where the grass shows through.
 *
 *   npm run fill-gaps               work out the gaps and add a patch to public/data/edits.json for each
 *   npm run fill-gaps -- --dry      only say what it would add
 *   npm run fill-gaps -- --width 1  the widest a gap may be, in metres (default 0.9: wider is a lawn, left alone)
 *
 * It works from the data the city is built from (the map's streets and buildings, and every edit in the code and in
 * edits.json), on a grid of 5 cm, a block of the city at a time: a cell is covered by a street, a building or a
 * painted patch; a gap is what is left over where it is narrower than the width, or a pocket of 30 square metres or
 * less shut in on every side, touching a painted patch and one other thing. Each is laid again as a patch of the surface of the one beside it, running 30 cm under what is beside
 * it (a street and a pavement lie over it, so it is not seen), at 10 cm over the ground.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { editData } from '../src/city/edits.js';
import { widthOf } from '../src/city/ground.js';
import { rangesOf, tunnelled } from '../src/city/bridges.js';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const wi = args.indexOf('--width');
const WIDTH = wi >= 0 ? +args[wi + 1] : 0.9;
const CELL = 0.05, BLOCK = 32, MARGIN = 4, TUCK = 0.3, LIFT = 0.1, POCKET = 30;
const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

const baked = (await import('../src/city/edits.baked.js')).default;
const filePath = new URL('public/data/edits.json', root);
const file = existsSync(filePath) ? JSON.parse(readFileSync(filePath, 'utf8')) : [];
const seen = new Set(), edits = [];
for (const e of [...baked, ...file]) { if (e.id && seen.has(e.id)) continue; if (e.id) seen.add(e.id); edits.push(e); }

const roadsRaw = read('public/data/roads.json'), buildingsRaw = read('public/data/buildings.json');
const data = editData({ buildings: buildingsRaw, roads: roadsRaw, lidar: {} }, edits);

const GRASS = /^ground:(lawn|turf)$/;
// The painted patches, in the order they were laid: [{ id, material, rings: [[ring, …], …pieces], box }].
const fills = [], protect = [];
for (const e of edits) {
  if (e.kind !== 'paint' || e.plane) continue;
  const sets = e.parts ?? [e.rings ?? (e.ring ? [e.ring] : null)];
  for (const rings of sets) {
    if (!rings?.[0] || rings[0].length < 3) continue;
    const xs = rings[0].map((p) => p[0]), zs = rings[0].map((p) => p[1]);
    const item = { id: e.id, material: e.material, rings, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] };
    (GRASS.test(e.material) ? protect : fills).push(item);
  }
}
// The streets (and paths) as strips, and the buildings' footprints.
const strips = [];
for (const r of data.roads) {
  if (r.subtype !== 'road' || !r.line || r.line.length < 2 || r.subclass === 'crosswalk' || tunnelled(r) || rangesOf(r).length) continue;
  const half = widthOf(r) / 2;
  for (let i = 1; i < r.line.length; i++) {
    const [ax, az] = r.line[i - 1], [bx, bz] = r.line[i], l = Math.hypot(bx - ax, bz - az);
    if (l < 0.05) continue;
    const nx = -(bz - az) / l * half, nz = (bx - ax) / l * half;
    strips.push({ ring: [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]], box: [Math.min(ax, bx) - half, Math.min(az, bz) - half, Math.max(ax, bx) + half, Math.max(az, bz) + half] });
  }
}
const footprints = [];
for (const b of data.buildings) for (const ring of b.rings ?? []) {
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  footprints.push({ ring, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] });
  break;
}

// Which blocks have painted work in them.
const blocks = new Map();
for (const f of fills) for (let bz = Math.floor(f.box[1] / BLOCK); bz <= Math.floor(f.box[3] / BLOCK); bz++) for (let bx = Math.floor(f.box[0] / BLOCK); bx <= Math.floor(f.box[2] / BLOCK); bx++) blocks.set(`${bx},${bz}`, [bx, bz]);
const overlaps = (b, x0, z0, x1, z1) => b[2] >= x0 && b[0] <= x1 && b[3] >= z0 && b[1] <= z1;

/** Marks the cells within a polygon (its rings, even-odd) of `grid` with `value`. */
function scan(grid, n, x0, z0, rings, value) {
  const rows = new Map();
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a[1] === b[1]) continue;
    const [lo, hi] = a[1] < b[1] ? [a, b] : [b, a];
    const j0 = Math.max(0, Math.ceil((lo[1] - z0) / CELL - 0.5)), j1 = Math.min(n - 1, Math.floor((hi[1] - z0) / CELL - 0.5));
    for (let j = j0; j <= j1; j++) {
      const z = z0 + (j + 0.5) * CELL, t = (z - lo[1]) / (hi[1] - lo[1]);
      if (t < 0 || t >= 1) continue;
      const x = lo[0] + (hi[0] - lo[0]) * t;
      (rows.get(j) ?? rows.set(j, []).get(j)).push(x);
    }
  }
  for (const [j, xs] of rows) {
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / CELL - 0.5)), i1 = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / CELL - 0.5));
      for (let i = i0; i <= i1; i++) grid[j * n + i] = value;
    }
  }
}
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
/** A closed ring with the points within `tol` of a line through its neighbours taken out. */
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
let done = 0, area = 0;
const R = Math.max(1, Math.round(WIDTH / 2 / CELL)), BAND = R + 3, NEAR = Math.round(0.2 / CELL), TK = Math.round(TUCK / CELL);
for (const [bx, bz] of blocks.values()) {
  const x0 = bx * BLOCK - MARGIN, z0 = bz * BLOCK - MARGIN, n = Math.ceil((BLOCK + 2 * MARGIN) / CELL), x1 = x0 + n * CELL, z1 = z0 + n * CELL;
  // What covers each cell: 0 nothing, 1 + the patch's index, -1 a street, -2 a building, -3 a lawn painted.
  const grid = new Int32Array(n * n);
  for (const f of protect) if (overlaps(f.box, x0, z0, x1, z1)) scan(grid, n, x0, z0, f.rings, -3);
  for (const s of strips) if (overlaps(s.box, x0, z0, x1, z1)) scan(grid, n, x0, z0, [s.ring], -1);
  for (const b of footprints) if (overlaps(b.box, x0, z0, x1, z1)) scan(grid, n, x0, z0, [b.ring], -2);
  fills.forEach((f, k) => { if (overlaps(f.box, x0, z0, x1, z1)) scan(grid, n, x0, z0, f.rings, k + 1); });
  const open = new Uint8Array(n * n);
  for (let c = 0; c < n * n; c++) open[c] = grid[c] === 0 ? 1 : 0;
  const thick = morph(morph(open, n, R, true), n, R, false);
  const thin = new Uint8Array(n * n);
  let any = false;
  for (let c = 0; c < n * n; c++) if (open[c] && !thick[c]) { thin[c] = 1; any = true; }
  // Pockets: a bare patch no more than POCKET square metres, shut in by streets, buildings and patches all round.
  const seenOpen = new Uint8Array(n * n), pocketCell = new Uint8Array(n * n);
  for (let c0 = 0; c0 < n * n; c0++) {
    if (!open[c0] || seenOpen[c0]) continue;
    const cells = [c0], stack = [c0];
    seenOpen[c0] = 1;
    let edge = false;
    while (stack.length) {
      const c = stack.pop(), i = c % n, j = (c - i) / n;
      if (i < 2 || j < 2 || i >= n - 2 || j >= n - 2) edge = true;
      if (cells.length * CELL * CELL > POCKET) edge = true;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a;
        if (open[q] && !seenOpen[q]) { seenOpen[q] = 1; cells.push(q); stack.push(q); }
      }
    }
    if (!edge && cells.length * CELL * CELL >= 0.2) { for (const c of cells) { thin[c] = 1; pocketCell[c] = 1; } any = true; }
  }
  if (!any) continue;
  // Each strip (joined across the diagonals): the patches and other things it touches.
  const seenCell = new Uint8Array(n * n);
  for (let c0 = 0; c0 < n * n; c0++) {
    if (!thin[c0] || seenCell[c0]) continue;
    const comp = [c0], stack = [c0];
    seenCell[c0] = 1;
    while (stack.length) {
      const c = stack.pop(), i = c % n, j = (c - i) / n;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a;
        if (thin[q] && !seenCell[q]) { seenCell[q] = 1; comp.push(q); stack.push(q); }
      }
    }
    if (comp.length < 40) continue;
    const owners = new Set(), tally = new Map();
    // (A pocket is looked round for patches a metre off, a strip a few centimetres: a pocket may be shut in by a pavement's strips with the patch beyond.)
    const pocket = comp.some((c) => pocketCell[c]), reach = pocket ? Math.round(1 / CELL) : NEAR, stepN = Math.max(1, reach >> 2);
    for (const c of comp) {
      const i = c % n, j = (c - i) / n;
      if (pocket && c % 3) continue;
      for (let dj = -reach; dj <= reach; dj += stepN) for (let di = -reach; di <= reach; di += stepN) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const v = grid[b * n + a];
        if (v !== 0) owners.add(v < 0 ? v : -100 - 0);
        if (v > 0) tally.set(v - 1, (tally.get(v - 1) ?? 0) + 1);
      }
    }
    // Between a patch and something else (a street, a building, another patch), and not by a lawn painted.
    if (!tally.size || owners.has(-3)) continue;
    const kinds = new Set([...tally.keys()]);
    if (!(owners.size >= 2 || kinds.size >= 2)) continue;
    // Its material: the one most patches beside it are.
    const byMat = new Map();
    for (const [k, v] of tally) byMat.set(fills[k].material, (byMat.get(fills[k].material) ?? 0) + v);
    const material = [...byMat.entries()].sort((p, q) => q[1] - p[1])[0][0];
    // The strip and 30 cm of what is beside it.
    const set = new Uint8Array(n * n);
    for (const c of comp) set[c] = 1;
    const wide = morph(set, n, TK, false);
    for (let c = 0; c < n * n; c++) if (wide[c] && !set[c] && grid[c] !== 0 && grid[c] !== -3) set[c] = 1;
    // (Its cells near the edge of this block are left to the block beside, which sees them whole.)
    let kept = 0;
    for (let c = 0; c < n * n; c++) {
      if (!set[c]) continue;
      const i = c % n, j = (c - i) / n;
      const gi = Math.round((x0 + i * CELL) / CELL), gj = Math.round((z0 + j * CELL) / CELL), key = gi * 1048576 + gj;
      if (i < BAND || j < BAND || i >= n - BAND || j >= n - BAND || claimed.has(key)) { set[c] = 0; continue; }
      claimed.add(key); kept++;
    }
    if (kept < 40) continue;
    for (const part of trace(set, n, x0, z0)) {
      const rings = part.map((r) => r.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)]));
      const a = Math.abs(rings[0].reduce((s, p, i) => s + p[0] * rings[0][(i + 1) % rings[0].length][1] - rings[0][(i + 1) % rings[0].length][0] * p[1], 0) / 2);
      if (a < 0.05) continue;
      area += a;
      made.push({ kind: 'paint', material, rings, lift: LIFT, id: `gap${made.length.toString(36)}${Math.abs(Math.round(rings[0][0][0] * 7 + rings[0][0][1] * 13)).toString(36)}` });
    }
  }
  if (++done % 100 === 0) console.error(`${done}/${blocks.size} blocks, ${made.length} patches`);
}
console.log(`${blocks.size} blocks with painted work; ${made.length} gaps found, ${area.toFixed(0)} m² in all`);
const byMat = {};
for (const e of made) byMat[e.material] = (byMat[e.material] ?? 0) + 1;
console.log(byMat);
if (dry) process.exit(0);
const keep = file.filter((e) => !String(e.id).startsWith('gap'));
writeFileSync(filePath, JSON.stringify([...keep, ...made]));
console.log(`added to public/data/edits.json (${made.length}); \`npm run bake\` builds them into the code`);
