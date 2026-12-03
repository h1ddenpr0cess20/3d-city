/**
 * The parking lots and the paved ground laid by hand in dev mode, made whole: public/data/paving.json (src/city/paving.js).
 *
 *   git show 9441ada:src/city/edits.baked.js > /tmp/fills.js   (the hand-painted fills, before they were taken out)
 *   node --max-old-space-size=12000 scripts/paving.mjs /tmp/fills.js [core 10,5 …]
 *
 * The fills were poured with the paint can and brush, piece by piece, up to whatever was drawn round them then; what
 * they were for is clear (the lots, and downtown the ground from the sidewalks to the buildings, in cement), but they
 * left slivers and pockets of grass between them and against the streets, sidewalks and buildings, and the corners
 * of asphalt the junctions leave sticking out past the curbs were painted over one by one. Here, for downtown and each
 * tile they are in, on a grid of 0.4 m:
 *
 * 1. The fills (paint of a lot's asphalt, the sidewalks' cement or concrete; the latest on top) and what the city now
 *    draws (built as it is, without them) are put side by side.
 * 2. Ground left bare beside the fills is paved as the fill nearest it: a pocket of it shut in by pavement (under
 *    60 m²), and a strip of it narrower than 3.2 m (between two fills, a fill and a street or a sidewalk or a wall).
 *    Grass painted by hand stays grass.
 *    Under and between a highway's carriageways and ramps, where a lot was painted, the cement painted round it is
 *    lot too.
 * 3. The fills are carried a little way under the streets and the buildings they meet, so no seam shows at a curb or
 *    a wall; a lot under the sidewalk it meets.
 * 4. Asphalt of a street outside its width (a junction's corner, a mitre's point) where it is paved round is paved
 *    over, at the height of the pavement over the street.
 * 5. Each is traced as polygons (with their holes), its outline found between the cells (not round them, a staircase)
 *    and smoothed.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCity } from '../src/city/world.js';
import { metroShared, tileBox } from '../src/city/metro.js';
import { Terrain } from '../src/city/terrain.js';
import { widthOf } from '../src/city/ground.js';
import { WALKS, tunnelled } from '../src/city/bridges.js';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(`public/${p}`, root)));
const [fillsPath, ...only] = process.argv.slice(2);
if (!fillsPath) { console.error('usage: node scripts/paving.mjs <fills module> [core i,j …]'); process.exit(1); }

const C = 0.4, PAD = 2;
// How far the outlines are blurred before they are traced (cells): smooth, and a corner rounded by about as much.
const BLUR = 1.25;
// The surfaces painted, each a class (its number in the grid: 1 on): the paved, then the grass and the earth.
const MATS = ['road:sidewalk', 'road:lot', 'road:concrete', 'surface:concrete', 'ground:pavers', 'ground:plaza', 'road:asphalt', 'ground:lawn', 'ground:turf', 'ground:riverbed', 'surface:dirt'];
const WALK = 1, LOT = 2, PAVED = 7;
const isPaved = (c) => c >= 1 && c <= PAVED, isGreen = (c) => c > PAVED;
const FILL_CLASS = Object.fromEntries(MATS.map((m, k) => [m, k + 1]));

// The fills: paint by hand (not the gap patches baked over them, nor paint on a deck or a roof), lowest first.
const fills = (await import(pathToFileURL(fillsPath))).default
  .map((e, order) => ({ e, order }))
  .filter(({ e }) => e.kind === 'paint' && !e.plane && !String(e.id).startsWith('gap') && FILL_CLASS[e.material])
  .map(({ e, order }) => ({ cls: FILL_CLASS[e.material], lift: e.lift ?? 0.165, order, sets: e.parts ?? [e.rings ?? [e.ring]] }))
  .sort((a, b) => a.lift - b.lift || a.order - b.order);
const boxOf = (sets) => {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const rings of sets) for (const [x, z] of rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return [x0, z0, x1, z1];
};
for (const f of fills) f.box = boxOf(f.sets);
const edits = [...(await import(pathToFileURL(new URL('src/city/edits.baked.js', root).pathname))).default,
  ...(existsSync(new URL('public/data/edits.json', root)) ? read('data/edits.json') : [])];

// Downtown's piece and the tiles'.
const core = read('data/elevation.json');
const coreTerrain = new Terrain(core, read('data/water.json'));
const nx = Math.floor((core.cols - 1) * core.step / 8) + 1, nz = Math.floor((core.rows - 1) * core.step / 8) + 1;
const hole = [core.x0, core.z0, core.x0 + (nx - 1) * 8, core.z0 + (nz - 1) * 8];
const hasMetro = existsSync(new URL('public/metro/index.json', root));
const shared = hasMetro ? metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: coreTerrain.waterLevel, hole, edits }) : null;
const regions = [{ key: 'core', box: hole }];
if (shared) {
  const { index } = shared;
  const seen = new Set();
  for (const f of fills) {
    const [x0, z0, x1, z1] = f.box;
    for (let j = Math.floor((z0 - index.z0) / index.tile); j <= Math.floor((z1 - index.z0) / index.tile); j++)
      for (let i = Math.floor((x0 - index.x0) / index.tile); i <= Math.floor((x1 - index.x0) / index.tile); i++) {
        const key = `${i},${j}`;
        if (seen.has(key) || !existsSync(new URL(`public/metro/t${i}_${j}.json`, root))) continue;
        seen.add(key);
        const box = tileBox(index, i, j);
        // (A tile all inside downtown's hole is downtown's.)
        if (box[0] >= hole[0] && box[2] <= hole[2] && box[1] >= hole[1] && box[3] <= hole[3]) continue;
        regions.push({ key, box, i, j });
      }
  }
}

const slice = only.find((o) => /^\d+\/\d+$/.test(o))?.split('/').map(Number);
let nth = 0;
const part = () => !slice || nth++ % slice[1] === slice[0];
const out = existsSync(new URL('public/data/paving.json', root)) && only.length ? read('data/paving.json') : {};
for (const region of regions) {
  // (`tiles`: all but downtown; `a/b`: every b-th of them from the a-th.)
  if (only.length && !only.includes(region.key) && !(only.includes('tiles') && region.key !== 'core' && part(region))) continue;
  const t0 = Date.now();
  out[region.key] = pave(region);
  const k = out[region.key];
  console.log(region.key, Object.entries(k.ground ?? {}).map(([n, ps]) => `${n} ${ps.length}`).join(', '), '| over', Object.entries(k.over ?? {}).map(([n, ps]) => `${n} ${ps.length}`).join(', '), `${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (!k.ground) delete out[region.key];
}
writeFileSync(new URL('public/data/paving.json', root), `${JSON.stringify(out)}\n`);

/** One piece of the city: its polygons. */
function pave({ key, box, i, j }) {
  let data, opts;
  if (key === 'core') {
    data = { elevation: core, water: read('data/water.json'), landuse: read('data/landuse.json'), land: read('data/land.json'), infrastructure: read('data/infrastructure.json'),
      roads: read('data/roads.json'), buildings: read('data/buildings.json'), lidar: read('data/lidar.json'), trees: read('data/trees.json'), roofs: read('data/roofs.json'), green: read('data/green.json'), edits };
    opts = { alone: false };
  } else {
    const d = read(`metro/t${i}_${j}.json`);
    data = { elevation: shared.elevation, water: d.water, landuse: d.landuse, land: d.land, infrastructure: d.infrastructure, roads: d.roads, buildings: d.buildings, green: d.green, places: d.places, edits };
    opts = { tile: { box, key, level: shared.level, surface: shared.surface, hole }, alone: false };
  }
  const { builder, terrain } = buildCity({ ...data, paving: null }, opts);

  // The grid: the piece's box and a little past it (the next piece's paving runs under this one's at the seam).
  const X0 = box[0] - PAD, Z0 = box[1] - PAD, W = Math.ceil((box[2] - box[0] + 2 * PAD) / C), H = Math.ceil((box[3] - box[1] + 2 * PAD) / C), N = W * H;
  const polys = (mask) => trace(mask, W, H).map((rings) => rings.map((ring) => ring.map(([x, y]) => [+(X0 + x * C).toFixed(2), +(Z0 + y * C).toFixed(2)])));
  const mine = new Uint8Array(N);
  for (let n = 0; n < N; n++) {
    const x = X0 + (n % W + 0.5) * C, z = Z0 + (Math.floor(n / W) + 0.5) * C;
    const inHole = x > hole[0] + PAD && x < hole[2] - PAD && z > hole[1] + PAD && z < hole[3] - PAD;
    mine[n] = key === 'core' || !inHole ? 1 : 0;
  }

  // What is drawn now: the top of what lies on the ground, by kind.
  const S_NONE = 0, S_GREEN = 1, S_STREET = 2, S_WALK = 3, S_LOT = 4, S_OTHER = 5, S_BUILDING = 6;
  const kindOf = (m) => /^road:(asphalt|paint)/.test(m) ? S_STREET : /^(road:sidewalk|road:concrete|surface:concrete|ground:plaza|ground:path|ground:stone)$/.test(m) ? S_WALK
    : m === 'road:lot' ? S_LOT : /^(ground:|surface:grass|surface:dirt)/.test(m) && m !== 'ground:pavers' && m !== 'ground:ballast' ? S_GREEN : S_OTHER;
  // (`laid`: how far over the ground the highest layer laid on it is, not the ground itself: a fill poured lower lay
  // under it, and was never seen.)
  const seen = new Uint8Array(N), top = new Float32Array(N).fill(-Infinity), laid = new Float32Array(N);
  for (const p of builder.finish()) {
    if (/^(tree:|prop:|sign:)/.test(p.material)) continue;
    const kind = kindOf(p.material), a = p.pos;
    for (let k = 0; k < a.length; k += 9) {
      const ax = a[k], ay = a[k + 1], az = a[k + 2], bx = a[k + 3], by = a[k + 4], bz = a[k + 5], cx = a[k + 6], cy = a[k + 7], cz = a[k + 8];
      const d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (d >= -1e-9) continue;
      const my = (ay + by + cy) / 3, g = terrain.heightAt((ax + bx + cx) / 3, (az + bz + cz) / 3);
      if (my - g > 1.5 || my - g < -1.5) continue;
      raster([ax, az, bx, bz, cx, cz], (n, x, z) => {
        const u = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / d, v = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / d;
        const y = u * ay + v * by + (1 - u - v) * cy;
        if (y > top[n]) { top[n] = y; seen[n] = kind; }
        const up = y - terrain.heightAt(x, z);
        if (kind !== S_STREET && p.material !== 'road:sidewalk' && up > (/^(ground:turf|ground:riverbed|road:concrete)$/.test(p.material) ? 0.06 : 0.035)) laid[n] = Math.max(laid[n], up);
      });
    }
  }
  for (const b of data.buildings) if (b.rings?.[0]?.length > 2) fillRings(b.rings, (n) => { seen[n] = S_BUILDING; });

  // The fills, the latest over the earlier.
  const fill = new Uint8Array(N), painted = new Uint8Array(N);
  for (const f of fills) {
    if (f.box[2] < X0 || f.box[0] > X0 + W * C || f.box[3] < Z0 || f.box[1] > Z0 + H * C) continue;
    for (const rings of f.sets) if (rings?.[0]?.length > 2) fillRings(rings, (n) => { if (f.lift + 0.005 >= laid[n] || seen[n] === S_BUILDING) { fill[n] = f.cls; painted[n] = 1; } });
  }
  let n0 = 0; for (let n = 0; n < N; n++) if (fill[n]) n0++;
  if (!n0) return {};

  // The paving: the fills of a lot, cement, brick or asphalt.
  const pave = new Uint8Array(N);
  for (let n = 0; n < N; n++) if (isPaved(fill[n])) pave[n] = fill[n];
  // (Where each cell's nearest paving is, and which: from the fills, and from the sidewalks and lots drawn.)
  const sources = new Uint8Array(N);
  for (let n = 0; n < N; n++) sources[n] = pave[n] || (seen[n] === S_WALK ? WALK : seen[n] === S_LOT ? LOT : 0);
  const near = distance(sources, W, H);

  // 2. Bare ground beside them: pockets shut in, and strips too narrow to be a lawn.
  const bare = new Uint8Array(N);
  for (let n = 0; n < N; n++) bare[n] = mine[n] && !fill[n] && (seen[n] === S_GREEN || seen[n] === S_NONE) ? 1 : 0;
  const fromFill = distance(pave, W, H);
  const add = new Uint8Array(N);
  // Pockets: bare ground all round which is pavement, a street or a wall (not the edge, not grass painted as grass).
  const label = new Int32Array(N).fill(-1), queue = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (!bare[s] || label[s] >= 0) continue;
    let head = 0, tail = 0, open = false, touches = false;
    queue[tail++] = s; label[s] = s;
    while (head < tail) {
      const n = queue[head++], x = n % W, y = (n - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) { open = true; continue; }
      for (const m of [n - 1, n + 1, n - W, n + W]) {
        if (bare[m]) { if (label[m] < 0) { label[m] = s; queue[tail++] = m; } continue; }
        if (isGreen(fill[m]) || !mine[m]) open = true;
        if (pave[m]) touches = true;
      }
    }
    if (!open && touches && tail * C * C < 60) for (let q = 0; q < tail; q++) add[queue[q]] = 1;
  }
  // Strips: what an opening of the bare ground by a disc 1.6 m across takes away, near a fill.
  const r = 1.6 / C;
  const inward = distance(Uint8Array.from(bare, (b) => (b ? 0 : 1)), W, H);
  const kept = new Uint8Array(N);
  for (let n = 0; n < N; n++) kept[n] = bare[n] && inward.d[n] > r ? 1 : 0;
  const grown = distance(kept, W, H);
  for (let n = 0; n < N; n++) if (bare[n] && grown.d[n] > r + 0.5 && fromFill.d[n] * C <= 4) add[n] = 1;
  for (let n = 0; n < N; n++) if (add[n] && !pave[n]) pave[n] = near.label[n] || WALK;

  // 2b. Under and between a highway's carriageways and ramps (ground the highway shuts in all but all round), where a
  // lot was painted, the cement painted round it is lot too: it was the ground there before it was painted, and is
  // the lot's (grass painted there stays grass).
  const highway = new Uint8Array(N);
  for (const road of data.roads) {
    if (road.subtype !== 'road' || !(road.line?.length > 1) || !/^(motorway|trunk)$/.test(road.class) || tunnelled(road)) continue;
    const h = widthOf(road) / 2 + 0.3;
    for (let k = 1; k < road.line.length; k++) {
      const [ax, az] = road.line[k - 1], [bx, bz] = road.line[k], l = Math.hypot(bx - ax, bz - az);
      if (l < 1e-6) continue;
      const ox = (-(bz - az) / l) * h, oz = ((bx - ax) / l) * h;
      fillRings([[[ax + ox, az + oz], [bx + ox, bz + oz], [bx - ox, bz - oz], [ax - ox, az - oz]]], (n) => { highway[n] = 1; });
    }
  }
  {
    // (The highway's asphalt as drawn, its shoulders and gores: what of the streets is within 4 m of its lanes.)
    const fromHighway = distance(highway, W, H);
    for (let n = 0; n < N; n++) if (seen[n] === S_STREET && fromHighway.d[n] * C <= 4) highway[n] = 1;
    const open = (n) => mine[n] && !highway[n] && seen[n] !== S_STREET && seen[n] !== S_BUILDING;
    const cement = (c) => c === WALK || c === FILL_CLASS['road:concrete'] || c === FILL_CLASS['surface:concrete'];
    const comp = new Uint8Array(N);
    for (let s0 = 0; s0 < N; s0++) {
      if (comp[s0] || !open(s0)) continue;
      let head = 0, tail = 0, byHighway = 0, byOther = 0, lots = 0;
      queue[tail++] = s0; comp[s0] = 1;
      while (head < tail) {
        const n = queue[head++], x = n % W, y = (n - x) / W;
        if (pave[n] === LOT) lots++;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) { byOther++; continue; }
        for (const m of [n - 1, n + 1, n - W, n + W]) {
          if (open(m)) { if (!comp[m]) { comp[m] = 1; queue[tail++] = m; } continue; }
          if (highway[m]) byHighway++; else byOther++;
        }
      }
      if (byHighway < 0.8 * (byHighway + byOther) || lots < 0.05 * tail) continue;
      for (let q = 0; q < tail; q++) { const n = queue[q]; if (cement(pave[n])) { pave[n] = LOT; fill[n] = LOT; } }
    }
  }

  // 3. Under the streets, the walls and the sidewalks they meet, a little way: no seam at a curb or a wall. (Not a
  // fill's cement over a lot the map draws: under its edge.)
  const reach = distance(pave, W, H);
  for (let n = 0; n < N; n++) {
    if (pave[n] || !mine[n] || reach.d[n] * C > 1.2) continue;
    const s = seen[n], c = reach.label[n];
    if (s === S_STREET || s === S_BUILDING || s === S_OTHER || s === S_WALK || (s === S_LOT && c === LOT)) pave[n] = c;
  }
  // Each material's own: a lot runs on under the paving it meets, and the paving under the grass painted beside it.
  const green = Uint8Array.from(fill, (c) => (isGreen(c) ? c : 0));
  const ground = {};
  const lots = distance(Uint8Array.from(pave, (p) => (p === LOT ? 1 : 0)), W, H), paved = distance(pave, W, H);
  for (let c = 1; c <= MATS.length; c++) {
    const mask = new Uint8Array(N);
    let any = 0;
    for (let n = 0; n < N; n++) {
      const here = isGreen(c) ? green[n] === c : pave[n] === c
        || (c === LOT && pave[n] && lots.d[n] * C <= 0.8)
        || (green[n] && !pave[n] && paved.label[n] === c && paved.d[n] * C <= 0.8);
      if (here && mine[n]) { mask[n] = 1; any++; }
    }
    const traced = any ? polys(mask) : [];
    if (traced.length) ground[MATS[c - 1]] = traced;
  }

  // 4. A street's asphalt past its width where it is paved round: paved over.
  const width = new Uint8Array(N);
  for (const road of data.roads) {
    if (road.subtype !== 'road' || !(road.line?.length > 1) || WALKS.has(road.class) || road.class === 'fill' || tunnelled(road)) continue;
    const h = widthOf(road) / 2 + 0.3;
    for (let k = 1; k < road.line.length; k++) {
      const [ax, az] = road.line[k - 1], [bx, bz] = road.line[k], l = Math.hypot(bx - ax, bz - az);
      if (l < 1e-6) continue;
      const nx_ = (-(bz - az) / l) * h, nz_ = ((bx - ax) / l) * h;
      fillRings([[[ax + nx_, az + nz_], [bx + nx_, bz + nz_], [bx - nx_, bz - nz_], [ax - nx_, az - nz_]]], (n) => { width[n] = 1; });
    }
    for (const [x, z] of road.line) fillRings([Array.from({ length: 12 }, (_, q) => [x + Math.cos(q * Math.PI / 6) * h, z + Math.sin(q * Math.PI / 6) * h])], (n) => { width[n] = 1; });
  }
  const overs = new Uint8Array(N);
  for (let n = 0; n < N; n++) {
    if (!mine[n] || seen[n] !== S_STREET || width[n]) continue;
    const c = pave[n] || (reach.d[n] * C <= 1.5 ? reach.label[n] : 0);
    if (c && c !== 7) overs[n] = c;
  }
  // (Each over the street a cell further, under its asphalt's edge.)
  const g = distance(overs, W, H);
  for (let n = 0; n < N; n++) if (!overs[n] && g.d[n] <= 1.5 && seen[n] === S_STREET && mine[n]) overs[n] = g.label[n];
  const over = {};
  for (let c = 1; c <= PAVED; c++) {
    const mask = Uint8Array.from(overs, (o) => (o === c ? 1 : 0));
    const traced = mask.some((v) => v) ? polys(mask) : [];
    if (traced.length) over[MATS[c - 1]] = traced;
  }
  return { ground, over };

  /** Calls back each cell whose middle is in a triangle [ax, az, bx, bz, cx, cz]. */
  function raster(t, cb) {
    const i0 = Math.max(0, Math.floor((Math.min(t[0], t[2], t[4]) - X0) / C)), i1 = Math.min(W - 1, Math.floor((Math.max(t[0], t[2], t[4]) - X0) / C));
    const j0 = Math.max(0, Math.floor((Math.min(t[1], t[3], t[5]) - Z0) / C)), j1 = Math.min(H - 1, Math.floor((Math.max(t[1], t[3], t[5]) - Z0) / C));
    const [ax, az, bx, bz, cx, cz] = t, d = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    for (let y = j0; y <= j1; y++) for (let x = i0; x <= i1; x++) {
      const px = X0 + (x + 0.5) * C, pz = Z0 + (y + 0.5) * C;
      const u = ((bx - px) * (cz - pz) - (bz - pz) * (cx - px)) / d, v = ((cx - px) * (az - pz) - (cz - pz) * (ax - px)) / d;
      if (u >= -1e-7 && v >= -1e-7 && 1 - u - v >= -1e-7) cb(y * W + x, px, pz);
    }
  }
  /** Calls back each cell whose middle is inside rings (even-odd), by scanlines. */
  function fillRings(rings, cb) {
    let z0 = Infinity, z1 = -Infinity;
    for (const ring of rings) for (const p of ring) { z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    const j0 = Math.max(0, Math.floor((z0 - Z0) / C)), j1 = Math.min(H - 1, Math.floor((z1 - Z0) / C));
    for (let y = j0; y <= j1; y++) {
      const pz = Z0 + (y + 0.5) * C, xs = [];
      for (const ring of rings) for (let k = 0; k < ring.length; k++) {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        if ((a[1] <= pz) !== (b[1] <= pz)) xs.push(a[0] + ((pz - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const x0 = Math.max(0, Math.ceil((xs[q] - X0) / C - 0.5)), x1 = Math.min(W - 1, Math.floor((xs[q + 1] - X0) / C - 0.5));
        for (let x = x0; x <= x1; x++) cb(y * W + x);
      }
    }
  }
}

/**
 * How far each cell is from the nearest cell that is set (in cells, along the 8 ways), and that cell's value: two
 * passes of a chamfer.
 */
function distance(set, W, H) {
  const d = new Float32Array(W * H), label = new Uint8Array(W * H), D = Math.SQRT2;
  for (let n = 0; n < W * H; n++) { d[n] = set[n] ? 0 : 1e9; label[n] = set[n]; }
  const step = (n, m, w) => { if (d[m] + w < d[n]) { d[n] = d[m] + w; label[n] = label[m]; } };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = y * W + x;
    if (x > 0) step(n, n - 1, 1);
    if (y > 0) { step(n, n - W, 1); if (x > 0) step(n, n - W - 1, D); if (x < W - 1) step(n, n - W + 1, D); }
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const n = y * W + x;
    if (x < W - 1) step(n, n + 1, 1);
    if (y < H - 1) { step(n, n + W, 1); if (x < W - 1) step(n, n + W + 1, D); if (x > 0) step(n, n + W - 1, D); }
  }
  return { d, label };
}

/**
 * The outlines of the set cells of a mask, as polygons ([outline, hole, …], rings of [x, y] in cells, a cell's middle
 * at its x + 0.5, y + 0.5): the mask blurred a little and its outline found between the cells' middles (marching
 * squares), so a straight edge at any angle is straight, not a staircase of cells, and then smoothed to within 0.12 m.
 */
function trace(mask, W, H) {
  // (Only the part of the grid round what is set.)
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return [];
  const R = Math.ceil(3 * BLUR);
  x0 = Math.max(0, x0 - R - 1); y0 = Math.max(0, y0 - R - 1); x1 = Math.min(W - 1, x1 + R + 1); y1 = Math.min(H - 1, y1 + R + 1);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  // A Gaussian blur, across then down.
  const kernel = Array.from({ length: 2 * R + 1 }, (_, k) => Math.exp(-((k - R) ** 2) / (2 * BLUR * BLUR)));
  const sum = kernel.reduce((t, k) => t + k, 0);
  for (let k = 0; k < kernel.length; k++) kernel[k] /= sum;
  const across = new Float32Array(w * h), v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let t = 0;
    for (let k = -R; k <= R; k++) { const xx = x + k; if (xx >= 0 && xx < w && mask[(y + y0) * W + xx + x0]) t += kernel[k + R]; }
    across[y * w + x] = t;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let t = 0;
    for (let k = -R; k <= R; k++) { const yy = y + k; if (yy >= 0 && yy < h) t += across[yy * w + x] * kernel[k + R]; }
    v[y * w + x] = t;
  }
  const ISO = 0.5, val = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : v[y * w + x]);
  // Each square between four cells' middles (x, y) to (x + 1, y + 1), corners 0 top left, 1 top right, 2 bottom
  // right, 3 bottom left; its edges 0 top, 1 right, 2 bottom, 3 left, each a number of its own over the grid. A piece of
  // outline across a square runs with what is inside on its left as the grid lies (y down: round an outline clockwise
  // on the screen, its area positive), from the edge it comes in by to the one it goes out by.
  const V = w + 2, id = (x, y, e) => (e === 0 ? ((y + 1) * V + x + 1) * 2 : e === 1 ? ((y + 1) * V + x + 2) * 2 + 1 : e === 2 ? ((y + 2) * V + x + 1) * 2 : ((y + 1) * V + x + 1) * 2 + 1);
  const CX = [0, 1, 1, 0], CY = [0, 0, 1, 1], ENDS = [[0, 1], [1, 2], [3, 2], [0, 3]], SIDES = [[0, 3], [0, 1], [1, 2], [2, 3]];
  const next = new Map(), point = new Map();
  const at = (x, y, e, c) => {
    const [p, q] = ENDS[e], a = c[p], b = c[q], t = Math.min(1, Math.max(0, (ISO - a) / ((b - a) || 1e-9)));
    return [x + CX[p] + (CX[q] - CX[p]) * t + 0.5, y + CY[p] + (CY[q] - CY[p]) * t + 0.5];
  };
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const c = [val(x, y), val(x + 1, y), val(x + 1, y + 1), val(x, y + 1)], ins = c.map((u) => u >= ISO), n = ins.filter(Boolean).length;
    if (n === 0 || n === 4) continue;
    // The pieces: each cutting a corner off (its two edges), or across between a side's two corners in and the others not.
    const pieces = [];
    if (n === 2 && ins[0] === ins[2]) {
      const middle = (c[0] + c[1] + c[2] + c[3]) / 4 >= ISO;
      for (let k = 0; k < 4; k++) if (ins[k] !== middle) pieces.push([...SIDES[k], k]);
    } else if (n === 2) {
      const crossed = [0, 1, 2, 3].filter((e) => ins[ENDS[e][0]] !== ins[ENDS[e][1]]);
      pieces.push([...crossed, ins.indexOf(true)]);
    } else {
      const odd = ins.findIndex((u) => u === (n === 1));
      pieces.push([...SIDES[odd], odd]);
    }
    for (const [e1, e2, k] of pieces) {
      const p = at(x, y, e1, c), q = at(x, y, e2, c), dx = q[0] - p[0], dy = q[1] - p[1];
      const cross = dx * (y + CY[k] + 0.5 - p[1]) - dy * (x + CX[k] + 0.5 - p[0]);
      const [from, to, fp, tp] = (cross > 0) === ins[k] ? [e1, e2, p, q] : [e2, e1, q, p];
      const a = id(x, y, from), b = id(x, y, to);
      next.set(a, b); point.set(a, fp); point.set(b, tp);
    }
  }
  const rings = [];
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    const ring = [];
    let e = start;
    while (next.has(e)) { const [px, py] = point.get(e); ring.push([px + x0, py + y0]); const f = next.get(e); next.delete(e); e = f; }
    if (ring.length > 2) rings.push(ring);
  }
  const area = (r) => { let a = 0; for (let k = 0; k < r.length; k++) { const p = r[k], q = r[(k + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const tol = 0.12 / C;
  const smooth = rings.map((r) => simplify(r, tol)).filter((r) => r.length > 2 && Math.abs(area(r)) * C * C >= 0.5);
  // Outlines run round what is in them one way, holes the other.
  const outer = smooth.filter((r) => area(r) > 0).map((r) => ({ r, a: area(r), holes: [], box: boxOf2(r) }));
  outer.sort((p, q) => p.a - q.a);
  for (const hole of smooth.filter((r) => area(r) < 0)) {
    const [px, py] = hole[0];
    const o = outer.find((o) => px >= o.box[0] && px <= o.box[2] && py >= o.box[1] && py <= o.box[3] && within(o.r, px, py));
    if (o) o.holes.push(hole);
  }
  return outer.map((o) => [o.r, ...o.holes]);
}
function boxOf2(r) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; }
function within(r, x, y) { let c = false; for (let k = 0, l = r.length - 1; k < r.length; l = k++) { const a = r[k], b = r[l]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; }

/** A closed ring with points dropped that lie within `tol` of the line through those kept either side (Douglas–Peucker). */
function simplify(ring, tol) {
  if (ring.length < 5) return ring;
  // Split at the point furthest from the first, and simplify each half as an open line.
  let far = 0, fd = -1;
  for (let k = 1; k < ring.length; k++) { const d = Math.hypot(ring[k][0] - ring[0][0], ring[k][1] - ring[0][1]); if (d > fd) { fd = d; far = k; } }
  const line = (pts) => {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a], [bx, by] = pts[b], l = Math.hypot(bx - ax, by - ay) || 1;
      let worst = -1, wd = tol;
      for (let k = a + 1; k < b; k++) { const d = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / l; if (d > wd) { wd = d; worst = k; } }
      if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
    }
    return pts.filter((_, k) => keep[k]);
  };
  const a = line(ring.slice(0, far + 1)), b = line([...ring.slice(far), ring[0]]);
  return [...a, ...b.slice(1, -1)];
}
