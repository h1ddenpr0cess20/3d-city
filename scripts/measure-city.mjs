/**
 * Builds downtown headless and reports how long it took and its triangles by kind of material, so a change to the
 * buildings can be measured: node scripts/measure-city.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCity } from '../src/city/world.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const get = (n) => { const f = path.join(ROOT, 'public', 'data', `${n}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const names = ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green', 'places'];
const data = Object.fromEntries(names.map((n) => [n, get(n)]));
const outer = get('metro/elevation');
const t0 = performance.now();
const city = buildCity(data, { alone: !outer, outer });
const ms = performance.now() - t0;
const by = {};
for (const p of city.builder.parts.values()) {
  const k = p.material.startsWith('M_') ? 'designs' : p.material.split(':')[0];
  by[k] = (by[k] ?? 0) + p.pos.length / 9;
}
console.log(`built in ${(ms / 1000).toFixed(1)} s; triangles`, Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v)])), 'solid', city.builder.solid.length / 9);
