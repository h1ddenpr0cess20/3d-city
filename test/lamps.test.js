import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { driveRoads } from '../src/city/ground.js';
import { createDrive } from '../src/drive.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));

test('no street lamp stands in the width of a road', () => {
  const data = {};
  for (const n of ['elevation', 'water', 'landuse', 'land', 'infrastructure', 'roads', 'buildings', 'lidar', 'trees', 'roofs', 'green']) data[n] = read(n);
  const { builder } = buildCity(data, { alone: true });
  const elevated = (r) => Array.isArray(r.flags) && r.flags.some((f) => f.values?.some((v) => v === 'is_bridge' || v === 'is_tunnel'));
  const roads = createDrive({ slack: 0 });
  roads.add('r', driveRoads(data.roads.filter((r) => !elevated(r)).map((r) => ({ ...r, ctx: false }))));
  const posts = builder.trunks.filter((t) => t[2] === 0.1 && Math.abs(t[4] - t[3] - 3) < 1e-6);
  assert.ok(posts.length > 300, `${posts.length} lamps`);
  const bad = posts.filter(([x, z]) => roads.inside(x, z, -0.2));
  assert.equal(bad.length, 0, `lamps on roads: ${JSON.stringify(bad.slice(0, 5).map(([x, z]) => [Math.round(x), Math.round(z)]))}`);
});
