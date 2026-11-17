/**
 * Finds z-fighting: places where two surfaces facing the same way lie within `tol` metres of each other and overlap,
 * so the depth buffer cannot tell which is in front. Samples each triangle on a grid and asks, for each sample, which
 * other triangles' planes pass that close over it.
 *
 *   node scripts/zfight.mjs [buildings|ground|all] [--tile=i_j ...] [--tol=metres (the ground's, 0.05)]
 */
import { readFileSync, existsSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { buildTile, metroShared } from '../src/city/metro.js';
import { Designs, groundOf } from '../src/city/rt/buildings.js';

const args = process.argv.slice(2);
const what = args.find((a) => !a.startsWith('--')) ?? 'all';
const verbose = args.includes('--verbose');
const tolArg = args.find((a) => a.startsWith('--tol='));
const groundTol = tolArg ? +tolArg.slice(6) : 0.05;
const tiles = args.filter((a) => a.startsWith('--tile=')).map((a) => a.slice(7));

/** Triangles from parts: { pos, n, d, mat, box } each, in metres (builder frame: x, y up, z). */
function triangles(parts, keep = () => true) {
  const out = [];
  for (const p of parts) {
    if (!keep(p)) continue;
    const a = p.pos;
    for (let i = 0; i < a.length; i += 9) {
      const A = [a[i], a[i + 1], a[i + 2]], B = [a[i + 3], a[i + 4], a[i + 5]], C = [a[i + 6], a[i + 7], a[i + 8]];
      const u = sub(B, A), v = sub(C, A), n = cross(u, v), L = Math.hypot(...n);
      if (L < 1e-6) continue;
      const nn = [n[0] / L, n[1] / L, n[2] / L];
      out.push({ A, B, C, n: nn, d: dot(nn, A), mat: p.material, area: L / 2,
        box: [Math.min(A[0], B[0], C[0]), Math.min(A[1], B[1], C[1]), Math.min(A[2], B[2], C[2]), Math.max(A[0], B[0], C[0]), Math.max(A[1], B[1], C[1]), Math.max(A[2], B[2], C[2])] });
    }
  }
  return out;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function inside(t, p) {
  // Barycentric, with a little margin inward so shared edges do not count.
  const v0 = sub(t.C, t.A), v1 = sub(t.B, t.A), v2 = sub(p, t.A);
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d02 = dot(v0, v2), d11 = dot(v1, v1), d12 = dot(v1, v2);
  const inv = 1 / (d00 * d11 - d01 * d01), u = (d11 * d02 - d01 * d12) * inv, v = (d00 * d12 - d01 * d02) * inv;
  const e = 1e-3;
  return u > e && v > e && u + v < 1 - e;
}

/** Pairs of materials whose surfaces fight, with the area (m²) and where. */
export function fights(tris, { tol = 0.02, step = 0.25, cell = 2, minArea = 0.05 } = {}) {
  const grid = new Map();
  const k = (i, j, l) => `${i},${j},${l}`;
  tris.forEach((t, id) => {
    const [x0, y0, z0, x1, y1, z1] = t.box;
    const i0 = Math.floor((x0 - tol) / cell), i1 = Math.floor((x1 + tol) / cell), j0 = Math.floor((y0 - tol) / cell), j1 = Math.floor((y1 + tol) / cell), l0 = Math.floor((z0 - tol) / cell), l1 = Math.floor((z1 + tol) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) * (l1 - l0 + 1) > 20000) return;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let l = l0; l <= l1; l++) {
      const key = k(i, j, l);
      let c = grid.get(key); if (!c) grid.set(key, (c = [])); c.push(id);
    }
  });
  const pairs = new Map();
  tris.forEach((t, id) => {
    // Samples on a grid over the triangle.
    const u = sub(t.B, t.A), v = sub(t.C, t.A);
    const nu = Math.max(1, Math.ceil(Math.hypot(...u) / step)), nv = Math.max(1, Math.ceil(Math.hypot(...v) / step));
    if (nu * nv > 40000) return;
    const hit = new Map();
    for (let a = 0; a < nu; a++) for (let b = 0; b < nv; b++) {
      const s = (a + 0.5) / nu, r = (b + 0.5) / nv;
      if (s + r >= 1) continue;
      const p = [t.A[0] + u[0] * s + v[0] * r, t.A[1] + u[1] * s + v[1] * r, t.A[2] + u[2] * s + v[2] * r];
      for (const o of grid.get(k(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell))) ?? []) {
        if (o <= id) continue;
        const q = tris[o];
        if (q.mat === t.mat || dot(q.n, t.n) < 0.97) continue; // (the same material over itself looks the same either way)
        const gap = dot(q.n, p) - q.d;
        if (Math.abs(gap) > tol) continue;
        const pp = [p[0] - q.n[0] * gap, p[1] - q.n[1] * gap, p[2] - q.n[2] * gap];
        if (!inside(q, pp)) continue;
        const h = hit.get(o) ?? { n: 0, gap: 0 };
        h.n++; h.gap = Math.max(h.gap, Math.abs(gap));
        hit.set(o, h);
      }
    }
    const each = t.area / Math.max(1, nu * nv / 2);
    for (const [o, h] of hit) {
      const area = h.n * each;
      const q = tris[o];
      const key = [t.mat, q.mat].sort().join(' / ');
      const r = pairs.get(key) ?? { area: 0, gap: 0, at: [] };
      r.area += area; r.gap = Math.max(r.gap, h.gap);
      if (r.at.length < 3) r.at.push(t.A.map((x) => +x.toFixed(2)));
      pairs.set(key, r);
    }
  });
  return [...pairs].filter(([, r]) => r.area >= minArea).sort((a, b) => b[1].area - a[1].area);
}

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const readM = (p) => JSON.parse(readFileSync(new URL(`../public/metro/${p}`, import.meta.url)));

function report(title, list, limit = 25) {
  console.log(`\n== ${title}: ${list.length} pairs`);
  for (const [k, r] of list.slice(0, limit)) console.log(`  ${r.area.toFixed(1).padStart(8)} m²  gap≤${(r.gap * 100).toFixed(1)}cm  ${k}  e.g. ${JSON.stringify(r.at[0])}`);
}

/** Every building of `entries` ([b, names, near, dir]) on its own, detailed and coarse: the fights in each, by kind. */
function checkBuildings(designs, entries, byKind) {
  for (const [b, names, near, dir] of entries) {
    const detail = designs.detail([[b, names, near, dir]]);
    const kind = b._kind ?? '?';
    for (const [lvl, parts] of [['detail', detail]]) {
      const f = fights(triangles(parts), { step: 0.35 });
      for (const [pair, r] of f) {
        const key = `${pair}`;
        const e = byKind.get(key) ?? { area: 0, gap: 0, count: 0, ids: [] };
        e.area += r.area; e.gap = Math.max(e.gap, r.gap); e.count++; if (e.ids.length < 3) e.ids.push(b.id);
        byKind.set(key, e);
      }
    }
  }
}

const data = { elevation: read('elevation'), water: read('water'), landuse: read('landuse'), land: read('land'), infrastructure: read('infrastructure'), roads: read('roads'), buildings: read('buildings'), lidar: read('lidar'), trees: read('trees'), roofs: read('roofs'), green: read('green') };
const city = buildCity(data);
const sets = [];
sets.push({ name: 'downtown', builder: city.builder, designs: new Designs({ ground: (x, y) => city.terrain.heightAt(x, -y), streetDir: () => null, creative: false }), cells: city.builder.designs?.cells });
if (existsSync(new URL('../public/metro/index.json', import.meta.url))) {
  const index = readM('index.json'), elevation = readM('elevation.json');
  const waterLevel = existsSync(new URL('../public/metro/water-level.json', import.meta.url)) ? readM('water-level.json') : null;
  const shared = metroShared({ index, elevation, waterLevel, coreLevel: city.terrain.waterLevel, hole: city.terrain.drawn });
  for (const name of tiles.length ? tiles : ['6_4', '3_9', '12_6']) {
    const [i, j] = name.split('_').map(Number);
    const t = buildTile(readM(`t${i}_${j}.json`), i, j, shared);
    sets.push({ name: `tile ${name}`, parts: t.parts, designs: new Designs({ ground: groundOf(t.ground), streetDir: () => null, creative: true }), cells: new Map(t.designs ?? []) });
  }
}

for (const s of sets) {
  const parts = s.parts ?? s.builder.finish();
  if (what === 'ground' || what === 'all') {
    const ground = triangles(parts, (p) => !p.lod && !/^(wall:|tree:|M_)/.test(p.material) && !p.material.startsWith('prop:'));
    report(`${s.name} ground (${ground.length} tris)`, fights(ground.filter((t) => t.n[1] > 0.5), { step: 1, cell: 4, tol: groundTol, minArea: 1 }));
  }
  if (what === 'buildings' || what === 'all') {
    const far = triangles(parts, (p) => p.lod === 'far');
    report(`${s.name} coarse buildings (${far.length} tris)`, fights(far, { cell: 3 }));
    const byPair = new Map();
    const entries = [...(s.cells?.values() ?? [])].flat();
    checkBuildings(s.designs, entries, byPair);
    console.log(`\n== ${s.name} detailed buildings (${entries.length}): ${byPair.size} pairs`);
    for (const [k, r] of [...byPair].sort((a, b) => b[1].area - a[1].area).slice(0, 40)) console.log(`  ${r.area.toFixed(1).padStart(8)} m² in ${String(r.count).padStart(4)} bldgs  gap≤${(r.gap * 100).toFixed(1)}cm  ${k}  e.g. ${r.ids.join(', ')}`);
  }
}
