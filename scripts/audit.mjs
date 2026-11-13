/**
 * Rolls a ball along every street and every path of the map, as a player would, and lists where it sticks or falls
 * through, with what is there: a tree or a lamp in the way, a building, a step up (how high), a hole.
 *
 *     node scripts/audit.mjs                 # downtown and a spread of the greater city's tiles
 *     node scripts/audit.mjs core 7,4 5,9    # just these ('core' is downtown; i,j a tile)
 *     node scripts/audit.mjs all             # every tile (slow)
 *     node scripts/audit.mjs junctions core  # every junction instead: in along each street that meets there, out along each other
 *     node scripts/audit.mjs across core     # onto every street from the ground beside it, every 60 m, from each side
 *
 * Writes .cache/audit.json with every problem found.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { buildTile, metroShared, tileBox } from '../src/city/metro.js';
import { cityWorld } from '../src/city/scene.js';
import { sampleLine } from '../src/city/geometry.js';
import { WALKS, tunnelled } from '../src/city/bridges.js';
import { createBall, placeBall, stepBall, World, Worlds } from 'madness-engine/physics';

const read = (p) => JSON.parse(readFileSync(new URL(`../public/${p}`, import.meta.url)));
const CORE = ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green'];
const core = read('data/elevation.json');
const nx = Math.floor((core.cols - 1) * core.step / 8) + 1, nz = Math.floor((core.rows - 1) * core.step / 8) + 1;
const hole = [core.x0, core.z0, core.x0 + (nx - 1) * 8, core.z0 + (nz - 1) * 8];
const bounds = { x0: hole[0], z0: hole[1], x1: hole[2], z1: hole[3] };
const hasMetro = existsSync(new URL('../public/metro/index.json', import.meta.url));
const shared = hasMetro ? metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole }) : null;

let args = process.argv.slice(2);
const JUNCTIONS = args[0] === 'junctions', ACROSS = args[0] === 'across';
if (JUNCTIONS || ACROSS) args = args.slice(1);
if (!args.length) args = ['core', '7,4', '6,7', '8,6', '4,5', '3,3', '9,8', '5,9'];
if (args[0] === 'all') args = ['core', ...shared.index.tiles.map((t) => `${t.i},${t.j}`)];

// Built pieces, kept while a neighbour may want them.
const built = new Map();
function piece(key) {
  if (built.has(key)) return built.get(key);
  let out = null;
  if (key === 'core') {
    const city = buildCity(Object.fromEntries(CORE.map((n) => [n, read(`data/${n}.json`)])), { alone: !hasMetro, outer: hasMetro ? read('metro/elevation.json') : null });
    out = { roads: read('data/roads.json'), world: cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks, true), trunks: city.builder.trunks, solid: city.builder.solid, ground: (x, z) => city.terrain.heightAt(x, z) };
  } else {
    const [i, j] = key.split(',').map(Number);
    if (!existsSync(new URL(`../public/metro/t${i}_${j}.json`, import.meta.url))) { built.set(key, null); return null; }
    const data = read(`metro/t${i}_${j}.json`);
    const t = buildTile(data, i, j, shared);
    const G = t.ground;
    const ground = (x, z) => {
      const fx = Math.max(0, Math.min(G.nx - 1.001, (x - G.x0) / G.cell)), fz = Math.max(0, Math.min(G.nz - 1.001, (z - G.z0) / G.cell));
      const a = Math.floor(fx), b = Math.floor(fz), tx = fx - a, tz = fz - b, h = G.h, n = G.nx;
      return (h[b * n + a] * (1 - tx) + h[b * n + a + 1] * tx) * (1 - tz) + (h[(b + 1) * n + a] * (1 - tx) + h[(b + 1) * n + a + 1] * tx) * tz;
    };
    out = { roads: data.roads, world: cityWorld(World, t.solid, bounds, t.trunks, t.reach), trunks: t.trunks, solid: t.solid, ground, box: t.box };
  }
  built.set(key, out);
  return out;
}
const neighbours = (key) => {
  if (key === 'core' || !shared) return key === 'core' && shared ? shared.index.tiles.filter((t) => { const [x0, z0, x1, z1] = tileBox(shared.index, t.i, t.j); return x1 > hole[0] - 10 && x0 < hole[2] + 10 && z1 > hole[1] - 10 && z0 < hole[3] + 10; }).map((t) => `${t.i},${t.j}`) : [];
  const [i, j] = key.split(',').map(Number), out = ['core'];
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (di || dj) out.push(`${i + di},${j + dj}`);
  return out;
};

/** What is in the ball's way at (x, z) metres, ball bottom at y: the highest solid within 2.5 m over it, and how far up that is. */
function blocker(p, x, z, y) {
  const near = p.trunks.reduce((m, [tx, tz, tr]) => Math.min(m, Math.hypot(tx - x, tz - z) - tr), Infinity);
  let step = 0;
  const S = p.solid;
  for (let k = 0; k < S.length; k += 9) {
    const cx = (S[k] + S[k + 3] + S[k + 6]) / 3, cz = (S[k + 2] + S[k + 5] + S[k + 8]) / 3;
    if (Math.abs(cx - x) > 4 || Math.abs(cz - z) > 4) continue;
    const top = Math.max(S[k + 1], S[k + 4], S[k + 7]);
    if (top > y + 0.05 && top < y + 6) step = Math.max(step, top - y);
  }
  if (near < 1.8) return `trunk ${near.toFixed(1)}m`;
  if (step > 4) return `wall ${step.toFixed(1)}m`;
  if (step > 0.3) return `step ${step.toFixed(2)}m`;
  return 'unclear';
}

/**
 * Every junction of a piece: where two or more streets (or ramps, or highways) end at one point. For each street in,
 * the ball starts 14 m out along it and is steered to the junction and on 14 m out along each other street; a way
 * through that it cannot make is a blocked turn. Returns the junctions with blocked turns.
 */
function junctions(p, worlds) {
  const DRIVE = (r) => r.subtype === 'road' && !WALKS.has(r.class) && !tunnelled(r) && r.line.length >= 2;
  const nodes = new Map();
  for (const r of p.roads) {
    if (!DRIVE(r)) continue;
    for (const end of [0, 1]) {
      const line = end ? [...r.line].reverse() : r.line;
      const [x, z] = line[0], k = `${Math.round(x * 2)},${Math.round(z * 2)}`;
      // The arm: 14 m out along the street from the junction (or its far end, if it is shorter).
      const pts = sampleLine(line, 2);
      let run = 0, arm = pts[pts.length - 1];
      for (let i = 1; i < pts.length; i++) { run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (run >= 14) { arm = pts[i]; break; } }
      if (run < 6) continue;
      if (!nodes.has(k)) nodes.set(k, { x, z, arms: [] });
      nodes.get(k).arms.push({ r, arm, up: ['motorway', 'trunk'].includes(r.class) || JSON.stringify(r.flags ?? '').includes('is_bridge') || (r.level ?? []).some?.((l) => l.value > 0) });
    }
  }
  const out = [];
  let tried = 0;
  for (const n of nodes.values()) {
    if (n.arms.length < 2 || n.arms.every((a) => a.r.ctx) || (p.box && (n.x < p.box[0] || n.x > p.box[2] || n.z < p.box[1] || n.z > p.box[3]))) continue;
    const blocked = [];
    for (const a of n.arms) for (const b of n.arms) {
      if (a === b) continue;
      tried++;
      const ball = createBall({ r: 0.36 });
      const [sx, sz] = a.arm;
      placeBall(ball, (sx - bounds.x0) / 4, p.ground(sx, sz) / 4 + (a.up ? 8 : 0.6), (sz - bounds.z0) / 4);
      for (let k = 0; k < 40; k++) { worlds.settle(); stepBall(ball, worlds, 0, 0, 1 / 60, {}); }
      const goals = [[n.x, n.z], b.arm];
      let g = 0, ok = false;
      for (let k = 0; k < 600; k++) {
        const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0;
        const [tx, tz] = goals[g], d = Math.hypot(tx - mx, tz - mz);
        if (d < (g ? 3.5 : 4)) { if (g) { ok = true; break; } g = 1; continue; }
        worlds.settle();
        stepBall(ball, worlds, (tx - mx) / d, (tz - mz) / d, 1 / 60, { topSpeed: 5 });
        if (ball.y * 4 < p.ground(mx, mz) - 3) break;
      }
      if (!ok) {
        const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0;
        blocked.push({ from: a.r.name ?? a.r.class, to: b.r.name ?? b.r.class, at: [Math.round(mx), Math.round(mz)], why: ball.y * 4 < p.ground(mx, mz) - 3 ? 'fell' : blocker(p, mx, mz, ball.y * 4 - 1.44) });
      }
    }
    if (blocked.length) out.push({ where: p.key, at: [Math.round(n.x), Math.round(n.z)], arms: n.arms.map((a) => `${a.r.name ?? ''} (${a.r.class}${a.r.subclass ? '/' + a.r.subclass : ''})`.trim()), blocked });
  }
  return { out, tried };
}

/**
 * Onto every street from the ground beside it: every 60 m, from 14 m out on each side, the ball is steered to the
 * street's middle. One that cannot get there (a wall, a deck it cannot climb) is a place walled off. Starts that
 * are themselves shut in (inside a building, among other roads' walls) are not counted.
 */
function across(p, worlds) {
  const out = [];
  let tried = 0;
  for (const r of p.roads) {
    if (r.ctx || r.subtype !== 'road' || WALKS.has(r.class) || tunnelled(r) || r.line.length < 2) continue;
    const pts = sampleLine(r.line, 2);
    for (let i = 5; i + 5 < pts.length; i += 30) {
      const [x, z] = pts[i], [ax, az] = pts[i - 1], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az) || 1;
      if (p.box && (x < p.box[0] || x > p.box[2] || z < p.box[1] || z > p.box[3])) continue;
      const nx = -(bz - az) / l, nz = (bx - ax) / l;
      for (const side of [1, -1]) {
        const sx = x + nx * side * 14, sz = z + nz * side * 14;
        const ball = createBall({ r: 0.36 });
        placeBall(ball, (sx - bounds.x0) / 4, p.ground(sx, sz) / 4 + 0.6, (sz - bounds.z0) / 4);
        for (let k = 0; k < 40; k++) { worlds.settle(); stepBall(ball, worlds, 0, 0, 1 / 60, {}); }
        // Shut in where it starts (under a deck, in a building): not this street's doing.
        if (Math.abs(ball.y * 4 - 1.44 - p.ground(sx, sz)) > 1.2) continue;
        let ok = false, moved = 0;
        for (let k = 0; k < 420; k++) {
          const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0, d = Math.hypot(x - mx, z - mz);
          if (d < 2.5) { ok = true; break; }
          worlds.settle();
          stepBall(ball, worlds, (x - mx) / d, (z - mz) / d, 1 / 60, { topSpeed: 5 });
          if (k === 60) moved = Math.hypot(mx - sx, mz - sz);
        }
        if (moved < 1) continue;
        tried++;
        if (ok) continue;
        const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0;
        out.push({ where: p.key, road: `${r.class}${r.subclass ? '/' + r.subclass : ''}`, name: r.name ?? '', at: [Math.round(x), Math.round(z)], ball: [Math.round(mx), Math.round(mz)], why: blocker(p, mx, mz, ball.y * 4 - 1.44) });
      }
    }
  }
  return { out, tried };
}

const problems = [];
for (const key of args) {
  const p = piece(key);
  if (!p) continue;
  p.key = key;
  if (ACROSS) {
    const worlds = new Worlds();
    worlds.add(p.world);
    for (const n of neighbours(key)) { const q = piece(n); if (q) worlds.add(q.world); }
    const { out, tried } = across(p, worlds);
    problems.push(...out);
    const by = {};
    for (const o of out) { const k = `${o.road.split('/')[0]} ${o.why.split(' ')[0]}`; by[k] = (by[k] ?? 0) + 1; }
    console.log(`${key}: ${tried} tries onto a street, ${out.length} walled off`, JSON.stringify(by));
    for (const k of [...built.keys()]) if (k !== 'core' && !args.slice(args.indexOf(key) + 1).some((a) => a === k || neighbours(a).includes(k))) built.delete(k);
    continue;
  }
  if (JUNCTIONS) {
    const worlds = new Worlds();
    worlds.add(p.world);
    for (const n of neighbours(key)) { const q = piece(n); if (q) worlds.add(q.world); }
    const { out, tried } = junctions(p, worlds);
    problems.push(...out);
    const by = {};
    for (const j of out) for (const b of j.blocked) { const k = b.why.split(' ')[0]; by[k] = (by[k] ?? 0) + 1; }
    console.log(`${key}: ${tried} turns tried, ${out.length} junctions with a blocked turn`, JSON.stringify(by));
    for (const k of [...built.keys()]) if (k !== 'core' && !args.slice(args.indexOf(key) + 1).some((a) => a === k || neighbours(a).includes(k))) built.delete(k);
    continue;
  }
  const worlds = new Worlds();
  worlds.add(p.world);
  for (const n of neighbours(key)) { const q = piece(n); if (q) worlds.add(q.world); }
  let tried = 0;
  const here = [];
  for (const r of p.roads) {
    if (r.ctx || r.subtype !== 'road' || tunnelled(r) || r.line.length < 2 || r.class === 'steps') continue;
    const pts = sampleLine(r.line, 2);
    let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (len < 20) continue;
    const ball = createBall({ r: 0.36 });
    const [x0, z0] = pts[1];
    // A highway, a bridge or a road up a level starts dropped from high, onto its deck; any other on its ground.
    const up = ['motorway', 'trunk'].includes(r.class) || JSON.stringify(r.flags ?? '').includes('is_bridge') || (r.level ?? []).some?.((l) => l.value > 0);
    placeBall(ball, (x0 - bounds.x0) / 4, p.ground(x0, z0) / 4 + (up ? 8 : 0.6), (z0 - bounds.z0) / 4);
    for (let k = 0; k < 40; k++) { worlds.settle(); stepBall(ball, worlds, 0, 0, 1 / 60, {}); }
    let idx = 1, lastProg = 0, best = 1, problem = null;
    const steps = Math.min(5000, Math.ceil(len / 2 * 60 / 8) + 300);
    for (let k = 0; k < steps; k++) {
      const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0;
      for (let n = idx; n < Math.min(pts.length, idx + 20); n++) if ((pts[n][0] - mx) ** 2 + (pts[n][1] - mz) ** 2 < (pts[idx][0] - mx) ** 2 + (pts[idx][1] - mz) ** 2) idx = n;
      if (idx > best) { best = idx; lastProg = k; }
      if (idx >= pts.length - 3) break;
      const [tx, tz] = pts[Math.min(pts.length - 1, idx + 4)];
      const dx = tx - mx, dz = tz - mz, l = Math.hypot(dx, dz) || 1;
      worlds.settle();
      stepBall(ball, worlds, dx / l, dz / l, 1 / 60, { topSpeed: 6 });
      const off = Math.hypot(pts[idx][0] - mx, pts[idx][1] - mz);
      const g = p.ground(mx, mz);
      if (ball.y * 4 < g - 3 && off < 8) { problem = 'fell'; break; }
      if (off > 25) { problem = 'lost'; break; }
      if (k - lastProg > 180) { problem = 'stuck'; break; }
    }
    tried++;
    if (!problem) continue;
    const mx = ball.x * 4 + bounds.x0, mz = ball.z * 4 + bounds.z0, y = ball.y * 4 - 1.44;
    here.push({ where: key, problem, why: problem === 'stuck' ? blocker(p, mx, mz, y) : '', road: `${r.class}${r.subclass ? '/' + r.subclass : ''}`, walk: WALKS.has(r.class), name: r.name ?? '', at: [Math.round(mx), Math.round(mz)], y: +y.toFixed(1), ground: +p.ground(mx, mz).toFixed(1) });
  }
  problems.push(...here);
  const by = {};
  for (const o of here) { const k = `${o.walk ? 'path' : 'road'} ${o.problem}${o.why ? ' (' + o.why.split(' ')[0] + ')' : ''}`; by[k] = (by[k] ?? 0) + 1; }
  console.log(`${key}: ${tried} rolled, ${here.length} problems`, JSON.stringify(by));
  // Let go of what no later piece needs.
  for (const k of [...built.keys()]) if (k !== 'core' && !args.slice(args.indexOf(key) + 1).some((a) => a === k || neighbours(a).includes(k))) built.delete(k);
}
const out = process.env.AUDIT_OUT ?? new URL(JUNCTIONS ? '../.cache/junctions.json' : ACROSS ? '../.cache/across.json' : '../.cache/audit.json', import.meta.url);
mkdirSync(new URL('../.cache/', import.meta.url), { recursive: true });
writeFileSync(out, JSON.stringify(problems, null, 1));
const by = {};
if (JUNCTIONS) for (const j of problems) for (const b of j.blocked) { const k = b.why.split(' ')[0]; by[k] = (by[k] ?? 0) + 1; }
else if (ACROSS) for (const o of problems) { const k = `${o.road.split('/')[0]} ${o.why.split(' ')[0]}`; by[k] = (by[k] ?? 0) + 1; }
else for (const o of problems) { const k = `${o.walk ? 'path' : 'road'} ${o.problem}${o.why ? ' (' + o.why.split(' ')[0] + ')' : ''}`; by[k] = (by[k] ?? 0) + 1; }
console.log('all:', problems.length, JUNCTIONS ? 'junctions with a blocked turn' : ACROSS ? 'walled off' : '', JSON.stringify(by));
