import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { profiles, skywalks, HIGHWAY } from '../src/city/bridges.js';
import { buildingIndex } from '../src/city/geometry.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));

test('a street bridge over the river is straight from bank to bank: it does not sag into the valley or hump over its far wall', () => {
  const data = {};
  for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) data[n] = read(n);
  const { terrain } = buildCity(data);
  const decks = profiles(data.roads, terrain, skywalks(data.roads, buildingIndex(data.buildings)));
  let spans = 0;
  for (const [road, p] of decks) {
    if (HIGHWAY.has(road.class) || !p.span || ['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway', 'unknown'].includes(road.class)) continue;
    const idx = [...p.span].map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 4) continue;
    spans++;
    const a = idx[0], b = idx[idx.length - 1];
    let sag = 0, hump = 0;
    for (let i = a; i <= b; i++) {
      const lin = p.y[a] + (p.y[b] - p.y[a]) * ((p.s[i] - p.s[a]) / (p.s[b] - p.s[a]));
      sag = Math.min(sag, p.y[i] - lin);
      hump = Math.max(hump, p.y[i] - lin);
    }
    assert.ok(sag > -0.8, `${road.name ?? road.class} at ${Math.round(p.pts[a][0])},${Math.round(p.pts[a][1])} sags ${(-sag).toFixed(1)} m under the line between its banks`);
    assert.ok(hump < 1.0, `${road.name ?? road.class} humps ${hump.toFixed(1)} m over the line between its banks`);
  }
  assert.ok(spans >= 4, `${spans} street spans over water`);
});
