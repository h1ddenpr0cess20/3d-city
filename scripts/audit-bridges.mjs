#!/usr/bin/env node
/**
 * River bridges that bend: for each road with a bridge over water, how far its deck rides off the straight line
 * between its ends (up or down, in metres), the steepest it goes, and how sharply and how far its line turns
 * across the span. Downtown's and the sampled tiles' (`all` for every tile).
 *
 *     node scripts/audit-bridges.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { metroShared, tileBox } from '../src/city/metro.js';
import { rangesOf } from '../src/city/bridges.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../public/${path}`, import.meta.url)));

/** Metrics of every bridge over water in `city`: [{ name, at, dev, grade, turn, bow }]. */
export function measure(city, roads) {
  const out = [];
  const { terrain } = city;
  const decks = city.bridges.decks ?? new Map();
  for (const road of roads) {
    const p = decks.get(road);
    const ranges = rangesOf(road);
    if (!p || !ranges.length || road.subtype !== 'road') continue;
    const n = p.pts.length;
    const wet = (i) => terrain.waterLevel !== null && terrain.heightAt(p.pts[i][0], p.pts[i][1]) < terrain.waterLevel + 0.6;
    const first = [...Array(n).keys()].find(wet), last = n - 1 - [...Array(n).keys()].reverse().findIndex(wet);
    if (first === undefined || last < first) continue;
    // The span: from the bank before the water to the bank after it (to where the deck comes off the ground).
    let ia = first, ib = last;
    while (ia > 0 && p.y[ia] - p.ground[ia] > 0.3) ia--;
    while (ib < n - 1 && p.y[ib] - p.ground[ib] > 0.3) ib++;
    if (ib - ia < 4) continue;
    let dev = 0, grade = 0, turn = 0, bow = 0;
    const [ax, az] = p.pts[ia], [bx, bz] = p.pts[ib], cl = Math.hypot(bx - ax, bz - az) || 1;
    for (let i = ia; i <= ib; i++) {
      const lin = p.y[ia] + (p.y[ib] - p.y[ia]) * ((p.s[i] - p.s[ia]) / (p.s[ib] - p.s[ia] || 1));
      if (Math.abs(p.y[i] - lin) > Math.abs(dev)) dev = p.y[i] - lin;
      if (i > ia) grade = Math.max(grade, Math.abs(p.y[i] - p.y[i - 1]) / (p.s[i] - p.s[i - 1] || 1));
      if (i > ia && i < ib) {
        const u = [p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]], v = [p.pts[i + 1][0] - p.pts[i][0], p.pts[i + 1][1] - p.pts[i][1]];
        const a = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
        turn = Math.max(turn, a * 180 / Math.PI);
      }
      bow = Math.max(bow, Math.abs((p.pts[i][0] - ax) * -(bz - az) / cl + (p.pts[i][1] - az) * (bx - ax) / cl));
    }
    out.push({ name: road.name ?? road.class, at: [Math.round(p.pts[ia][0]), Math.round(p.pts[ia][1])], length: Math.round(p.s[ib] - p.s[ia]), dev: +dev.toFixed(2), grade: +grade.toFixed(3), turn: +turn.toFixed(0), bow: +bow.toFixed(1) });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = [];
  const core = {};
  for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) core[n] = read(`data/${n}.json`);
  core.places = existsSync(new URL('../public/data/places.json', import.meta.url)) ? read('data/places.json') : null;
  results.push(...measure(buildCity(core, { alone: true }), core.roads).map((r) => ({ tile: 'downtown', ...r })));
  if (existsSync(new URL('../public/metro/index.json', import.meta.url))) {
    const c = read('data/elevation.json');
    const nx = Math.floor((c.cols - 1) * c.step / 8) + 1, nz = Math.floor((c.rows - 1) * c.step / 8) + 1;
    const shared = metroShared({ index: read('metro/index.json'), elevation: read('metro/elevation.json'), waterLevel: read('metro/water-level.json'), coreLevel: -1, hole: [c.x0, c.z0, c.x0 + (nx - 1) * 8, c.z0 + (nz - 1) * 8] });
    const files = readdirSync(new URL('../public/metro/', import.meta.url)).filter((f) => /^t\d+_\d+\.json$/.test(f));
    for (const f of process.argv[2] === 'all' ? files : files.filter((_, i) => i % 4 === 0)) {
      const [i, j] = f.match(/\d+/g).map(Number);
      const data = read(`metro/${f}`);
      const box = tileBox(shared.index, i, j);
      const city = buildCity({ elevation: shared.elevation, water: data.water, landuse: data.landuse, land: data.land, infrastructure: data.infrastructure, roads: data.roads, buildings: data.buildings, green: data.green, places: data.places },
        { tile: { box, key: `${i},${j}`, level: shared.level, surface: shared.surface, hole: shared.hole }, alone: false });
      results.push(...measure(city, data.roads.filter((r) => !r.ctx)).map((r) => ({ tile: f, ...r })));
    }
  }
  results.sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));
  console.log(`${results.length} bridges over water`);
  for (const r of results.slice(0, 25)) console.log(JSON.stringify(r));
}
