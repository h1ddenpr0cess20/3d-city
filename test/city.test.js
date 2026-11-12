import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCity } from '../src/city/world.js';
import { boundingRectangle, subdivide, triangulate } from '../src/city/geometry.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const load = () => ({ elevation: read('elevation'), water: read('water'), landuse: read('landuse'), land: read('land'), infrastructure: read('infrastructure'), roads: read('roads'), buildings: read('buildings'), lidar: read('lidar'), trees: read('trees'), roofs: read('roofs'), green: read('green') });

test('triangulation of a square with a hole covers the right area and faces up', () => {
  const t = triangulate([[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]]]);
  let area = 0;
  for (let i = 0; i < t.index.length; i += 3) {
    const [a, b, c] = [t.index[i], t.index[i + 1], t.index[i + 2]].map((k) => [t.points[k * 2], t.points[k * 2 + 1]]);
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    assert.ok(up > 0, 'faces up');
    area += up / 2;
  }
  assert.ok(Math.abs(area - 84) < 1e-6, `area ${area}`);
});

test('subdivision keeps edges short', () => {
  const s = subdivide(triangulate([[[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]]]), 10);
  assert.ok(s.index.length / 3 >= 32);
  let worst = 0;
  for (let i = 0; i < s.index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = s.index[i + k], b = s.index[i + ((k + 1) % 3)];
    worst = Math.max(worst, Math.hypot(s.points[a * 2] - s.points[b * 2], s.points[a * 2 + 1] - s.points[b * 2 + 1]));
  }
  assert.ok(worst <= 10.0001);
});

test('the smallest rectangle round a tilted box finds its sides', () => {
  const a = 0.5, c = Math.cos(a), s = Math.sin(a);
  const pts = [[0, 0], [20, 0], [20, 8], [0, 8]].map(([x, z]) => [x * c - z * s, x * s + z * c]);
  const r = boundingRectangle([...pts, pts[0]]);
  assert.ok(Math.abs(r.w - 20) < 1e-6 && Math.abs(r.d - 8) < 1e-6);
});

test('Grand Rapids builds: the river is cut, the buildings stand, nothing is NaN', () => {
  const t0 = Date.now();
  const { builder, terrain } = buildCity(load());
  const ms = Date.now() - t0;
  assert.ok(terrain.waterLevel !== null && terrain.waterLevel > -10 && terrain.waterLevel < 40, `water level ${terrain.waterLevel}`);
  assert.ok(builder.triangles > 100000, `${builder.triangles} triangles`);
  assert.ok(builder.solid.length / 9 > 100000);
  for (const p of builder.parts.values()) for (const k of ['pos', 'nor', 'uv', 'col']) for (const v of p[k]) assert.ok(Number.isFinite(v), `${p.material} ${k}`);
  for (const v of builder.solid) assert.ok(Number.isFinite(v));
  console.log(`built in ${ms} ms: ${builder.triangles} drawn, ${builder.solid.length / 9} solid, ${builder.parts.size} parts, water ${terrain.waterLevel.toFixed(1)} m`);
});
