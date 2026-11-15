#!/usr/bin/env node
/**
 * Ramps that are walled off: a ball is rolled along each freeway ramp (the map's `link` roads) from one end to the
 * other, steered at the next point of its centreline. Where it stops short of the point for a couple of seconds it
 * is blocked: prints where, how far along the ramp, and how high the deck is there.
 *
 *     node scripts/audit-ramps.mjs [all]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createBall, placeBall, stepBall, World } from 'madness-engine/physics';
import { buildCity } from '../src/city/world.js';
import { metroShared, tileBox } from '../src/city/metro.js';
import { cityWorld } from '../src/city/scene.js';
import { probes } from '../src/city/ground.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../public/${path}`, import.meta.url)));
const S = 4;
const isRamp = (r) => r.subtype === 'road' && !r.ctx && (r.subclass === 'link' || /_link$/.test(r.class)) && ['motorway', 'trunk', 'motorway_link', 'trunk_link', 'primary_link'].includes(r.class);

const distSeg = (x, z, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
};

/** Rolls a ball along each ramp of `city`; returns [{ name, at, along, of, deck }] for the ones that stop. */
export function blocked(city, roads, walls = []) {
  const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);
  const { terrain } = city, decks = city.bridges.decks ?? new Map();
  const out = [];
  for (const road of roads.filter(isRamp)) {
    const p = decks.get(road);
    const pts = p ? p.pts : road.line;
    const yAt = (i, x, z) => (p ? p.y[i] : terrain.heightAt(x, z));
    if (pts.length < 3) continue;
    const ball = createBall();
    let [x, z] = pts[0];
    placeBall(ball, (x - city.bounds.x0) / S, yAt(0, x, z) / S + 0.6, (z - city.bounds.z0) / S);
    for (let k = 0; k < 30; k++) stepBall(ball, world, 0, 0, 1 / 60, {});
    let target = 1, stuck = 0, last = Infinity, travelled = 0;
    for (let step = 0; step < 60 * 90 && target < pts.length; step++) {
      const bx = ball.x * S + city.bounds.x0, bz = ball.z * S + city.bounds.z0;
      const [tx, tz] = pts[target], d = Math.hypot(tx - bx, tz - bz);
      if (d < 3) { target++; stuck = 0; last = Infinity; continue; }
      stepBall(ball, world, (tx - bx) / d, (tz - bz) / d, 1 / 60, { topSpeed: 12 });
      if (step % 30 === 0) {
        if (d > last - 0.5) stuck++; else stuck = 0;
        last = d;
        if (stuck >= 3) {
          // The walls (collidable, drawn or not) within two metres of it, by what they are.
          const near = walls.filter((w) => w.collide && w.a && w.b && distSeg(bx, bz, w.a[0], w.a[2], w.b[0], w.b[2]) < 2.2).map((w) => `${w.kind}${w.road === road ? '(own)' : `(${w.road?.name ?? w.road?.class})`}`);
          // Any steep triangle of the ground's solids close to the ball (a bank, a wall, a post, a building's foot).
          const sol = city.builder.solid; let steep = 0, ex = null;
          for (let q = 0; q + 8 < sol.length; q += 9) {
            const ux = sol[q + 3] - sol[q], uy = sol[q + 4] - sol[q + 1], uz = sol[q + 5] - sol[q + 2], vx = sol[q + 6] - sol[q], vy = sol[q + 7] - sol[q + 1], vz = sol[q + 8] - sol[q + 2];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz) || 1;
            if (Math.abs(ny / nl) > 0.75) continue;
            const cx = (sol[q] + sol[q + 3] + sol[q + 6]) / 3, cy = (sol[q + 1] + sol[q + 4] + sol[q + 7]) / 3, cz = (sol[q + 2] + sol[q + 5] + sol[q + 8]) / 3;
            const d = Math.hypot(cx - bx, cz - bz);
            if (d < 2.5 && Math.abs(cy - ball.y * S) < 3) { steep++; if (!ex || d < ex.d) ex = { d: +d.toFixed(1), top: +Math.max(sol[q + 1], sol[q + 4], sol[q + 7]).toFixed(1), bottom: +Math.min(sol[q + 1], sol[q + 4], sol[q + 7]).toFixed(1) }; }
          }
          out.push({ steep, ex, walls: [...new Set(near)].join(','), name: road.name ?? road.class, at: [Math.round(bx), Math.round(bz)], along: target, of: pts.length, deck: p ? +(p.y[target] - p.ground[target]).toFixed(1) : 0, y: +(ball.y * S).toFixed(1) });
          break;
        }
        if (ball.y * S < (p ? p.y[Math.min(target, pts.length - 1)] : 0) - 6 && p) break;   // fell off: another audit's business
      }
      travelled++;
    }
  }
  return { out, tried: roads.filter(isRamp).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = [];
  let tried = 0;
  const c = read('data/elevation.json');
  const nx = Math.floor((c.cols - 1) * c.step / 8) + 1, nz = Math.floor((c.rows - 1) * c.step / 8) + 1;
  const core = {};
  for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) core[n] = read(`data/${n}.json`);
  core.places = null;
  probes.walls = [];
  { const r = blocked(buildCity(core, { alone: true }), core.roads, probes.walls); tried += r.tried; results.push(...r.out.map((o) => ({ tile: 'downtown', ...o }))); }
  if (existsSync(new URL('../public/metro/index.json', import.meta.url))) {
    const shared = metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole: [c.x0, c.z0, c.x0 + (nx - 1) * 8, c.z0 + (nz - 1) * 8] });
    const files = readdirSync(new URL('../public/metro/', import.meta.url)).filter((f) => /^t\d+_\d+\.json$/.test(f));
    for (const f of files) {
      const data = read(`metro/${f}`);
      if (!data.roads.some(isRamp)) continue;
      const [i, j] = f.match(/\d+/g).map(Number);
      const box = tileBox(shared.index, i, j);
      probes.walls = [];
      const city = buildCity({ elevation: shared.elevation, water: data.water, landuse: data.landuse, land: data.land, infrastructure: data.infrastructure, roads: data.roads, buildings: data.buildings, green: data.green, places: null },
        { tile: { box, key: `${i},${j}`, level: shared.level, surface: shared.surface, hole: shared.hole }, alone: false });
      const r = blocked(city, data.roads, probes.walls); tried += r.tried; results.push(...r.out.map((o) => ({ tile: f, ...o })));
    }
  }
  console.log(`${results.length} blocked of ${tried} ramps`);
  for (const r of results.slice(0, 40)) console.log(JSON.stringify(r));
}
