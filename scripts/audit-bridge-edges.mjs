#!/usr/bin/env node
/**
 * Falls off the side of a bridge: a ball is put on the deck of every raised road bridge, every 15 m, and pushed
 * hard sideways, each way, at its speed and at boost speed. If it ends up well below the deck it went through (or over)
 * the side. Prints where, and how many; the places are `opens`: nothing on the far side, or a wall that is not there.
 *
 *     node scripts/audit-bridge-edges.mjs
 */
import { readFileSync } from 'node:fs';
import { createBall, placeBall, stepBall, World } from 'madness-engine/physics';
import { buildCity } from '../src/city/world.js';
import { cityWorld } from '../src/city/scene.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const data = {};
for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) data[n] = read(n);
data.places = null;
const city = buildCity(data, { alone: true });
const world = cityWorld(World, city.builder.solid, city.bounds, city.builder.trunks);
const S = 4;
const decks = city.bridges.decks ?? new Map();
const bad = [];
let tried = 0;
for (const [road, p] of decks) {
  if (road.subtype !== 'road' || ['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway'].includes(road.class)) continue;
  for (let i = 2; i < p.pts.length - 2; i += 3) {
    const lift = p.y[i] - p.ground[i];
    if (lift < 2.5) continue;
    const [x, z] = p.pts[i];
    const dx = p.pts[i + 1][0] - p.pts[i - 1][0], dz = p.pts[i + 1][1] - p.pts[i - 1][1], l = Math.hypot(dx, dz) || 1;
    for (const side of [1, -1]) {
      for (const speed of [{ topSpeed: 12 }, { topSpeed: 24, push: 42 }]) {
        const ball = createBall();
        placeBall(ball, (x - city.bounds.x0) / S, p.y[i] / S + 0.55, (z - city.bounds.z0) / S);
        for (let k = 0; k < 30; k++) stepBall(ball, world, 0, 0, 1 / 60, {});
        if (ball.y * S < p.y[i] - 0.5) continue; // did not stand on this deck at all (another road's, or a gap)
        for (let k = 0; k < 150; k++) stepBall(ball, world, (-dz / l) * side, (dx / l) * side, 1 / 60, speed);
        tried++;
        if (ball.y * S < p.y[i] - 2.5) { bad.push({ road: road.name ?? road.class, class: road.class, at: [Math.round(x), Math.round(z)], lift: +lift.toFixed(1), fell: +(p.y[i] - ball.y * S).toFixed(1), side, boost: !!speed.push, open: p.open[i] }); break; }
      }
    }
  }
}
const seen = new Map();
for (const b of bad) { const k = `${b.road}@${Math.round(b.at[0] / 40)},${Math.round(b.at[1] / 40)}`; if (!seen.has(k)) seen.set(k, b); }
const byClass = {};
for (const b of bad) byClass[b.class] = (byClass[b.class] ?? 0) + 1;
console.log(`${bad.length} falls of ${tried} pushes (${seen.size} places)`, JSON.stringify(byClass));
const only = process.argv[2];
if (only) for (const k of [...seen.keys()]) if (seen.get(k).class !== only) seen.delete(k);
for (const b of [...seen.values()].sort((a, b) => b.fell - a.fell).slice(0, 25)) console.log(JSON.stringify(b));
